// Owns: host checks of RecordRule – the element under a touch (the smallest clickable box), its label from a child text,
// the kept points of a finger's way, the fingerprint and the change check; and that StepDeadline gives a recording and a
// replay their own limits. Never: a device test.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class RecordRuleTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static Map<String, Object> row(int parent, String cls, String text, boolean clickable, int... b) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("parent", parent);
        row.put("cls", cls);
        if (text != null) row.put("text", text);
        row.put("bounds", new ArrayList<Object>(Arrays.asList(b[0], b[1], b[2], b[3])));
        if (clickable) row.put("clickable", true);
        return row;
    }

    public static void main(String[] args) {
        List<Map<String, Object>> rows = new ArrayList<>();
        rows.add(row(-1, "FrameLayout", null, true, 0, 0, 1080, 2400));      // 0: a clickable root
        rows.add(row(0, "FrameLayout", null, true, 140, 1000, 340, 1200));   // 1: key "1" (a frame)
        rows.add(row(1, "TextView", "1", false, 200, 1060, 280, 1140));      // 2: its digit
        rows.add(row(0, "Button", "OK", true, 440, 1000, 640, 1200));        // 3: a button with its own text

        check(RecordRule.hit(rows, 240, 1100) == 1, "the smallest clickable box under the point");
        check(RecordRule.hit(rows, 500, 1100) == 3, "a button");
        check(RecordRule.hit(rows, 10, 10) == 0, "only the root holds it");
        check("1".equals(RecordRule.label(rows, 1)), "a frame's label is its child's text");
        check("OK".equals(RecordRule.label(rows, 3)), "a button's own text");
        Map<String, Object> element = RecordRule.element(rows, 1);
        check("FrameLayout".equals(element.get("cls")) && "1".equals(element.get("label")) && element.get("b") != null, "the element keeps class, bounds and label");
        check(RecordRule.clickables(rows).size() == 3, "every clickable box is in the fingerprint");

        // the keypad's confirm key ends a try (RecordSession.startsOver)
        check(RecordRule.confirmKey(rows, 3), "a key that says OK");
        check(!RecordRule.confirmKey(rows, 1), "a digit is no confirm key");
        Map<String, Object> enter = row(-1, "ViewGroup", null, true, 700, 1000, 900, 1200);
        enter.put("id", "com.android.systemui:id/key_enter"); // the lock screen's own key, in any language
        check(RecordRule.confirmKey(Arrays.asList(enter), 0), "Android's key_enter");
        Map<String, Object> arrow = row(-1, "ImageButton", null, true, 700, 1000, 900, 1200);
        arrow.put("desc", "Enter");
        check(RecordRule.confirmKey(Arrays.asList(arrow), 0), "an unnamed key described as Enter");

        int[] screen = { 1080, 2316 };
        check(!RecordRule.drawn(Arrays.asList(new float[] { 300, 1500, 0 }, new float[] { 330, 1520, 90 }), screen), "a tap that wobbles is a tap");
        check(RecordRule.drawn(Arrays.asList(new float[] { 270, 1300, 0 }, new float[] { 540, 1300, 200 }), screen), "from one pattern dot to the next is a drawing");
        check(RecordRule.drawn(Arrays.asList(new float[] { 270, 1300, 0 }, new float[] { 800, 1300, 200 }, new float[] { 275, 1300, 400 }), screen), "a drawing that ends where it began is one too");

        RecordRule.Track track = new RecordRule.Track(1_000);
        track.add(100, 100, 1_000);
        track.add(101, 101, 1_010); // under MIN_MOVE: only kept as the last position
        track.add(110, 100, 1_020);
        track.add(111, 100, 1_030);
        List<float[]> kept = track.end();
        check(kept.size() == 3, "small moves dropped, the last position kept: " + kept.size());
        check(kept.get(0)[2] == 0 && kept.get(2)[2] == 30, "ms since the finger came down");

        RecordRule.Track tap = new RecordRule.Track(5);
        tap.add(50, 50, 5);
        check(tap.end().size() == 1, "a tap is one point");

        List<List<Object>> before = RecordRule.clickables(rows);
        check(!RecordRule.changed("a", true, before, "a", true, RecordRule.clickables(rows)), "same app, lock and boxes");
        check(RecordRule.changed("a", true, before, "a", false, before), "the lock went");
        check(RecordRule.changed("a", false, before, "b", false, before), "another app");
        check(RecordRule.changed("a", false, before, "a", false, before.subList(0, 1)), "other boxes");

        // Review 06.12.2026: a recording the app got more of than the recorder is never stored.
        check(RecordRule.whileRecording(false, "screenshots") == null, "no recording: screen reads go on");
        check(String.valueOf(RecordRule.whileRecording(true, "screenshots")).contains("screenshots must wait"), "a recording runs: a screen read is refused");
        check(RecordRule.incomplete(4, 0, 0, 0, 4) == null, "four taps passed on, four clicks: whole");
        check(RecordRule.incomplete(1, 0, 0, 0, 0) == null, "a pattern swipe passes on without a click: whole");
        check(RecordRule.incomplete(3, 0, 0, 0, 4) != null, "a click more than strokes passed on: a touch slipped through the faded layer");
        check(RecordRule.incomplete(3, 1, 0, 0, 3) != null, "a finger Android cancelled on the layer");
        check(RecordRule.incomplete(3, 0, 1, 0, 3) != null, "a passed-on stroke Android cancelled");
        check(RecordRule.incomplete(64, 0, 0, 1, 64) != null, "more strokes than a recording holds");
        // Re-review 06.12.2026: Android folds events of one type within notificationTimeout into the newest – counting clicks needs 0.
        check(RecordRule.clickCountTimeout(true, 1000) == 0, "while clicks are counted, every click arrives on its own");
        check(RecordRule.clickCountTimeout(false, 1000) == 1000, "afterwards the configured timeout again");
        check(RecordRule.realFinger(true, false), "a touchscreen finger is recorded");
        check(!RecordRule.realFinger(true, true), "adb's input tap (a virtual device) is not");
        check(!RecordRule.realFinger(false, false), "a touch without a known device is not");

        check(StepDeadline.limitMs("record", false, 90_000, 0) > 2 * 90_000 && StepDeadline.limitMs("record", false, 90_000, 0) < 200_000, "a recording waits for the person (90 s to tap Start, a fresh 90 s for Stop), under the PC's 200 s (RECORD_WAIT_MS)");
        check(StepDeadline.limitMs("gesture", false, 60_000, 15_000) == 20_000, "a replay its length and 5 s");
        check(StepDeadline.limitMs("gesture", false, 60_000, 500) == StepDeadline.STEP_MS, "a short replay the ordinary limit");
        System.out.println("RecordRuleTest: " + assertions + " assertions passed");
    }
}
