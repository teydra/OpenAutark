// Owns: host checks of the bubble's shape and place (Stanislaus, 18.12.2026 and 20.12.2026): dropped roughly over its icon it
// goes home, dropped on the red target it hides, the open panel has the bubble's mark exactly where the bubble was, wherever that is
// (Stanislaus, 28.12.2026: it stays in place and only turns), the panel opens around it and closes into it, and the mark or a tap beside closes this small window only. The pure part runs for real; what only a device can show is pinned in the sources.
// Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class BubbleFoldTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String name) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"),
                "app/src/main/java/com/teydralab/autark/android/phoneuse/" + name + ".java")), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    /** The part of a source from one text to the next one after it. */
    private static String part(String text, String from, String to) {
        int start = text.indexOf(from);
        check(start >= 0, "missing in the source: " + from);
        int end = text.indexOf(to, start + from.length());
        check(end > start, "missing after " + from + ": " + to);
        return text.substring(start, end);
    }

    private static void home() {
        check(TodoPlace.home(100, 100, 400, 400, 100, 100, 30), "the finger on the icon is home");
        check(TodoPlace.home(100, 130, 400, 400, 100, 100, 30) && !TodoPlace.home(100, 131, 400, 400, 100, 100, 30), "the reach is a circle around the icon's middle: 30 in, 31 out");
        // the finger took the dot at its lower right edge: it is too far from the icon, the dot itself lies over it
        check(TodoPlace.home(128, 128, 110, 110, 100, 100, 30), "the dot over its icon is home, wherever the finger holds it");
        check(!TodoPlace.home(150, 150, 132, 132, 100, 100, 30), "the dot beside its icon is not home");
        check(!TodoPlace.home(0, 0, 0, 0, -1, -1, 30) && !TodoPlace.home(5, 5, 5, 5, -1, 5, 30) && !TodoPlace.home(5, 5, 5, 5, 5, -1, 30), "an icon that is not shown takes nothing in");
        // the red drop target that hides the bubble (Stanislaus, 20.12.2026): bottom middle, lifted, the same round reach
        int[] bin = TodoPlace.bin(1080, 2400, 180, 200);
        check(bin[0] == 540 && bin[1] == 2400 - 200 - 90, "the target stands in the bottom middle");
        check(TodoPlace.bin(1080, 100, 180, 200)[1] == 90, "on a tiny screen it stays whole on it");
        check(TodoPlace.overBin(540, 2110, 900, 900, bin, 135) && !TodoPlace.overBin(540, 1974, 900, 900, bin, 135), "the finger over it hides; above its reach not");
        check(TodoPlace.overBin(10, 10, 540, 2150, bin, 135), "the dot itself over it hides too");
        check(!TodoPlace.overBin(540, 2110, 540, 2110, null, 135), "no target, no drop");
    }

    /** The panel's mark lies over the dot's middle wherever the dot is: nothing jumps sideways when it opens. */
    private static void corner() {
        int dot = 120, width = 700, screen = 1080, inset = 72;
        for (int x = inset - dot / 2; x <= screen - inset - dot / 2; x += 10) {
            int[] at = TodoPlace.openSide(x, dot, width, 0, inset, screen);
            int mark = at[2] == 1 ? at[0] + inset : at[0] + at[1] - inset;
            check(mark == x + dot / 2, "the mark is not over the dot at " + x);
            check(at[0] >= 0 && at[0] + at[1] <= screen, "the panel stays whole on the screen at " + x);
        }
    }

    /** Stanislaus, 28.12.2026: the bubble stays in place and only turns. On phones of several sizes and densities, with bars and a cutout:
     *  from every place the dot can be dropped at, the open panel's mark has its middle on the very same px, and the panel is whole
     *  between the phone's bars. */
    private static void stays() {
        // width, height, bars left, top, right, bottom, density
        float[][] phones = { { 1080, 2340, 0, 84, 0, 45, 2.8125f }, { 1080, 2340, 0, 84, 0, 135, 2.8125f }, { 1440, 3088, 0, 110, 0, 60, 3.75f }, { 720, 1600, 0, 48, 0, 96, 1.75f },
                { 2340, 1080, 84, 63, 0, 45, 2.8125f }, { 1080, 2400, 0, 0, 0, 0, 3.375f }, { 1080, 2400, 0, 90, 0, 48, 2.625f } };
        for (float[] phone : phones) {
            float d = phone[6];
            int[] room = { (int) phone[2], (int) phone[3], (int) (phone[0] - phone[2] - phone[4]), (int) (phone[1] - phone[3] - phone[5]) };
            int dot = TodoPlace.even(40 * d), mark = TodoPlace.even(36 * d), glyph = TodoPlace.even(20 * d), pad = Math.round(6 * d), above = Math.round(4 * d);
            check(dot % 2 == 0 && mark % 2 == 0 && glyph % 2 == 0 && Math.abs(dot - 40 * d) <= 1, "the dot, its mark and the round in the panel have their middle on a whole px");
            int height = Math.round(130 * d), keys = TodoPlace.keys(0, 0, room[3], room[2]);
            for (int x = -dot; x <= phone[0] + dot; x += 7) for (int y = -dot; y <= phone[1] + dot; y += 41) {
                int[] at = TodoPlace.rest(x, y, dot, pad + mark / 2, above + mark / 2, pad + mark / 2, room);
                int[] again = TodoPlace.rest(at[0], at[1], dot, pad + mark / 2, above + mark / 2, pad + mark / 2, room);
                check(again[0] == at[0] && again[1] == at[1], "a dot at rest rests");
                int midX = at[0] + dot / 2 - room[0], midY = at[1] + dot / 2 - room[1];
                int[] side = TodoPlace.openSide(at[0] - room[0], dot, Math.round(264 * d), Math.round(200 * d), pad + mark / 2, room[2]);
                int markX = side[2] == 1 ? side[0] + pad + side[3] + mark / 2 : side[0] + side[1] - pad - side[3] - mark / 2;
                check(markX == midX, "the mark moves sideways at " + at[0] + " on " + phone[0] + ": " + markX + " for " + midX);
                check(side[0] >= 0 && side[0] + side[1] <= room[2] && side[1] >= Math.round(200 * d), "the panel is whole and holds its buttons");
                int[] top = TodoPlace.openTop(at[1] - room[1], dot, height, above + mark / 2, pad + mark / 2, 0, room[3], keys, Math.round(184 * d));
                int markY = top[1] == 1 ? top[0] + height - pad - mark / 2 : top[0] + above + mark / 2;
                check(markY == midY, "the mark moves up or down at " + at[1] + " on " + phone[1] + ": " + markY + " for " + midY);
                check(top[0] >= 0 && top[0] + height <= room[3], "the panel is whole between the bars");
            }
        }
        // a dot well inside stays where the finger left it; one at the edge or under a bar stands a few px off it
        int[] room = { 0, 84, 1080, 2211 };
        int[] free = TodoPlace.rest(500, 900, 112, 68, 62, 68, room), corner = TodoPlace.rest(0, 0, 112, 68, 62, 68, room), low = TodoPlace.rest(968, 2228, 112, 68, 62, 68, room);
        check(free[0] == 500 && free[1] == 900, "in the open nothing moves it");
        check(corner[0] == 12 && corner[1] == 84 + 6 && low[0] == 1080 - 12 - 112 && low[1] == 84 + 2211 - 12 - 112, "4 dp off the side, clear of the bars");
        // a narrow screen: the buttons need more than the room beside the mark, so the panel reaches past it and the mark stays
        int[] slim = TodoPlace.openSide(420, 120, 792, 700, 72, 1000);
        check(slim[3] > 0 && (slim[2] == 1 ? slim[0] + 72 + slim[3] : slim[0] + slim[1] - 72 - slim[3]) == 480, "the mark stands farther in instead of moving");

        // the keyboard: where it would push a panel hanging under the mark, the panel stands over the mark from the start
        int dot = 112, height = 366, room3 = 2211, keys = 860, limit = room3 - keys;
        int[] high = TodoPlace.openTop(500, dot, height, 62, 68, 0, room3, keys, 520);
        check(high[1] == 0 && high[0] + height <= limit, "far above the keyboard it hangs under the mark");
        int kept = 0;
        for (int y = 0; y <= limit - 68 - dot / 2; y += 5) {
            int[] at = TodoPlace.openTop(y, dot, height, 62, 68, 0, room3, keys, 520);
            int mid = y + dot / 2, mark = at[1] == 1 ? at[0] + height - 68 : at[0] + 62;
            if (mid >= 62) { check(at[0] + height <= limit && mark == mid, "the keyboard pushes a panel whose mark it leaves free, at " + y); kept++; }
        }
        check(kept > 200, "all the way down to the keyboard");
        check(TodoPlace.openTop(1100, dot, height, 62, 68, 0, room3, keys, 900)[1] == 0, "with no room above for what opens over the head it hangs");
        check(TodoPlace.openTop(1700, dot, height, 62, 68, 0, room3, 0, 520)[1] == 0 && TodoPlace.openTop(2000, dot, height, 62, 68, 0, room3, 0, 9999)[1] == 1, "without a keyboard only the screen's end decides");
        check(TodoPlace.keys(860, 2211, 2211, 1080) == 860 && TodoPlace.keys(860, 2211, 1000, 2256) == 0 && TodoPlace.keys(0, 0, 2000, 1080) == 800, "the last keyboard of this room, else a usual one, none on its side");
    }

    private static void wiring() throws Exception {
        String button = source("TodoButton"), typing = source("BubbleTyping"), pull = source("BubblePull");
        // the drag back: both the finger and the dot's own middle are asked, before the dot snaps
        String drag = part(button, "case MotionEvent.ACTION_MOVE: {", "case MotionEvent.ACTION_UP:");
        check(drag.contains("params.x + dotPx / 2, params.y + dotPx / 2, dotPx * 3 / 4)")
                && drag.indexOf("inside(startX + Math.round(dx), startY + Math.round(dy))") < drag.indexOf("BubblePull.homeNear(") && drag.indexOf("BubblePull.homeNear(") < drag.indexOf("params.x = home[0]"), "the dot's own middle counts too");
        check(pull.contains("if (!TodoPlace.home(x, y, dotX, dotY, homeX, homeY, radius)) return null;"), "one rule says what is home");

        // the x: the side is taken from the dot's place, before the panel moves there
        String show = part(button, "private void show(Look next) {", "private void closeAt(");
        check(show.contains("closeAt(side[2] == 1, side[3]);") && show.indexOf("TodoPlace.openSide(from[0] - room[0]") < show.indexOf("closeAt(")
                && show.indexOf("closeAt(") < show.indexOf("TodoPlace.openTop(from[1] - room[1]") && show.contains("headAt(top[1] == 1, top[1] == 0 && top[0] - agentFloor() < dp(QUICK_ROOM_DP));"),
                "the mark goes to the dot's side and height when the panel opens");
        String corner = part(button, "private void closeAt(boolean left, int in) {", "private View surface()");
        check(corner.contains("head.removeView(closeIcon);") && corner.contains("if (left) at.leftMargin = in; else at.rightMargin = in;\n        head.addView(closeIcon, left ? 0 : head.getChildCount(), at);"), "first or last in the head, as far in as the panel reaches past it");
        check(!button.contains("callLine"), "no line under Call (Stanislaus, 20.12.2026: no explaining texts)");

        // no x: the bubble's own mark closes only this window, folding first; a second tap or another button does nothing meanwhile
        String panel = part(button, "private LinearLayout makePanel() {", "private ImageView icon(");
        check(panel.contains("closeIcon = icon(new BubbleOver.Mark(service), R.id.autark_action_collapse, R.drawable.ic_stat_autark, \"Collapse\", () -> fold());")
                && !button.contains("R.drawable.ic_todo_close, \"Collapse\""), "the mark folds the panel; there is no x");
        check(panel.contains("round.setColor(MARK_BG);") && panel.contains("round.setStroke(") && panel.contains("closeIcon.setBackground(round);"), "the bubble is a round of its own on the panel");
        String frame = source("BubbleOver");
        check(panel.contains("closeIcon.setRotation(BubbleOver.TURN);") && frame.contains("TURN = 90f;"), "the mark stands a quarter turned while open");
        // one mark in every frame (28.12.2026): the frame draws it over the panel, never scaled or faded with it, and it starts and ends as the dot
        String draws = part(frame, "@Override protected void dispatchDraw(Canvas canvas) {", "\n    }");
        check(draws.indexOf("canvas.scale(size, size, x, y);") < draws.indexOf("canvas.restore();") && draws.indexOf("canvas.restore();") < draws.indexOf("canvas.rotate(TURN * turned, x, y);")
                && draws.indexOf("canvas.rotate(") < draws.indexOf("spot.paint(canvas);") && draws.contains("canvas.drawBitmap(dot, x - dot.getWidth() / 2f, y - dot.getHeight() / 2f, seen);"), "the panel's own size is over before the mark is drawn");
        check(part(button, "static void inScreen(WindowManager.LayoutParams at) {", "\n    }").contains("noSlide(at);") && button.contains("at.setCanPlayMoveAnimation(false)"), "Android slides no window of the bubble to its new corner");
        check(part(button, "private void fold() {", "private void collapse() {").contains("if (over == null && !standOver()) { collapse(); return; }\n        foldingOver = true;"), "it closes in the window the dot stands in");
        check(part(button, "private void stoodOver() {", "\n    }").contains("dropLeft();\n        if (foldingOver && over != null) foldOver();"), "from the app window only once the bubble's own shows the panel");
        check(part(button, "private View.OnTouchListener panelDrag() {", "private View makeTab() {").contains("keepPlace(place.edit(), mark[0] - dotPx / 2, mark[1] - dotPx / 2);"), "dragged with the panel, the bubble stays where it was put");
        // the panel stands in the bubble's own window, so the app below stays in front and gets the touches (AOSP ActivityRecordInputSink
        // swallows them beside an activity); its app window comes for the keyboard, the camera, the menu, and goes right after them
        String shows = part(button, "private void show(Look next) {", "private void closeAt(boolean left, int in) {");
        check(typing.contains("at.y = source.y + corner[1];") && source("BubbleOver").contains("room = BubbleTyping.room(getContext(), windows);"),
                "both windows count the panel's place from the same corner");
        check(shows.contains("over = new BubbleOver(service, windows);\n            standIn(over);") && shows.contains("over.open(closeIcon, closedLook(), this::step);")
                && shows.contains("} else if (locked()) main.postDelayed(this::overLock, BubbleOver.GROW_MS);"), "it always opens there, around the mark, and goes to the app window afterwards");
        check(part(button, "private void settle() {", "private void comeBack(").contains("if (windowWanted || typing || keysUp || camera != null || cameraOnAttach || shelf.inWindow()) return;")
                && part(button, "void popupsChanged() {", "private boolean popupOverPlace()").contains("appKeyboard();")
                && part(button, "private void ownKeyboard() {", "private void appKeyboard() {").contains("else if (keysUp) { keysUp = false; typingEnded(); }")
                && part(button, "private void typingEnded() {", "private View makeDot() {").contains("settleSoon();")
                && part(button, "private void cameraGone() {", "private void restoreButtons() {").contains("settleSoon();"), "the app window goes when nothing needs it any more");
        // the bubble's window also stands over the lock screen: with the bubble off there it closes, else the gallery does
        check(part(button, "private final BroadcastReceiver lockChanged", "private final SharedPreferences.OnSharedPreferenceChangeListener lockChoice").contains("if (over != null && access(off) == BubbleLock.Access.CLOSE) collapse();")
                && part(button, "private void sync() {", "private void refreshLanguage() {").contains("if (locked && menuOpen()) showMenu(false);"), "a locked phone shows no picture of its own");
        // no blink: the panel's picture stays until the app window that takes over is on the screen, and never where the panel no longer is
        check(part(button, "private void comeBack(BubbleTyping window) {", "private void dropPicture() {").contains("window.whenFocused(() -> main.postDelayed(() -> { if (picture == mine) dropPicture(); }, SHOWN_MS));")
                && part(button, "private void slide(int y) {", "\n    }").contains("if (picture == null) slide();")
                && part(button, "private void dropPicture() {", "\n    }").contains("if (slip != 0 && sliding == null) slide();"), "the picture goes once the window is seen, and only then the panel moves with the keyboard");
        // a tap beside the panel reaches the app below; the panel stays when a button there took it, else it folds (BubbleAnswerTest)
        check(part(button, "@Override public boolean outside(float x, float y) {", "@Override public void keyboard(").contains("if (look != Look.PANEL) return false;\n            if (camera != null && camera.covers(x, y)) return true;\n            cameraOff();\n            beside();\n            return true;"), "a tap beside asks the app below, one on the camera's preview stays the camera's");
        check(part(button, "private void beside() {", "private void answered()").contains("!standOver())) { fold(); return; }"), "a panel that cannot go on over the app folds");
        check(part(button, "private void unanswered() {", "private void answered()").contains("if (over != null && service.keyboardVisible()) return;"), "typing in the app below never folds it");
        check(typing.contains("if (owner == null || !owner.outside(event.getRawX(), event.getRawY())) finish();") &&typing.contains("FLAG_NOT_TOUCH_MODAL | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH"), "the outside touch goes to the owner and on to the app");
        check(panel.contains("if (foldingOver) return true;"), "a closing panel takes no tap");
        String fold = part(button, "private void fold() {", "private void collapse() {");
        check(fold.contains("if (foldingOver) return;"), "one fold at a time");
        check(fold.contains("if (!window.fold(closeIcon, closedLook(), this::step, closed)) { collapse(); return; }"), "without an animation it closes at once");
        check(fold.contains("Runnable closed = () -> { if (over == window) collapse(); };") && fold.contains("main.postDelayed(closed, BubbleOver.lateMs());"), "this very window closes, with or without frames");
        check(!fold.contains("HIDDEN") && !fold.contains("hide("), "the bubble itself stays");
        check(part(button, "private void sent() {", "DONE_MS);").contains("if (look == Look.PANEL) fold();"), "a sent task folds the panel too");
        check(part(button, "private void dropOver() {", "\n    }").contains("foldingOver = false;"), "a closed window leaves no fold behind");
        // whoever needs the page under the panel at once (the camera, the files, the app itself) never waits for an animation
        String moon = part(button, "BubbleMoon.start(pc, order.trim(), main, problem -> {", "\n        });");
        check(moon.contains("pc == UseLink.linked()") && moon.contains("if (!same) {")
                && moon.indexOf("return;") < moon.indexOf("else if (look == Look.PANEL) fold();")
                && moon.contains("if (problem != null) say(problem);\n            else if (look == Look.PANEL) fold();"),
                "only an accepted Moonwalk order folds the panel, and never over a newer draft");
        check(part(button, "private void pick(Picker picker) {", "private BubblePick.Done pickResult()").contains("collapse();")
                && button.split("[^.]fold\\(\\);", -1).length == 5, "only the two paths for a tap beside the panel, a sent task and a started Moonwalk job call fold directly");
        check(button.contains("if (look == Look.PANEL) collapse();\n        }\n    };"), "a window that went by itself closes at once");

        // the animation: this frame's drawing only, around the mark, and none when the person turned animations off
        check(frame.contains("GROW_MS = 280, FOLD_MS = 190;"), "fluid, still short");
        check(draws.contains("round.addCircle(x, y, far * wide, Path.Direction.CW);") && draws.contains("offsetDescendantRectToMyCoords(spot, at);"), "it opens as a circle around the mark and closes into it");
        check(part(frame, "void open(Mark spot, Bitmap closed, Runnable step) {", "boolean fold(").contains("if (!ValueAnimator.areAnimatorsEnabled()) return;"), "animations off: it stands there");
        check(part(frame, "boolean fold(Mark spot, Bitmap closed, Runnable step, Runnable done) {", "\n    }").contains("if (!ValueAnimator.areAnimatorsEnabled() ||"), "animations off: it closes at once");
        check(!frame.contains("getChildAt(0).setAlpha") && !frame.contains(".animate()"), "never the panel: BubbleCapture owns its alpha");
        check(part(frame, "void leavePicture() {", "\n    }").contains("end();") && !typing.contains(".animate()"), "a panel that goes to its app window stands whole there");
    }

    /** A dictation records on behind the folded bubble (26.12.2026, Stanislaus). */
    private static void dictationLivesOn() throws Exception {
        String button = source("TodoButton");
        String collapse = part(button, "private void collapse() {", "\n    }");
        check(collapse.contains("if ((talk != null || dictation != null && dictation == wakeWords) && (guarded() || dictation == null || !dictation.wentOn())) finishDictation();") && collapse.split("finishDictation", -1).length == 2
                && !collapse.contains("dropDictation"), "folding or a tap beside ends only a take \"Hey Autark\" began and that heard nothing more");
        String dictation = source("Dictation");
        check(dictation.contains("boolean wentOn() { return sure() && (followed || check.after(held.words(), firstSaid)")
                && dictation.contains("if (counted > after) followed = true;") && dictation.contains("after = hit + mic.late() + SpokenAudio.samples(VoiceEar.HUM_MS);"),
                "only a confirmed take with a voice or words behind \"Hey Autark\" goes on");
        check(part(button, "private void renderTake() {", "\n    }").contains("root.post(this::dodgeAgent);"), "an idle dot steps out from under the AI's bubble again");
        // the fresh review (32.1.3): what a take behind the fold may not do
        check(button.contains("boolean mayUseField = shared.maySubmit(link.origin()) && words() != null && current && ("), "a spoken send never waits for a field the fold took away");
        check(part(button, "private void pick(Picker picker) {", "private BubblePick.Done pickResult()").contains("if (talk != null || dictation != null && dictation == wakeWords) finishDictation();"), "a picker ends the words' take: nothing leaves without the file");
        check(button.contains("if (request.hold && look != Look.PANEL && !dark) Toast.makeText(") && collapse.contains("ranOn = dictation; wakeFrom = Look.PANEL;")
                && button.contains("boolean spokenTurn = take == wakeWords && take != ranOn;"), "behind the fold nothing waits or ends without a word");
        check(part(button, "private void show(Look next) {", "\n    }").contains("renderTake();")
                && part(button, "private void keepAwake() {", "\n    }").contains("renderTake();"), "the dot follows every look and every take");
        String mark = part(button, "private void renderTake() {", "\n    }");
        check(mark.contains("R.drawable.ic_todo_mic") && mark.contains("RED") && mark.contains("\"Autark to-do, recording\"")
                && mark.contains("tabBar.getBackground()"), "a recording take shows on the dot and on the edge tab");
        check(part(button, "private void dropHold() {", "\n    }").contains("takeShown == 0"), "a hold that is dropped leaves a take's ring");
        check(part(button, "private final BroadcastReceiver lockChanged", "private final SharedPreferences.OnSharedPreferenceChangeListener lockChoice")
                .contains("if (off && talk == null && (look != Look.PANEL || activity != null)) { if (sendAfter == null) leaveCallTake(); finishDictation(); }"), "the screen going off ends a folded take, its words kept");
        check(part(button, "void microphone() {", "\n    }").contains("if (talk == null) { if (sendAfter == null) leaveCallTake(); finishDictation(); }")
                && part(button, "private void collapse() {", "\n    }").contains("if (sendAfter == null) leaveCallTake();"), "Autark's page takes the microphone over, and no call is made from half a take");
        check(part(button, "private void open() {", "\n    }").contains("if (busy && dictation != null && !transcribing) { finishDictation(); return; }"), "behind a file picker the dot still stops the take");
        check(mark.contains("wakeHushed") && part(button, "public void onRecordingConfigChanged", "\n        }").contains("renderTake();"), "a take another app silences does not look like it hears");
        check(part(button, "void dodgeAgent() {", "\n    }").contains("at[2] == 1 && takeShown == 0"), "a recording dot never hides");
        check(button.contains("\"Dictation ended \u2013 your words are kept in the bubble.\""), "a take that ends out of sight says so");
    }

    public static void main(String[] args) throws Exception {
        home();
        corner();
        stays();
        wiring();
        dictationLivesOn();
        System.out.println(assertions + " bubble fold assertions passed.");
    }
}
