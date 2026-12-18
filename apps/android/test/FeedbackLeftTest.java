// Owns: the way back from the feedback page to a parked pairing: when the page's address says it was left backwards
// (FeedbackLeft), with the page's history moving only after Back was answered, and the shell's wiring of it, read from the
// sources. Every case runs and every failure is named. Never: a device test (WebView's own calls are checked on a phone).
package com.teydralab.autark.android;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;

public final class FeedbackLeftTest {
    private static final String HOME = "https://c1.localhost:1/", FEEDBACK = HOME + "#/settings/feedback";
    private static final List<String> failed = new ArrayList<>();
    private static int assertions;

    /** The WebView's history as the shell sees it: a push cuts what is ahead and adds an entry, a step back goes one down. */
    private static final class Page {
        final FeedbackLeft left = new FeedbackLeft();
        final List<String> entries = new ArrayList<>();
        int at = -1;
        boolean load(String url) { left.pageLoads(); entries.clear(); at = -1; return push(url); }
        boolean push(String url) { while (entries.size() > at + 1) entries.remove(entries.size() - 1); entries.add(url); at++; return told(); }
        boolean replace(String url) { entries.set(at, url); return told(); }
        boolean back() { at--; return told(); }
        private boolean told() { return left.visited(entries.get(at), at); }
    }

    public static void main(String[] args) throws Exception {
        Page page = new Page();
        check(!page.load(HOME) && !page.push(FEEDBACK), "1 opening the feedback page leaves nothing");
        check(page.back(), "1 Back (key, gesture or the page's header) steps back in the history: the pairing shows");
        check(!page.push(HOME + "#/chat/c1") && !page.push(HOME + "#/chat/c2") && !page.back(), "steps elsewhere in the page are not the feedback page's Back");

        page = new Page();
        page.load(HOME);
        page.push(FEEDBACK);
        check(page.push(HOME + "#/settings"), "2 an older interface's header Back opens the settings list: the pairing shows");

        page = new Page();
        page.load(HOME);
        page.push(FEEDBACK);
        check(!page.push(HOME + "#/meeting/r1"), "a call accepted on the feedback page keeps its page");
        check(!page.back(), "Back from that call shows the feedback page again");
        check(page.back(), "and the next Back the pairing");

        page = new Page();
        page.load(HOME);
        page.push(FEEDBACK);
        check(!page.push(FEEDBACK) && !page.back(), "a layer of the same address closes first");
        check(!page.replace(HOME + "#/settings/about"), "another settings page in its place is no Back");

        page = new Page();
        page.load(HOME);
        page.push(FEEDBACK);
        check(!page.load(HOME), "a page that loads anew left nothing");
        check(!new FeedbackLeft().visited(null, 0), "no address, no step");

        String main = source("MainActivity.java"), port = source("NativePort.java");
        String visited = body(main, "public void visited(String url)"), load = body(main, "private void loadPage()"), back = body(main, "private void backParked()");
        check(visited.contains("feedbackLeft.visited(url, web.copyBackForwardList().getCurrentIndex())") && visited.indexOf("feedbackLeft.visited(") < visited.indexOf("openedChat("), "1+2 the page's address tells the shell");
        check(visited.contains("if (parked && feedbackLeft.") && visited.contains("keys.post(") && main.contains("if (parked && !setup && forgetting == null) unpark();"), "1+2 only while a pairing is parked, after WebView's own call");
        check(load.contains("feedbackLeft.pageLoads();"), "a new page starts without a left feedback page");
        check(back.contains("if (setup || !pageUp) { unpark(); return; }"), "3 Back while the page loads returns at once");
        check(back.contains("window.autarkBack()"), "the page's open layers close first");

        check(body(port, "void leave()").contains("feedbackOpen = null;"), "3 a page that is left takes its waiting picture along");
        check(body(port, "void dispose()").contains("leave();") && body(main, "private void leaveWeb()").contains("port.leave();"), "3 every way out of a page drops it: left, replaced, renderer gone, forgotten");
        check(!body(port, "void close()").contains("feedbackOpen") && body(port, "void pageLoaded(WebView loaded, String url)").contains("close();"), "the page that loads for it still gets it");
        check(body(main, "private void feedbackWhilePairing()").contains("if (!setup && !parked) return;"), "3 a picture that is ready after the pairing ended goes to no other page");
        String picture = body(main, "private void feedbackWhilePairing()");
        int taken = picture.indexOf("port.picture(");
        check(picture.indexOf("FrameLayout host = pairHost;") >= 0 && picture.indexOf("FrameLayout host = pairHost;") < taken && picture.indexOf("String shown = companies.currentId();") >= 0
                && picture.indexOf("String shown = companies.currentId();") < taken && picture.indexOf("if (pairHost != host || !java.util.Objects.equals(shown, companies.currentId())) return;") > taken,
                "3 a new pair link or another company meanwhile: the picture of the earlier pairing is dropped");

        for (String what : failed) System.err.println("FAILED " + what);
        if (!failed.isEmpty()) throw new AssertionError(failed.size() + " of " + assertions + " failed");
        System.out.println(assertions + " feedback left assertions passed.");
    }

    /** A method's source, up to the closing brace on its own level ('' when it is not there). */
    private static String body(String source, String signature) {
        int from = source.indexOf(signature), to = from < 0 ? -1 : source.indexOf("\n    }", from);
        return to < 0 ? "" : source.substring(from, to);
    }

    private static String source(String name) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android", name)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) failed.add(what);
    }
}
