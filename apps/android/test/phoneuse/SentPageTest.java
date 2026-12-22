// Owns: host checks of what a picture of the page shows the person (Stanislaus, 18.12.2026): the page Send took stays in sight long
// enough and goes with its Send (SentPage), and the light (ShotFlash) comes only after the person's own picture, never into
// the next one. The pure part runs for real; what only a device can show is pinned in the sources. Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class SentPageTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    /** The part of a source from one text to the next one after it. */
    private static String part(String text, String from, String to) {
        int start = text.indexOf(from);
        check(start >= 0, "missing in the source: " + from);
        int end = text.indexOf(to, start + from.length());
        check(end > start, "missing after " + from + ": " + to);
        return text.substring(start, end);
    }

    private static void page() {
        SentPage<String> sent = new SentPage<>();
        check(sent.shown() == null && sent.rest(5_000) == 0 && !sent.drop(), "nothing is shown before a Send");
        sent.take("first", 10_000);
        check("first".equals(sent.shown()), "the page Send took is shown");
        check(sent.rest(10_000) == SentPage.MIN_MS, "it stays the whole time from the moment it shows");
        check(sent.rest(10_000 + SentPage.MIN_MS - 1) == 1 && sent.rest(10_000 + SentPage.MIN_MS) == 0 && sent.rest(60_000) == 0, "then nothing is left to wait");
        check(sent.rest(0) == SentPage.MIN_MS, "a clock before the start never makes it stay longer");
        sent.take("second", 20_000);
        check("second".equals(sent.shown()) && sent.rest(20_100) == SentPage.MIN_MS - 100, "the next Send's page takes its place and its time");
        check(sent.drop() && sent.shown() == null && sent.rest(20_100) == 0, "it goes");
        check(!sent.drop(), "and goes only once");
    }

    public static void main(String[] args) throws Exception {
        page();

        String todo = source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java");
        String service = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseService.java");
        String flash = source("app/src/main/java/com/teydralab/autark/android/phoneuse/ShotFlash.java");

        // The light: after the picture, only for the person, never in the next picture.
        check(todo.contains("Bitmap full = service.capture(session, Long.MAX_VALUE, false);\n        pageTaken();"), "the screenshot button flashes once its picture is there");
        check(todo.contains("Bitmap full = service.capture(session, deadline, keyboardWasOurs);\n            pageTaken();"), "Send flashes once its picture is there");
        check(!service.contains("ShotFlash") && !service.contains("pageTaken"), "the AI's own screenshots do not flash");
        check(part(todo, "void prepareShot(ShotHide hide) {", "\n    }").contains("flash.end();"), "the light is gone before the next picture");
        check(part(todo, "boolean hideForShot() throws InterruptedException {", "capture.hide(true);").contains("flash.end();"), "also on the other way to a picture");
        check(service.contains("R.id.autark_flash).equals(id)"), "a light Android still lists is a known cover, not a foreign window");
        check(service.contains("R.id.autark_camera).equals(id)") && service.contains("R.id.autark_drop_bin).equals(id)"),
                "the camera preview and the drop target are our own covers: Send with an open camera still takes the page");
        check(service.contains("if (getResources().getResourceName(R.id.autark_flash).equals(id) || getResources().getResourceName(R.id.autark_cover).equals(id)) continue;"),
                "the light and the black cover are no control of the bubble");
        check(flash.contains("FLAG_NOT_FOCUSABLE") && flash.contains("FLAG_NOT_TOUCHABLE"), "a tap during the light reaches the page");
        check(flash.contains("if (!ValueAnimator.areAnimatorsEnabled()) return;"), "no light with animations switched off");
        check(flash.contains("main.postDelayed(limit, LIMIT_MS);") && flash.contains("removeViewImmediate(light)"), "the light never stays");

        // The page Send took: seen before the draft is cleared, gone with its Send.
        String atSend = part(todo, "private FutureTask<TodoPost.Shot> captureAtSend() {", "return new TodoPost.Shot(jpeg);");
        check(atSend.contains("if (fromPanel) showPage(turn, full);"), "the panel's Send shows its page before the picture is handed on");
        check(atSend.contains("boolean fromPanel = look == Look.PANEL;"), "a Send without the panel shows none");
        check(todo.contains("if (closed || turn != sendTurn || !busy || look != Look.PANEL) return;"), "a late page of an ended Send is not shown");
        String strip = part(todo, "private void renderStrip() {", "\n    }");
        check(strip.contains("stripScroll.setVisibility(post.bare() && page == null ? View.GONE : View.VISIBLE);"), "the strip shows for the page alone");
        check(strip.contains("if (!busy && !draftEmpty()) sentPage.drop();"), "a new draft does not carry the sent page");
        check(strip.contains("seen.setContentDescription(\"Screenshot of this page, sent along\");"), "the page is named for a screen reader");
        check(part(todo, "private void show(Look next) {", "\n    }").contains("if (wakeTake) stopWake();\n            dropSentPage();"), "folding takes it away");
        check(todo.contains("setBusy(false);\n                    dropSentPage();\n                    say(error.getMessage());")
                && todo.contains("setBusy(false);\n                    dropSentPage();\n                    say(\"Not sent. Check phone storage.\");"), "a failed Send does not look sent");
        check(todo.contains("{ awaiting = null; dropSentPage(); }"), "a refused one neither");
        check(todo.contains("main.postDelayed(pageOver, sentPage.rest(SystemClock.elapsedRealtime()));"), "out of reach it is seen, then goes");

        System.out.println(assertions + " sent page assertions passed.");
    }
}
