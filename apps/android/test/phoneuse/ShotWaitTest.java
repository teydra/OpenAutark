// Owns: host checks of the bubble's Send (Mika's emulator run of 0.3.23 against Demo Workshop, 29.11.2026, task_85ypyfmg): the
// screenshot of a Send waits long enough for the closing keyboard (the first Send tap with the keyboard open said "no
// screenshot"), never treats that wait as a privacy guarantee, hides both overlays until the frame without them is on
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

    private static long millis(String code, String name) {
        java.util.regex.Matcher at = java.util.regex.Pattern.compile("static final long " + name + " = ([0-9_]+);").matcher(code);
        check(at.find(), name + " stands in the source");
        return Long.parseLong(at.group(1).replace("_", ""));
    }

    /** The AI bar added right before the picture, as ShotHide.confirm runs it: see-through before its first frame, a picture
     *  only once it came and that frame was drawn, none when it never came. */
    private static void enteringBar() throws InterruptedException {
        for (boolean comes : new boolean[]{true, false}) {
            BubbleCapture agent = new BubbleCapture();
            float[] alpha = {1};
            agent.bind(a -> alpha[0] = a);
            BubbleCapture.Shot shot = new BubbleCapture.Shot(false);
            agent.begin(shot, false);
            shot.confirmed(); // the to-do button
            ShotWait.Entry entry = new ShotWait.Entry(shot::confirmed, shot::cancel);
            check(alpha[0] == 0 && !shot.ready() && !shot.cancelled(), "a bar on its way is see-through already and holds the picture, it does not end it");
            if (comes) entry.came();
            entry.late(); // its limit runs out in both cases
            entry.came();
            check(shot.await(0) == comes && shot.cancelled() != comes, comes ? "a bar that came in time allows the picture, its limit changes nothing then" : "a bar that never came gives no picture, coming late neither");
            agent.end(shot);
        }
    }

    private static String got(ShotWait.Answer<String> answer) {
        try { return answer.get(); }
        catch (ShotFail none) { return none.why.name(); }
    }

    /** One window's picture as UseService.alone asks for it: Android may stay silent on the first request (24.12.2026). */
    private static void answers() throws InterruptedException {
        ShotWait.Answer<String> answer = new ShotWait.Answer<>();
        answer.asked();
        check(!answer.await(0) && got(answer).equals("TIMEOUT"), "silent: not over, and no picture so far");
        answer.asked();
        answer.came("second");
        check(answer.await(0) && got(answer).equals("second"), "the second request brings the picture the first one never brought");
        answer.came("first");
        check(got(answer).equals("second"), "a picture that comes too late changes nothing");

        answer = new ShotWait.Answer<>();
        answer.asked();
        answer.asked();
        answer.refused(ShotFail.refused(3));
        check(!answer.await(0), "a second request that Android finds too soon does not end the wait for the first");
        answer.came("first");
        check(answer.await(0) && got(answer).equals("first"), "a slow phone's first picture still counts");

        answer = new ShotWait.Answer<>();
        answer.asked();
        answer.refused(ShotFail.refused(6));
        check(answer.await(0) && got(answer).equals("PROTECTED"), "a refusal of all that was asked ends the wait at once, with Android's reason");

        check(ShotWait.SILENT_MS > 333, "Android refuses a second request for one window within 333 ms");
        check(ShotWait.HIDE_MS - ShotWait.SILENT_MS >= 1_000, "the second request keeps most of a Send's time");
    }

    private static void screenshots(boolean explicit) throws InterruptedException {
        BubbleCapture task = new BubbleCapture();
        BubbleCapture agent = new BubbleCapture();
        float[] alpha = {1, 1, 1};
        task.bind(a -> alpha[0] = a, a -> alpha[1] = a);
        agent.bind(a -> alpha[2] = a);
        for (boolean open : new boolean[]{false, true}) {
            BubbleCapture.Shot shot = new BubbleCapture.Shot(explicit);
            task.begin(shot, open);
            agent.begin(shot, false);
            check(alpha[0] == (explicit && !open ? 1 : 0), "only explicit may show the closed button");
            check(alpha[1] == 0, "even an initially closed panel is masked");
            check(alpha[2] == (explicit ? 1 : 0), "non-editing agent bar follows route");
            shot.confirmed();
            check(!shot.ready(), "one overlay cannot authorize a screenshot");
            shot.confirmed();
            check(shot.await(0), "stable committed surfaces allow capture");
            task.changed(); // collapse or open between request and Android's result
            check(!shot.ready() && alpha[1] == 0, "a transition invalidates an in-flight image");
            task.changed();
            check(!shot.ready(), "returning to the original state cannot restore confirmation");
            task.end(shot);
            agent.end(shot);
            check(alpha[0] == 1 && alpha[1] == 1 && alpha[2] == 1, "restore after rejection");
        }

        // 20.12.2026: a window picture leaves the overlays out by itself – nothing goes off, the proof rules stay.
        BubbleCapture.Shot kept = new BubbleCapture.Shot(explicit, true);
        task.begin(kept, true);
        agent.begin(kept, true);
        check(alpha[0] == 1 && alpha[1] == 1 && alpha[2] == 1, "a window picture keeps bubble, panel and bar on the screen");
        kept.confirmed();
        check(!kept.ready(), "a kept picture still needs both overlays");
        kept.confirmed();
        check(kept.await(0), "both confirmed: the window picture may start");
        task.changed();
        check(!kept.ready() && alpha[0] == 1, "a transition still invalidates it, without hiding anything");
        task.end(kept);
        agent.end(kept);
        task.hide(true);
        check(alpha[0] == 0 && alpha[1] == 0, "hideForShot (recording) still hides");
        task.hide(false);

        BubbleCapture.Shot reply = new BubbleCapture.Shot(explicit);
        task.begin(reply, false);
        agent.begin(reply, true);
        check(alpha[2] == 0, "open reply is private on both routes");
        reply.confirmed();
        reply.confirmed();
        check(reply.ready(), "masked reply was committed");
        task.bind();
        task.bind(a -> alpha[0] = a, a -> alpha[1] = a);
        check(!reply.ready() && alpha[0] == 0 && alpha[1] == 0, "recreated surfaces start hidden and invalidate the old frame");
        task.end(reply);
        agent.end(reply);

        BubbleCapture.Shot late = new BubbleCapture.Shot(explicit);
        task.begin(late, true);
        late.confirmed();
        check(!late.await(0), "missing second commit times out");
        task.end(late);
        BubbleCapture.Shot next = new BubbleCapture.Shot(explicit);
        task.begin(next, true);
        late.confirmed();
        task.end(late);
        check(!late.ready() && !next.ready() && alpha[1] == 0, "late confirmation and cleanup cannot affect another shot");
        next.confirmed();
        next.confirmed();
        check(next.ready(), "fresh confirmations work after timeout");
        next.cancel();
        check(!next.ready(), "late screenshot callback after cancellation cannot deliver pixels");
        task.end(next);
        check(alpha[1] == 1, "panel restored after timeout");
    }

    private static void privacy() {
        BubbleCapture.Session clean = BubbleCapture.Session.connected(3, null);
        BubbleCapture.Session pending = clean.launch();
        BubbleCapture.Session open = pending.attached();
        BubbleCapture.Session closed = open.ended();
        BubbleCapture.Session reopened = closed.launch().attached();
        for (int sdk : new int[]{30, 31, 32, 33, 34, 36}) {
            for (boolean explicit : new boolean[]{false, true}) {
                check(clean.route(sdk, explicit) == BubbleCapture.Route.DISPLAY, "clean ordinary and explicit routes work");
                check(pending.route(sdk, explicit) == BubbleCapture.Route.DENY, "unresolved activity launch");
                check(pending.ended().route(sdk, explicit) == BubbleCapture.Route.DISPLAY, "launch failed before any editor");
                for (BubbleCapture.Session state : new BubbleCapture.Session[]{open, closed, reopened, reopened.ended(),
                        closed.launch().ended(), BubbleCapture.Session.connected(3, 3), BubbleCapture.Session.connected(-1, 3),
                        BubbleCapture.Session.connected(3, -1), BubbleCapture.Session.connected(3, 4)}) {
                    check(state.route(sdk, explicit) == (sdk >= 34 && !explicit ? BubbleCapture.Route.WINDOW : BubbleCapture.Route.DENY),
                            "no display disclosure through close, rebind, failed reopen, restart or missing boot evidence");
                }
            }
        }
        check(clean.route(29, false) == BubbleCapture.Route.DENY, "legacy Android cannot take a picture");
        check(open != reopened && closed != reopened.ended() && clean != pending.ended(), "no ticket survives a round trip");
        check(BubbleCapture.Session.connected(4, 3).route(30, false) == BubbleCapture.Route.DISPLAY, "a different boot has no prior surfaces");

        BubbleCapture.Windows list = new BubbleCapture.Windows();
        check(list.page(false, 10, 20, 0) == null, "missing windows");
        list.application(1, "page", 1, false, false, true);
        check(list.page(true, 10, 20, 0) == null && list.page(false, 10, 20, 0) == null, "missing panel or focus");
        list.application(2, "editor", 2, true, true, false);
        BubbleCapture.Page page = list.page(true, 10, 20, 0);
        check(page != null && page.id == 1 && page.fits(10, 20) && !page.fits(10, 19), "only the page, no rescaling partial images");
        check(list.page(false, 10, 20, 0) == null, "lingering panel not accepted as closed");
        check(page.matches(list.page(true, 10, 20, 0)) && !page.matches(null)
                && !page.matches(list.page(true, 10, 20, 2)) && !page.matches(list.page(true, 20, 10, 0))
                && !page.matches(new BubbleCapture.Page(3, "page", 10, 20, 0, 2))
                && !page.matches(new BubbleCapture.Page(1, "other", 10, 20, 0, 2))
                && !page.matches(new BubbleCapture.Page(1, "page", 10, 20, 0, 3)), "reject changed target, panel or rotation");
        list.application(3, "other", 0, false, false, true);
        check(list.page(true, 10, 20, 0) == null, "ambiguous underlying apps");
        for (boolean full : new boolean[]{false, true}) {
            list = new BubbleCapture.Windows();
            list.application(1, "page", 2, true, false, full);
            check((list.page(false, 10, 20, 0) != null) == full, "post-close window requires focus and full bounds");
        }
        list = new BubbleCapture.Windows();
        list.application(1, "page", 2, false, false, true);
        list.application(2, "editor", 1, true, true, false);
        check(list.page(true, 10, 20, 0) == null, "editor behind app");
        together();
    }

    /** Stanislaus, 20.12.2026: the bubble stays during a screenshot – with two apps on the screen each window's picture is laid at its place. */
    private static void together() {
        BubbleCapture.Windows list = new BubbleCapture.Windows();
        list.application(1, "upper", 3, true, false, false);
        list.application(2, "lower", 2, false, false, false);
        check(list.screen(false, 100, 200, 0) == null, "no place known yet");
        list.place(1, 0, 0, 100, 95);
        list.place(2, 0, 105, 100, 200);
        BubbleCapture.Screen screen = list.screen(false, 100, 200, 0);
        check(list.page(false, 100, 200, 0) == null && screen != null && screen.apps.size() == 2 && screen.apps.get(0).id == 2, "both apps, the lowest first; an agent still gets only one app's page");
        check(screen.matches(list.screen(false, 100, 200, 0)) && !screen.matches(list.screen(false, 100, 200, 1)) && !screen.matches(null), "the same screen before and after");
        list.place(1, 0, 0, 100, 150);
        check(list.screen(false, 100, 200, 0).apps.get(1).bottom == 150 && list.screen(true, 100, 200, 0) == null, "no panel there");
        check(screen.apps.get(0).shaped(100, 95) && screen.apps.get(0).shaped(200, 190) && !screen.apps.get(0).shaped(95, 100) && !screen.apps.get(0).shaped(0, 0), "a scaled window's picture fits, one of another shape does not");
        list.application(9, "editor", 5, true, true, false);
        check(list.screen(true, 100, 200, 0) == null, "two windows with the focus are not one moment");
        list = new BubbleCapture.Windows();
        list.application(1, "upper", 3, false, false, false);
        list.application(2, "lower", 2, false, false, false);
        list.application(9, "editor", 5, true, true, false);
        list.place(1, 0, 0, 100, 95);
        list.place(2, 0, 105, 100, 200);
        check(list.screen(true, 100, 200, 0) != null, "under the open panel too");
        list.application(4, "small", 8, false, false, false);
        list.place(4, 60, 150, 95, 170);
        check(list.screen(true, 100, 200, 0) != null && list.screen(true, 100, 200, 0).apps.get(2).id == 4, "a small window stands above the panel, and in the picture above the apps");
        list.other(7, 2, false, false, "cover");
        check(list.screen(true, 100, 200, 0) == null, "never past an unknown window over one of them");
    }

    private static void covers() {
        for (boolean editing : new boolean[]{false, true}) {
            for (int layer : new int[]{-1, 1, 2, 3, 5}) {
                BubbleCapture.Windows list = new BubbleCapture.Windows();
                list.other(6, layer, false, false, "cover");
                list.application(1, "page", 2, !editing, false, true);
                if (editing) list.application(2, "editor", 4, true, true, false);
                check((list.page(editing, 10, 20, 0) != null) == (layer >= 0 && layer < 2),
                        "a large unknown unfocused cover at or above the page is ambiguous, even under the editor");
            }
        }
        BubbleCapture.Windows list = new BubbleCapture.Windows();
        list.application(1, "page", 2, true, false, true);
        list.other(2, 3, false, true, "bar");
        BubbleCapture.Page original = list.page(false, 10, 20, 0);
        check(original != null, "a harmless non-focused surface (identified, or small: ShotFailTest) is excluded by window capture");
        check(list.page(false, 0, 0, 0) == null, "missing screen bounds");
        list.other(3, 4, false, false, "cover");
        check(!original.matches(list.page(false, 10, 20, 0)), "new unfocused cover invalidates a pending window");
        for (boolean focused : new boolean[]{false, true}) {
            list = new BubbleCapture.Windows();
            list.application(1, "page", 2, true, false, true);
            list.other(focused ? 2 : 1, 3, focused, true, "bar");
            check(list.page(false, 10, 20, 0) == null, "focused cover or duplicate window id");
        }
        list = new BubbleCapture.Windows();
        list.application(1, "page", 2, true, false, true);
        list.application(1, "page", 2, true, false, true);
        check(list.page(false, 10, 20, 0) == null, "duplicate application");
        list = new BubbleCapture.Windows();
        list.application(1, null, 2, true, false, true);
        check(list.page(false, 10, 20, 0) == null, "missing application identity");
    }

    private static void failures() {
        BubbleCapture.Shot request = new BubbleCapture.Shot(false);
        request.confirmed();
        request.confirmed();
        request.cancel();
        check(!request.ready(), "all Android failures including rate limits cancel the one request");
        long deadline = ShotWait.deadline(20, false);
        check(ShotWait.remaining(20, deadline, 1_000) == 1_000, "hide wait is still bounded");
        check(ShotWait.remaining(deadline - 1, deadline, 5_000) == 1, "only the original Send budget remains");
        check(ShotWait.remaining(deadline, deadline, 5_000) == 0, "deadline is exclusive");
        check(ShotWait.remaining(deadline + 1, deadline, 5_000) == 0, "late results have no budget");
        check(ShotWait.remaining(20, Long.MAX_VALUE, 5_000) == 5_000, "manual capture keeps its callback timeout");
    }

    private static void quality() {
        for (int color : new int[]{0xff000000, 0xff030303, 0x00ffffff, 0x01ffffff}) {
            check(!BubbleCapture.hasContent(720, 1600, (row, y) -> java.util.Arrays.fill(row, color)),
                    "black, near-black or transparent frame");
        }
        check(!BubbleCapture.hasContent(720, 1600, (row, y) -> {
            java.util.Arrays.fill(row, y < 100 || y > 1500 ? 0xffaaaaaa : 0xff000000);
            if (y == 800) row[360] = 0xffffffff;
        }), "system bars and one bright pixel");
        check(!BubbleCapture.hasContent(720, 1600, (row, y) ->
                java.util.Arrays.fill(row, y >= 740 && y < 860 ? 0xff00cc66 : 0xff000000)), "horizontal strip");
        check(!BubbleCapture.hasContent(1600, 720, (row, y) ->
                java.util.Arrays.fill(row, 740, 860, 0xff00cc66)), "vertical strip");
        check(BubbleCapture.hasContent(720, 1600, (row, y) -> java.util.Arrays.fill(row, 0xff00cc66)),
                "green control");
        check(BubbleCapture.hasContent(720, 1600, (row, y) -> {
            java.util.Arrays.fill(row, 0xff000000);
            if (y % 90 < 4) for (int x = 120; x < 560; x += 16) row[x] = 0xff444444;
        }), "sparse dark text on a black page");
    }

    public static void main(String[] args) throws Exception {
        privacy();
        covers();
        failures();
        quality();
        enteringBar();
        answers();
        screenshots(false);
        screenshots(true);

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
        check(deadline - never >= ShotWait.HIDE_MS - 16, "time remains for an isolated window capture, not a display fallback");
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
        int cap = service.indexOf("Bitmap capture(BubbleCapture.Session session, long deadline, boolean waitForKeyboard)");
        String capture2 = service.substring(cap, service.indexOf("boolean keyboardVisible()", cap));
        check(todo.split("service\\.capture\\(", -1).length == 3, "one manual and one Send request; no outer retries");
        check(capture2.contains("onFailure(int code) { refused.set(ShotFail.refused(code)); request.cancel(); done.countDown(); }")
                && !capture2.contains("RateLimited") && !capture2.contains("deadline =") && !capture2.contains("Thread.sleep(1_100)")
                && !captureAtSend.contains("Thread.sleep(") && capture2.split("capture\\(session,", -1).length == 2,
                "every Android failure is terminal: no new attempt or new deadline");
        check(capture2.contains("done.await(ShotWait.remaining(SystemClock.elapsedRealtime(), deadline, 5_000)")
                && capture2.contains("if (SystemClock.elapsedRealtime() >= deadline) throw ShotFail.of(ShotFail.Why.TIMEOUT);\n        if (image == null)")
                && captureAtSend.contains("SystemClock.elapsedRealtime() >= deadline"), "Send rejects late callbacks, images and JPEGs");
        String agent = service.substring(service.indexOf("private Map<String, Object> screenshot("), cap);
        check(service.contains("if (\"screenshot\".equals(op)) target.beginScreenshot(step);")
                && !agent.contains("target.looked(") && !agent.contains("look(")
                && agent.indexOf("if (full == null)") < agent.indexOf("checkedImage(")
                && agent.indexOf("checkedImage(") < agent.indexOf("scaled.compress(")
                && agent.indexOf("scaled.compress(") < agent.indexOf("Base64.encodeToString(")
                && agent.indexOf("Base64.encodeToString(") < agent.indexOf("session != BubbleTyping.session()")
                && agent.contains("current != this || !state.presenting(step) || !state.acting()")
                && agent.indexOf("!state.acting()") < agent.indexOf("target.captured("),
                "denied, blank, interrupted or superseded screenshots cannot publish a typing target");
        check(capture2.contains("observation.dispatch(screenshotField(page))")
                && service.contains("field.getWindowId() != root.getWindowId()")
                && service.contains("page.id != root.getWindowId()") && service.contains("!pkg.equals(page.pkg)"),
                "match the focused field to the captured window");
        check(capture2.contains("windows.other(window.getId(), window.getLayer(), window.isFocused(), knownCover(window, display)\n")
                && capture2.contains("|| BubbleCapture.small(bounds.width(), bounds.height(), size[0], size[1]), pkg);")
                && capture2.contains("root.getWindowId() != window.getId()") && capture2.contains("getCurrentInputMethodInfo()")
                && capture2.contains("R.id.autark_todo") && capture2.contains("R.id.autark_ai_bar")
                && capture2.contains("SIGNATURE_MATCH") && capture2.contains("display.contains(bounds)"), "identify cover exceptions");
        check(service.contains("checkedImage(full, width, height)") && capture2.contains("checkedImage(full, size[0], size[1])")
                && capture2.contains("BubbleCapture.hasContent(width, height,"), "check the final agent and attachment images");
        String alone = capture2.substring(capture2.indexOf("private BubbleCapture.Screen apps("), capture2.indexOf("private BubbleCapture.Page capturePage("));
        check(alone.contains("if (Build.VERSION.SDK_INT < 34) return null;") && alone.contains("catch (ShotFail | RuntimeException unclear) { return null; }")
                && capture2.contains("BubbleCapture.Screen apps = windowFirst ? apps(session) : null;")
                && capture2.contains("route == BubbleCapture.Route.WINDOW && apps == null ? capturePage(session) : null;\n"
                        + "            if (apps != null) route = BubbleCapture.Route.WINDOW;")
                && capture2.contains("new ShotHide(asSeen, windowFirst && (apps != null || page != null))")
                && agent.contains("capture(session, Long.MAX_VALUE, false, asSeen, false, observation)")
                && service.contains("capture(session, deadline, waitForKeyboard, false, true, null)"),
                "20.12.2026: the person's picture is the apps' windows alone where it can be, and then the bubble stays; agents keep the display");
        check(capture2.split("!apps\\.matches\\(apps\\(session\\)\\)", -1).length == 3 && alone.contains("new Rect(app.left, app.top, app.right, app.bottom)")
                && alone.contains("if (!app.shaped("), "the same windows before and after, each picture at its window's place");
        check(alone.contains("answer.await(ShotWait.remaining(from, deadline, ShotWait.SILENT_MS))") && alone.split("\\bask\\(app, answer\\);", -1).length == 3
                && alone.contains("answer.await(ShotWait.remaining(SystemClock.elapsedRealtime(), deadline, 5_000))")
                && alone.contains("|| SystemClock.elapsedRealtime() + AGAIN_MS >= deadline) throw no;"),
                "24.12.2026: a window Android stays silent about is asked again in time, and none is asked for once a Send's time is over");
        check(capture2.contains("if (route == BubbleCapture.Route.DENY) throw session.denied(")
                && !capture2.replace(alone, "").contains("return null;") && agent.contains("catch (ShotFail none) { android.util.Log.w(\"autark\", \"screenshot: \" + none.log()); missed = none; full = null; }")
                && agent.contains(": missed != null ? missed.forAi() :")
                && capture2.contains("if (route == BubbleCapture.Route.DISPLAY) {")
                && capture2.contains("takeScreenshotOfWindow(page.id, getMainExecutor(), callback)")
                && capture2.contains("page.fits(buffer.getWidth(), buffer.getHeight())")
                && capture2.contains("if (!request.ready() || session != BubbleTyping.session() || current != this || shown != bubble || button != todo)\n"
                        + "                    throw ShotFail.of(ShotFail.Why.CHANGED);\n                return shot.get();")
                && capture2.contains("page.matches(capturePage(session))"), "shared route and callback checks");
        String dark = source("app/src/main/java/com/teydralab/autark/android/phoneuse/CoverShot.java");
        check(service.contains("CoverShot.take(this, size[0], size[1], session.exposed)")
                && dark.contains("edited && type == AccessibilityWindowInfo.TYPE_INPUT_METHOD")
                && dark.contains("BubbleTyping.class.getName().contentEquals(root.getClassName())"),
                "no fading editor or pending predictions in a dark-screen capture");
        String typing = source("app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleTyping.java");
        check(service.contains("BubbleTyping.connect(this);") && service.indexOf("BubbleTyping.connect(this);") < service.indexOf("current = this;")
                && typing.contains("session = session.launch();") && typing.indexOf("session = session.launch();") < typing.indexOf("context.startActivity(intent)")
                && typing.contains("if (!protectEditor())")
                && !typing.contains("FLAG_SECURE") && !source("app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleCamera.java").contains("FLAG_SECURE")
                && typing.indexOf("if (!protectEditor())") < typing.indexOf("owner.attach(this)")
                && typing.contains("session = session.ended();"), "both editor hosts share launch and teardown protection");
        check(typing.contains("getNoBackupFilesDir()") && typing.contains("Settings.Global.BOOT_COUNT")
                && typing.contains("Files.readAllBytes(marker(context))") && typing.contains("Files.write(marker(this)")
                && typing.indexOf("Files.write(marker(this)") < typing.indexOf("session = session.attached();")
                && typing.contains("catch (IOException | RuntimeException failed) { return false; }"),
                "a failed durable boot marker must prevent editor attachment");
        check(capture2.contains("ShotWait.keyboardWaitOver(") && capture2.contains("ShotWait.KEYBOARD_SETTLE_MS"), "UseService waits for the keyboard by ShotWait and lets the page settle");
        check(!capture2.contains("if (SystemClock.elapsedRealtime() >= deadline) throw ShotFail.of(ShotFail.Why.TIMEOUT);\n                Thread.sleep(16);"), "the keyboard wait no longer ends in 'no screenshot'");
        check(capture2.contains("new ShotHide(asSeen, windowFirst && (apps != null || page != null))") && capture2.contains("if (!request.await(ShotWait.remaining(SystemClock.elapsedRealtime(), deadline, 1_000))) throw ShotFail.of(")
                && capture2.indexOf("request.await(") < capture2.indexOf("takeScreenshot("), "both routes require confirmation before capture");
        check(capture2.contains("if (!request.ready()") && capture2.contains("if (!done.await(")
                && capture2.contains("request.cancel();") && capture2.contains("hide.release();"), "reject late results and release observers");
        check(todo.contains("hide.confirm(surface(), main, \"dot\")") && todo.contains("if ((look == Look.PANEL) != (next == Look.PANEL)) capture.changed()")
                && bubble.contains("hide.confirm(view, main, \"bubble\")") && bubble.contains("stack.typing() || editor != null"), "watch task and reply transitions");
        String hide = source("app/src/main/java/com/teydralab/autark/android/phoneuse/ShotHide.java");
        check(hide.contains("if (shot.keep || view.getVisibility() != View.VISIBLE) { shot.confirmed(); return; }")
                && hide.indexOf("view.addOnAttachStateChangeListener(this);") < hide.indexOf("if (shot.keep ||"),
                "a kept window picture or a view that shows nothing needs no frame, but a detached overlay still cancels it");
        check(hide.contains("shot::confirmed, () -> { missing = name + \" drew no frame\"; shot.cancel(); }")
                && hide.contains("onViewDetachedFromWindow(View view) { missing = \"an overlay went\"; shot.cancel(); }")
                && capture2.contains("\"overlays not hidden: \" + hide.missing()")
                && hide.contains("registerFrameCommitCallback") && hide.contains("COMMIT_LIMIT_MS") && hide.contains("SETTLE_MS"), "ShotHide waits for the frame commit, with a limit");
        check(hide.indexOf("view.addOnAttachStateChangeListener(this);") < hide.indexOf("if (view.isAttachedToWindow()) { hidden(view, main, name); return; }")
                && hide.contains("}), shot::cancel);") && hide.contains("main.postDelayed(entry::late, ENTER_LIMIT_MS);"),
                "a window just added gets its time to come, watched from the start; one that never comes gives no picture");
        check(millis(hide, "ENTER_LIMIT_MS") + millis(hide, "COMMIT_LIMIT_MS") + millis(hide, "SETTLE_MS") < 1_000,
                "coming, its frame and the composition fit into the second the capture waits for both overlays");
        check(todo.contains("input.setGravity(Gravity.BOTTOM)") && !todo.contains("input.setGravity(Gravity.CENTER_VERTICAL)"), "plus, mic and send sit at the bottom of the input row");
        check(todo.contains("private void keepWhole() { keepSend(); }") && todo.contains("keepSend(); keepDraft();"), "text changes and menu/strip changes keep the send button");
        int say = todo.indexOf("private void say(String text)");
        check(todo.substring(say, todo.indexOf("private void setBusy", say)).contains("keepSend();"), "the status line is followed by keepSend");
        check(!todo.contains("Bildschirmfreigabe") && !todo.contains("screen access"), "the failure line names no screen sharing (there is none on this path)");

        System.out.println(assertions + " bubble send assertions passed.");
    }
}
