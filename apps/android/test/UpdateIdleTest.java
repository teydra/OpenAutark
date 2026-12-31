package com.teydralab.autark.android;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicBoolean;

public final class UpdateIdleTest {
    private static int assertions;

    public static void main(String[] args) throws InterruptedException {
        UpdateIdle idle = new UpdateIdle();
        check(!UpdateIdle.quiet(-1, 50_000), "foreground or unknown");
        check(!UpdateIdle.quiet(1_000, 5_999), "brief switch is not quiet");
        check(UpdateIdle.quiet(1_000, 6_000), "five seconds stopped");
        check(!idle.allow(1, 5, true, true), "no unsolicited readiness");
        idle.ask(1, 6_000);
        check(!idle.allow(1, 6_001, false, true), "unready page (e.g. draft, dictation or recording)");
        idle.ask(2, 11_000);
        check(!idle.allow(2, 11_001, true, false), "native activity began during the check");
        idle.ask(3, 16_000);
        check(!idle.allow(3, 17_001, true, true), "stale reply");
        idle.ask(4, 21_000);
        check(!idle.allow(3, 21_001, true, true), "reply to a prior attempt");
        check(idle.allow(4, 21_001, true, true), "later quiet retry");
        check(!idle.allow(4, 21_002, true, true), "no reuse of the reply");
        checkPhoneRace();
        checkIdleMessage();
        checkRestingPage();
        System.out.println("UpdateIdleTest: " + assertions + " assertions passed");
    }

    private static void checkPhoneRace() throws InterruptedException {
        CountDownLatch began = new CountDownLatch(1);
        CountDownLatch finish = new CountDownLatch(1);
        AtomicBoolean acquired = new AtomicBoolean();
        Thread step = new Thread(() -> {
            acquired.set(UpdatePhoneGate.beginStep());
            began.countDown();
            try { finish.await(); }
            catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
            finally { if (acquired.get()) UpdatePhoneGate.endStep(); }
        });
        step.start();
        try {
            began.await();
            check(acquired.get(), "agent starts after download");
            check(!UpdatePhoneGate.beginInstall(), "a late phone worker blocks the hand-off");
        } finally { finish.countDown(); step.join(); }
        check(UpdatePhoneGate.beginInstall(), "handoff after worker exits");
        try {
            check(!UpdatePhoneGate.beginStep(), "a worker cannot begin while Android owns the silent install");
            check(!UpdatePhoneGate.beginInstall(), "one handoff");
        } finally { UpdatePhoneGate.finishInstall(); }
        check(UpdatePhoneGate.beginStep(), "phone available again after dialog or failure");
        UpdatePhoneGate.endStep();
    }

    /** The app's update.idle question carries its id as a JSON number – the page (desktop.ts) answers no other – and the
     *  page's reply is read as a long (org.json is Android's, so this reads the sources). */
    private static void checkIdleMessage() {
        String port = read("app/src/main/java/com/teydralab/autark/android/NativePort.java");
        String page = read("../desktop/src/ui/boot/desktop.ts");
        String ask = between(port, "void askUpdateIdle(long id)", "static JSONObject updateIdleMessage(");
        check(ask.contains("updateIdleMessage(id)") && !ask.contains("message(\"update.idle\", \"id\""), "the question goes through updateIdleMessage, never as string pairs");
        String build = between(port, "static JSONObject updateIdleMessage(long id)", "\n    }\n");
        check(build.contains("message(\"update.idle\")") && build.contains("out.put(\"id\", id);"), "id is put as a long (a JSON number)");
        check(port.contains("case \"update.idle\": listener.updateIdle(in.optLong(\"id\")"), "the page's reply id is read as a long");
        check(page.contains("onNative('update.idle', ({ id }) => {") && page.contains("typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return;"), "the page answers only a number id (the contract the app keeps)");
        check(page.contains("sendNative({ t: 'update.idle', id, ready });"), "the page echoes the same id");
    }

