// Owns: host checks of the bubble's Send (Mika's emulator run of 0.3.23 against Demo Workshop, 29.11.2026, task_85ypyfmg): the
// screenshot of a Send waits long enough for the closing keyboard (the first Send tap with the keyboard open said "no
// screenshot"), takes the picture with the keyboard rather than none, hides both overlays until the frame without them is on
// the screen (the bubble was in 3 of 10 pictures), and the send button keeps its place while the text grows (TodoPlace.keepSend).
// Pure parts run for real; what only a device can show is pinned in the sources. Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class ShotWaitTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    /** The capture's wait for the keyboard as UseService.capture runs it: when (ms after the tap) the picture may start, or -1 when the keyboard never went. */
    private static long pictureStarts(long keyboardClosesAfter, long deadlineAfter) {
        long now = 0;
        while (now < keyboardClosesAfter && !ShotWait.keyboardWaitOver(now, deadlineAfter)) now += 16; // keyboardVisible() until it closed
        return now;
    }

    public static void main(String[] args) throws Exception {
        // 1. The keyboard of the person's typing: the first Send tap
        long tap = 0;
        long deadline = ShotWait.deadline(tap, true);
        check(deadline - tap >= 2_500, "typing with the keyboard open: the capture has at least 2.5 s (it had 650 ms for everything)");
        check(ShotWait.deadline(tap, false) == tap + ShotWait.HIDE_MS, "no keyboard: only the hide and the screenshot");
        long closes = 1_200; // a keyboard closing on a slow screen (software GPU), longer than the old 650 ms
        long start = pictureStarts(closes, deadline);
        check(start >= closes && start < ShotWait.keyboardLimit(deadline), "a keyboard that needs 1.2 s is waited for: the picture starts after it went, with time left for the hide");
        check(ShotWait.deadline(tap, true) - start >= ShotWait.HIDE_MS, "after the wait the whole hide and screenshot time is still there");
        long never = pictureStarts(Long.MAX_VALUE, deadline);
        check(never >= ShotWait.keyboardLimit(deadline) && never < ShotWait.keyboardLimit(deadline) + 16, "a keyboard that never goes: the wait ends at its limit");
        check(deadline - never >= ShotWait.HIDE_MS - 16, "…and the picture is still taken (with the keyboard in it), not given up");
        check(!ShotWait.keyboardWaitOver(0, deadline) && ShotWait.keyboardWaitOver(ShotWait.keyboardLimit(deadline), deadline), "the wait is over exactly at the limit");
        check(ShotWait.keyboardLimit(Long.MAX_VALUE) > 0, "the AI's screenshot (no deadline) never overflows");

        // 2. The send button stays where it is
        int screen = 2400;
        // a second text line (+60 px in the row, panel 300 tall, 60 below the row): the top goes up by 60, the button stays
        int y = 400, height = 300, below = 70;
        int sendBefore = y + height - below;
        int y2 = TodoPlace.keepSend(y, height, below, height + 60, below, screen);
        check(y2 == y - 60 && y2 + height + 60 - below == sendBefore, "a text line more: the top moves up by the line, the send button stays");
        int y3 = TodoPlace.keepSend(y2, height + 60, below, height, below, screen);
        check(y3 == y && y3 + height - below == sendBefore, "the line goes again: the panel is back where it was");
        // the status line sits under the send row: it grows downwards and moves nothing
        int y4 = TodoPlace.keepSend(y, height, below, height + 30, below + 30, screen);
        check(y4 == y, "the status line appears: the top stays, the button stays");
        // the strip or the menu above the row
        int y5 = TodoPlace.keepSend(y, height, below, height + 40 + 4, below, screen);
        check(y5 == y - 44 && y5 + height + 44 - below == sendBefore, "the strip above grows: the button stays");
        // at the screen's edges the panel stays whole (only then the button has to move)
        check(TodoPlace.keepSend(30, height, below, height + 60, below, screen) == 0, "no room above: the top is at 0");
        check(TodoPlace.keepSend(screen - height, height, below, height + 30, below + 30, screen) == screen - height - 30, "no room below: the panel stays whole");
        // four lines of the Send-tap miss (befund 2): from one to four lines the button never moves while there is room
        int lineHeight = 48;
        int top = 500;
        int h = 260;
        int button = top + h - below;
        for (int lines = 2; lines <= 4; lines++) {
            int nextTop = TodoPlace.keepSend(top, h, below, h + lineHeight, below, screen);
            h += lineHeight;
            top = nextTop;
            check(top + h - below == button, "line " + lines + ": the send button is where the first line had it");
        }

        // 3. The wiring (a device shows the rest)
        String todo = source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java");
        String service = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseService.java");
        String bubble = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseBubble.java");
        int capture = todo.indexOf("private FutureTask<TodoPost.Shot> captureAtSend()");
        String captureAtSend = todo.substring(capture, todo.indexOf("private TodoPost.Shot requiredPicture", capture));
        check(captureAtSend.contains("ShotWait.deadline(") && !captureAtSend.contains("+ 650"), "a Send's capture takes its time from ShotWait, not a fixed 650 ms");
        check(captureAtSend.indexOf("ShotWait.deadline(") < captureAtSend.indexOf("endTyping();"), "the deadline starts before the keyboard is told to close");
        check(captureAtSend.contains("Thread.sleep(1_100)"), "a failed picture is tried once more after Android's one-per-second pause");
        int cap = service.indexOf("Bitmap capture(long deadline, boolean waitForKeyboard)");
        String capture2 = service.substring(cap, service.indexOf("private boolean keyboardVisible()", cap));
        check(capture2.contains("ShotWait.keyboardWaitOver(") && capture2.contains("ShotWait.KEYBOARD_SETTLE_MS"), "UseService waits for the keyboard by ShotWait and lets the page settle");
        check(!capture2.contains("if (SystemClock.elapsedRealtime() >= deadline) return null;\n                Thread.sleep(16);"), "the keyboard wait no longer ends in 'no screenshot'");
        check(!capture2.contains("if (!bubble.hideForShot() ||"), "a hide that was late does not cost the picture");
        check(todo.contains("ShotHide.afterFrame(root, main, hidden::countDown)") && bubble.contains("ShotHide.afterFrame(view, main, hidden::countDown)"),
                "both overlays hide until the frame without them has been committed (ShotHide)");
        String hide = source("app/src/main/java/com/teydralab/autark/android/phoneuse/ShotHide.java");
        check(hide.contains("registerFrameCommitCallback") && hide.contains("COMMIT_LIMIT_MS") && hide.contains("SETTLE_MS"), "ShotHide waits for the frame commit, with a limit");
        check(todo.contains("input.setGravity(Gravity.BOTTOM)") && !todo.contains("input.setGravity(Gravity.CENTER_VERTICAL)"), "plus, mic and send sit at the bottom of the input row");
        check(todo.contains("private void keepWhole() { keepSend(); }") && todo.contains("afterTextChanged(android.text.Editable now) { keepSend(); keepDraft(); }"), "text changes and menu/strip changes keep the send button");
        int say = todo.indexOf("private void say(String text)");
        check(todo.substring(say, todo.indexOf("private void setBusy", say)).contains("keepSend();"), "the status line is followed by keepSend");
        check(!todo.contains("Bildschirmfreigabe") && !todo.contains("screen access"), "the failure line names no screen sharing (there is none on this path)");

        System.out.println(assertions + " bubble send assertions passed.");
    }
}
