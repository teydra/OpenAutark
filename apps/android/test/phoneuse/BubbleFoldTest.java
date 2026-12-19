// Owns: host checks of the bubble's shape and place (Stanislaus, 18.12.2026): dropped roughly over its icon it goes home, the
// open panel's x stands where the bubble was, the panel grows out of that spot and folds back into it, and the x closes
// this small window only. The pure part runs for real; what only a device can show is pinned in the sources.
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
    }

    /** The panel's outer edge on the x's side is the dot's outer edge, wherever the dot is and the panel has room. */
    private static void corner() {
        int dot = 120, width = 700, screen = 1080;
        for (int x = 0; x <= screen - dot; x += 10) {
            boolean left = TodoPlace.left(x, dot, screen);
            int at = TodoPlace.panel(x, 300, dot, width, 400, screen, 2400)[0];
            boolean room = left ? x + width <= screen : x + dot - width >= 0;
            if (room) check(left ? at == x : at + width == x + dot, "the x's corner is not the dot's at " + x);
            else check(at == (left ? screen - width : 0), "without room the panel stays whole on the screen at " + x);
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
        check(show.contains("if (opening) closeAt(TodoPlace.left(params.x, dp(DOT_DP), screen[0]));")
                && show.indexOf("closeAt(") < show.indexOf("TodoPlace.panel(params.x"), "the x goes to the dot's side when the panel opens");
        String corner = part(button, "private void closeAt(boolean left) {", "private View surface()");
        check(corner.contains("head.removeView(closeIcon);\n        head.addView(closeIcon, left ? 0 : head.getChildCount());"), "first or last in the head");
        check(corner.contains("left ? 0 : dp(ICON_DP), dp(4))"), "the line about the call ends below Call on both sides");

        // the x closes only this window, folding first; a second tap or another button does nothing meanwhile
        String panel = part(button, "private LinearLayout makePanel() {", "private ImageView icon(");
        check(panel.contains("closeIcon = icon(R.id.autark_action_collapse, R.drawable.ic_todo_close, \"Collapse\", () -> { dodgeTouched = appFront; fold(); });"), "the x folds the panel");
        check(panel.contains("if (folding != null) return true;"), "a folding panel takes no tap");
        String fold = part(button, "private void fold() {", "private void collapse() {");
        check(fold.contains("if (window != null && window == folding) return;"), "one fold at a time");
        check(fold.contains("if (window == null || !window.fold(closeIcon)) { collapse(); return; }"), "without an animation it closes at once");
        check(fold.contains("main.postDelayed(() -> { if (activity == window) collapse(); }, BubbleTyping.FOLD_MS);"), "the clock closes this very window, with or without frames");
        check(!fold.contains("HIDDEN") && !fold.contains("hide("), "the bubble itself stays");
        check(part(button, "private void sent() {", "DONE_MS);").contains("if (look == Look.PANEL) fold();"), "a sent task folds the panel too");
        check(button.contains("activity = folding = null;"), "a closed window leaves no fold behind");
        // whoever needs the page under the panel at once (the camera, the files, the app itself) never waits for an animation
        check(part(button, "private void pick(Picker picker) {", "private BubblePick.Done pickResult()").contains("collapse();") && button.split("[^.]fold\\(\\);", -1).length == 3, "only the x and a sent task fold");
        check(button.contains("if (look == Look.PANEL) collapse();\n        }\n    };"), "a window that went by itself closes at once");

        // the animation: the window's own content view only, from the x, and none when the person turned animations off
        check(part(button, "@Override public void attach(BubbleTyping window) {", "@Override public void resized()").contains("resizePanel();\n            window.grow(closeIcon);"), "the panel grows out of the x");
        String moves = part(typing, "static final int GROW_MS", "EditText editor() {");
        check(moves.contains("GROW_MS = 160, FOLD_MS = 130;"), "short");
        check(part(moves, "void grow(View spot) {", "boolean fold(View spot) {").contains("if (!ValueAnimator.areAnimatorsEnabled()) return;"), "animations off: it stands there");
        check(moves.contains("if (!ValueAnimator.areAnimatorsEnabled() || !content.isLaidOut()) return false;"), "animations off: it closes at once");
        check(moves.contains("removeOnPreDrawListener(this);\n                if (open != BubbleTyping.this) return true;"), "a window that closed before its first frame is left alone");
        check(!moves.contains("owner.") && !moves.contains("getChildAt") && !moves.contains("spot.set") && !moves.contains("spot.animate"), "never the panel: BubbleCapture owns its alpha");
        check(moves.contains("content.offsetDescendantRectToMyCoords(spot, at);") && moves.split("pivot\\(spot\\);", -1).length == 3, "both ways turn around the x");
        check(part(typing, "private void release() {", "gone.ended();").contains("content.animate().cancel();\n        content.removeAllViews();"), "a window that goes ends its animation");
    }

    public static void main(String[] args) throws Exception {
        home();
        corner();
        wiring();
        System.out.println(assertions + " bubble fold assertions passed.");
    }
}