    /** A page Android ended again and again behind another app rests until the person is back: it holds nothing an update could lose and
     *  answers no question, so the app decides alone; and where it stood outlives a new screen of the app (MainActivity.placeNow). */
    private static void checkRestingPage() {
        String main = read("app/src/main/java/com/teydralab/autark/android/MainActivity.java");
        check(between(main, "boolean updateIdleNow(long now) {", "\n    }\n").contains(": pageRests || pageUp && web != null && web.getProgress() == 100)"), "a resting page does not hold the update up");
        check(main.contains("boolean updateNeedsPage() { return !setup && !pageRests; }"), "a resting page is not asked: nobody would answer");
        check(between(main, "private void loadPage() {", "\n    }\n").contains("pageRests = false;"), "a page that opens again is asked again: it may hold a draft");
        check(main.contains("if (!pageUp && (pendingRoute != null || web == null || !sameOrigin(web.getUrl()))) return PhoneRoutes.opened(pendingRoute, false);\n        return PhoneRoutes.place(web.getUrl());"), "while no page is up, its place is the one the next page opens at, and one that loads anew keeps its own");
        String screens = between(main, "private void screenMoved() {", "\n    }\n");
        check(screens.contains("ownPlace = setup ? null : placeNow();") && screens.indexOf("ownCompany = companies.currentId();") > 0 && screens.indexOf("ownCompany = companies.currentId();") < screens.indexOf("        companies.screen(sign);\n        if (pairing"), "an agent takes the app to its screen: the person's place is kept, with its company");
        check(screens.contains("pendingRoute = PhoneRoutes.restore(ownPlace, ownCompany, sign, companies.currentId());"), "back on their screen it opens only in that company");
        String change = between(main, "private void switchTo(String id, boolean anew) {", "\n    }\n");
        check(change.indexOf("pendingRoute = null;") > change.indexOf("if (!companies.setCurrent(id)) return;") && change.indexOf("pendingRoute = null;") < change.indexOf("open(companies.current());"), "another company never opens at a place of the one before");
        check(change.contains("if (link == null || !id.equals(link.company)) pendingRoute = null;") && change.indexOf("link.company") < change.indexOf("teardown();"), "the same company paired again keeps it (the link is still the one before)");
        String start = between(main, "private void start(Bundle state) {", "\n    }\n");
        int proceed = start.indexOf("Runnable proceed");
        int display = start.indexOf("companies.screen(AgentScreen.sign(this));", proceed);
        int route = start.indexOf("pendingRoute = PhoneRoutes.restore(ownPlace, ownCompany, companies.screen(), companies.currentId());");
        check(start.indexOf("forgetNative(this") > 0 && start.indexOf("forgetNative(this") < proceed
                && start.indexOf("leaveUnseen(getApplicationContext()") > 0 && start.indexOf("leaveUnseen(getApplicationContext()") < proceed
                && display > proceed && route > display && route < start.indexOf("open(paired)"), "after any removals and storage wipes, restore against the display and company about to open");
        String saved = between(main, "protected void onSaveInstanceState(Bundle out) {", "\n    }\n");
        check(saved.contains("boolean away = !started || companies.screen() != null;") && saved.contains("String place = away ? ownPlace : web == null || setup || atHome() ? null : placeNow();")
                && saved.contains("out.putString(\"company\", away ? ownCompany : companies.currentId());"), "even another recreation keeps the person's place and company together; the page of a phone without a company is no such place");
    }

    private static String read(String path) {
        try {
            java.nio.file.Path file = java.nio.file.Paths.get(System.getProperty("autark.android", "."), path);
            return new String(java.nio.file.Files.readAllBytes(file), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
        } catch (java.io.IOException error) { throw new AssertionError("missing " + path); }
    }

    private static String between(String text, String from, String to) {
        int start = text.indexOf(from);
        if (start < 0) throw new AssertionError("missing: " + from);
        int end = text.indexOf(to, start + from.length());
        if (end < 0) throw new AssertionError("missing after " + from + ": " + to);
        return text.substring(start, end);
    }

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }
}
