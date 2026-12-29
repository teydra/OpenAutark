// Owns: host checks of the app's own page on a phone without a company (HomeRule, 28.12.2026): when it opens, who may ask it something, what the
// app hears from it, when it opens again – and that MainActivity, HomePage and NativePort keep the order that goes with it.
package com.teydralab.autark.android;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

public final class HomeRuleTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** `parts` stand in `text` in this order. */
    private static void inOrder(String text, String what, String... parts) {
        int at = 0;
        for (String part : parts) {
            int next = text.indexOf(part, at);
            check(next >= 0, what + ": missing or too early: " + part);
            at = next + part.length();
        }
    }

    /** The body of the method whose line holds `head`, up to the next line that closes it. */
    private static String method(String source, String head) {
        int from = source.indexOf(head);
        check(from >= 0, "no " + head);
        int end = source.indexOf("\n    }\n", from);
        int line = source.indexOf('\n', from);
        return source.substring(from, source.startsWith("}", line - 1) ? line : end);
    }

    public static void main(String[] args) throws Exception {
        check(HomeRule.on(), "the installed app starts with a user");
        check(HomeRule.on(true, true) && !HomeRule.on(true, false) && !HomeRule.on(false, true), "both switches together");

        check(HomeRule.opens(null, null, false), "a phone without a company");
        check(!HomeRule.opens("c1", null, false), "a company that is there, open or not");
        check(!HomeRule.opens(null, "agent", false), "an agent's own screen");
        check(!HomeRule.opens(null, null, true), "a page that stayed silent");

        String home = "http://127.0.0.1:47919";
        check(HomeRule.stands(home, false, home), "the home's own page");
        check(!HomeRule.stands(home, false, "http://127.0.0.1:47920"), "a company's address");
        check(!HomeRule.stands(home, true, home), "a company is linked");
        check(!HomeRule.stands(null, false, home) && !HomeRule.stands(null, false, null), "no entrance stands");
        check(HomeRule.PORT < 47920, "never a company's port");

        for (String kind : new String[] { "home", "myId", "myId.pad", "myId.friendTalk", "offers", "offerAdd", "switch", "usage", "beta", "colors", "haptic" }) check(HomeRule.takes(kind), kind);
        for (String kind : new String[] { "link", "sync.ready", "forget", "add", "call", "mic", "notify", "hotword", "route", "" }) check(!HomeRule.takes(kind), "not taken: " + kind);

        check(HomeRule.again(true, 5, HomeRule.NEVER), "a page that stood opens again");
        check(!HomeRule.again(false, 5, HomeRule.NEVER), "one that never stood does not");
        check(!HomeRule.again(true, 5 + HomeRule.REST_MS - 1, 5), "not twice within a minute");
        check(HomeRule.again(true, 5 + HomeRule.REST_MS, 5), "later it does");

        // the last company goes: its link's report was queued before, and is handled once the home stands
        String[] link = { "c1" };
        int[] told = { 0 };
        java.util.ArrayDeque<Runnable> queue = new java.util.ArrayDeque<>();
        Runnable report = () -> { if (HomeRule.counts("c1", link[0])) told[0]++; };
        queue.add(report);
        queue.remove().run();
        check(told[0] == 1, "the company on screen is heard");
        queue.add(report);
        link[0] = null;
        queue.remove().run();
        check(told[0] == 1, "a removed company's last report does not reach the home's page");
        check(!HomeRule.counts("c1", "c2"), "nor one from before a switch the next company's");

        check(HomeRule.stays(2, 2, true), "a screen made anew: the menu stands again");
        check(!HomeRule.stays(HomeRule.NOBODY, 0, true), "a fresh start asks who");
        check(!HomeRule.stays(2, 1, true) && !HomeRule.stays(2, 2, false), "another user since, or one who is gone: it asks too");

        Path java = Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android");
        String main = new String(Files.readAllBytes(java.resolve("MainActivity.java")), StandardCharsets.UTF_8).replace("\r\n", "\n");
        String port = new String(Files.readAllBytes(java.resolve("NativePort.java")), StandardCharsets.UTF_8).replace("\r\n", "\n");
        String page = new String(Files.readAllBytes(java.resolve("HomePage.java")), StandardCharsets.UTF_8).replace("\r\n", "\n");
        check(main.contains("if (HomeRule.on()) home = new HomePage("), "switched off there is no home");
        String friends = method(main, "private void forFriends()");
        check(friends.contains("KeepAlive.start(this)") && friends.contains("AppNotices.askOnce(this, preferences)"), "a friend and no company: reachable, and asked for notices, without which Android 13+ shows no ring");
        check(method(main, "static void friendsKept(").contains("!current.paused) current.forFriends();") && method(main, "private void resumed()").contains("else forFriends();"), "at the first friend, and when the app is opened again");
        inOrder(method(main, "private void showStart(String code)"), "the start page", "HomeRule.opens(companies.currentId(), companies.screen(), HomePage.silent())", "leaveWeb();", "selectUser(home.enter(false, code))", "openHome(code)");
        inOrder(method(main, "private void openHome(String code)"), "load the selected user", "home.open(code, gate)",
            "PhoneWeb.admit(origin, gate)", "loadPage(HomeRule.PATH)", "port.home()", "home.loading()");
        for (String head : new String[] { "private void open(PhoneConnection.Paired paired)", "private void teardown()", "private void leaveWeb()" })
            check(method(main, head).contains("leaveHome();"), "the home's entrance goes: " + head);
        check(main.contains("public void status(String company, String text, boolean connected) {\n            on(shown -> { if (HomeRule.counts(company, link == null ? null : link.company)) {"), "asked when the report is handled, not when it is queued");
        inOrder(method(page, "private void late()"), "a late page is tried once more", "if (retried) { giveUp(); return; }", "retried = true;", "host.homeAgain();");
        inOrder(method(page, "void heard(JSONObject in"), "one that stood may be late again", "case \"ready\":", "retried = false;");

        String saved = method(main, "protected void onSaveInstanceState(Bundle out)"), start = method(main, "private void start(Bundle state)");
        inOrder(saved, "what waits goes with the screen, before any early end", "out.putInt(STOOD, home.menu());", "if (pendingShare != null) {", "out.putInt(SHARED_FILES, pendingShare.files);", "return;");
        inOrder(start, "and is there before the page opens", "home.back(state.getInt(STOOD, HomeRule.NOBODY));", "Objects.equals(state.getString(SHARED_IN), companies.currentId())",
            "pendingShare = ShareIn.again(", "Runnable proceed", "else showStart(anew", "followWaiting();", "home.back(HomeRule.NOBODY);");
        check(method(page, "int enter(boolean adding, String link)").contains("adding || !HomeRule.stays(stood, slot, known(slot))"), "only a screen made anew skips the question");
        check(page.contains("private static String code;") && page.contains("static String waiting() { return code; }"), "a waiting link outlives the screen that heard it");
        inOrder(method(main, "private void start(Bundle state)"), "a screen made anew goes on with it, an agents' screen never", "boolean anew = state != null;",
            "showStart(anew && companies.screen() == null ? HomePage.waiting() : null);");
        check(start.contains("if (held != null && !held.equals(HomePage.waiting()) && state.getInt(HELD_IN) == companies.size())"), "the saved one is for an app whose process ended meanwhile, never the same link twice");        inOrder(method(page, "String open(String code, String gate)"), "one entrance", "close();", "new Entrance(HomeRule.PORT", "new Entrance(0");
        inOrder(method(page, "void heard(JSONObject in"), "who may ask", "if (!stands(origin))", "HomeRule.NOT_HERE", "return;", "switch (");
        inOrder(method(port, "private void receive(String data)"), "what a home may say", "!atHome() &&", "atHome() && !HomeRule.takes(", "return;", "switch (", "HomePage.refuse(");
        check(method(port, "void pageLoaded(").contains("hello(loaded, url, 0);"), "loading the page starts the port handshake");
        inOrder(method(port, "private void hello("), "no company's word at home", "myId.open(", "if (atHome()) {", "return;", "send(companies)");
        inOrder(method(main, "private boolean arrive(Intent intent, long came)"), "what arrives while the home stands waits for the company", "boolean takes = pageUp && !atHome();",
            "if (takes) toPage(route, came, false); else { pendingRoute = route;", "if (takes) port.share(shared.text, shared.files); else pendingShare = shared;");
        System.out.println("home rule: " + assertions + " checks");
    }
}
