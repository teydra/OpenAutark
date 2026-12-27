// Owns: host checks of the bubble's shape and place (Stanislaus, 18.12.2026 and 20.12.2026): dropped roughly over its icon it
// goes home, dropped on the red target it hides, the open panel keeps the bubble's mark where the bubble was, the panel
// unfolds out of that spot and folds back into it, and the mark or a tap beside closes this small window only. The pure part runs for real; what only a device can show is pinned in the sources.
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

    private static void wiring() throws Exception {
        String button = source("TodoButton"), typing = source("BubbleTyping"), pull = source("BubblePull");
        // the drag back: both the finger and the dot's own middle are asked, before the dot snaps
        String drag = part(button, "case MotionEvent.ACTION_MOVE: {", "case MotionEvent.ACTION_UP:");
        check(drag.contains("params.x + dp(DOT_DP) / 2, params.y + dp(DOT_DP) / 2, dp(DOT_DP) * 3 / 4)")
                && drag.indexOf("params.y = TodoPlace.clamp(startY") < drag.indexOf("BubblePull.homeNear(") && drag.indexOf("BubblePull.homeNear(") < drag.indexOf("params.x = home[0]"), "the dot's own middle counts too");
        check(pull.contains("if (!TodoPlace.home(x, y, dotX, dotY, homeX, homeY, radius)) return null;"), "one rule says what is home");

        // the x: the side is taken from the dot's place, before the panel moves there
        String show = part(button, "private void show(Look next) {", "private void closeAt(");
        check(show.contains("closeAt(side[2] == 1);") && show.indexOf("TodoPlace.openSide(params.x - room[0]") < show.indexOf("closeAt(")
                && show.indexOf("closeAt(") < show.indexOf("TodoPlace.openTop(params.y - room[1]") && show.contains("headAt(top[1] == 1, top[1] == 0 && top[0] - agentFloor() < dp(QUICK_ROOM_DP));"),
                "the mark goes to the dot's side and height when the panel opens");
        String corner = part(button, "private void closeAt(boolean left) {", "private View surface()");
        check(corner.contains("head.removeView(closeIcon);\n        head.addView(closeIcon, left ? 0 : head.getChildCount());"), "first or last in the head");
        check(!button.contains("callLine"), "no line under Call (Stanislaus, 20.12.2026: no explaining texts)");

        // no x: the bubble's own mark closes only this window, folding first; a second tap or another button does nothing meanwhile
        String panel = part(button, "private LinearLayout makePanel() {", "private ImageView icon(");
        check(panel.contains("closeIcon = icon(R.id.autark_action_collapse, R.drawable.ic_stat_autark, \"Collapse\", () -> fold());")
                && !button.contains("R.drawable.ic_todo_close, \"Collapse\""), "the mark folds the panel; there is no x");
        check(panel.contains("round.setColor(MARK_BG);") && panel.contains("round.setStroke(") && panel.contains("closeIcon.setBackground(round);"), "the bubble is a round of its own on the panel");
        String turn = part(button, "private void turnMark(boolean open, int ms) {", "private View surface()");
        check(turn.contains("float to = open ? MARK_TURN : 0;") && turn.contains("closeIcon.animate().rotation(to)") && button.contains("MARK_TURN = 90f;"), "the mark stands a quarter turned while open");
        check(part(button, "@Override public void attach(BubbleTyping window) {", "@Override public void resized()").contains("window.grow(closeIcon);\n            turnMark(true, BubbleTyping.GROW_MS);")
                && part(button, "private void fold() {", "private void collapse() {").contains("turnMark(false, BubbleTyping.FOLD_MS);"), "it turns with the grow and back with the fold");
        // the panel stands in the bubble's own window, so the app below stays in front and gets the touches (AOSP ActivityRecordInputSink
        // swallows them beside an activity); its app window comes for the keyboard, the camera, the menu, and goes right after them
        String shows = part(button, "private void show(Look next) {", "private void closeAt(boolean left) {");
        check(typing.contains("at.y = source.y + corner[1];") && source("BubbleOver").contains("room = BubbleTyping.room(getContext(), windows);"),
                "both windows count the panel's place from the same corner");
        check(shows.contains("if (!locked() && !cameraOnAttach) { over = new BubbleOver(service, windows); standIn(over); }")
                && shows.contains("if (over == null) { BubbleTyping.begin(service, host); return; }\n        over.grow(closeIcon);\n        turnMark(true, BubbleTyping.GROW_MS);"), "it opens there, out of the mark");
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
                && part(button, "private void keepAboveKeyboard() {", "private String currentText()").contains("dropPicture();"), "the picture goes once the window is seen");
        // a tap beside the panel reaches the app below; the panel stays when a button there took it, else it folds (BubbleAnswerTest)
        check(part(button, "@Override public boolean outside(float x, float y) {", "@Override public void keyboard(").contains("if (look != Look.PANEL) return false;\n            if (camera != null && camera.covers(x, y)) return true;\n            cameraOff();\n            beside();\n            return true;"), "a tap beside asks the app below, one on the camera's preview stays the camera's");
        check(part(button, "private void beside() {", "private void answered()").contains("!standOver())) { fold(); return; }"), "a panel that cannot go on over the app folds");
        check(part(button, "private void unanswered() {", "private void answered()").contains("if (over != null && service.keyboardVisible()) return;"), "typing in the app below never folds it");
        check(typing.contains("if (owner == null || !owner.outside(event.getRawX(), event.getRawY())) finish();") &&typing.contains("FLAG_NOT_TOUCH_MODAL | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH"), "the outside touch goes to the owner and on to the app");
        check(panel.contains("if (folding != null) return true;"), "a folding panel takes no tap");
        String fold = part(button, "private void fold() {", "private void collapse() {");
        check(fold.contains("if (window != null && window == folding) return;"), "one fold at a time");
        check(fold.contains("if (window == null || !window.fold(closeIcon)) { collapse(); return; }"), "without an animation it closes at once");
        check(fold.contains("main.postDelayed(() -> { if (activity == window) collapse(); }, BubbleTyping.FOLD_MS);"), "the clock closes this very window, with or without frames");
        check(!fold.contains("HIDDEN") && !fold.contains("hide("), "the bubble itself stays");
        check(part(button, "private void sent() {", "DONE_MS);").contains("if (look == Look.PANEL) fold();"), "a sent task folds the panel too");
        check(button.contains("activity = folding = null;"), "a closed window leaves no fold behind");
        // whoever needs the page under the panel at once (the camera, the files, the app itself) never waits for an animation
        check(part(button, "private void pick(Picker picker) {", "private BubblePick.Done pickResult()").contains("collapse();") && button.split("[^.]fold\\(\\);", -1).length == 4, "only a tap on nothing beside it and a sent task fold, besides the mark");
        check(button.contains("if (look == Look.PANEL) collapse();\n        }\n    };"), "a window that went by itself closes at once");

        // the animation: the window's own content view only, from the x, and none when the person turned animations off
        check(part(button, "@Override public void attach(BubbleTyping window) {", "@Override public void resized()").contains("resizePanel();\n            window.grow(closeIcon);"), "the panel grows out of the x");
        String moves = part(typing, "static final int GROW_MS", "EditText editor() {");
        check(moves.contains("GROW_MS = 280, FOLD_MS = 190;"), "fluid, still short");
        check(moves.contains("circle(at, true, GROW_MS, OUT);") && moves.contains("circle(at, false, FOLD_MS, IN);")
                && moves.contains("ViewAnimationUtils.createCircularReveal(content,"), "it unfolds as a circle out of the mark and back");
        check(part(typing, "private void release() {", "gone.ended();").contains("if (clip != null) clip.cancel();"), "a window that goes ends its circle");
        check(part(moves, "void grow(View spot) {", "boolean fold(View spot) {").contains("if (!ValueAnimator.areAnimatorsEnabled()) return;"), "animations off: it stands there");
        check(moves.contains("if (!ValueAnimator.areAnimatorsEnabled() || !content.isLaidOut()) return false;"), "animations off: it closes at once");
        check(moves.contains("removeOnPreDrawListener(this);\n                if (open != BubbleTyping.this) return true;"), "a window that closed before its first frame is left alone");
        check(!moves.contains("owner.") && !moves.contains("getChildAt") && !moves.contains("spot.set") && !moves.contains("spot.animate"), "never the panel: BubbleCapture owns its alpha");
        check(moves.contains("content.offsetDescendantRectToMyCoords(spot, at);") && moves.split("pivot\\(spot\\);", -1).length == 3, "both ways turn around the x");
        check(part(typing, "private void release() {", "gone.ended();").contains("content.animate().cancel();\n        content.removeAllViews();"), "a window that goes ends its animation");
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
        check(button.contains("boolean mayUseField = words() != null && current && ("), "a spoken send never waits for a field the fold took away");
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
        check(part(button, "void dodgeAgent() {", "\n    }").contains("TodoPlace.HIDDEN && takeShown == 0"), "a recording dot never hides");
        check(button.contains("\"Dictation ended \u2013 your words are kept in the bubble.\""), "a take that ends out of sight says so");
    }

    public static void main(String[] args) throws Exception {
        home();
        corner();
        wiring();
        dictationLivesOn();
        System.out.println(assertions + " bubble fold assertions passed.");
    }
}
