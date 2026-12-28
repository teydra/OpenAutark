// Owns: host checks of RecordRule – the element under a touch (the smallest clickable box), its label from a child text,
// the pattern view's element without its cells' words, typing no tap explains (task 2.1.74), the fingerprint and the
// change check; and that StepDeadline gives a recording and a replay their own limits. Never: a device test.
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

        // Task 2.1.74: the pattern view's element keeps only its own label – its cells' words change while drawing.
        List<Map<String, Object>> pattern = new ArrayList<>();
        Map<String, Object> view = row(-1, "android.view.View", null, false, 0, 1500, 1080, 2400);
        view.put("id", "com.android.settings:id/lockPattern");
        view.put("desc", "Pattern area");
        pattern.add(view);
        pattern.add(row(0, "android.view.View", "Dot 1", true, 0, 1500, 360, 1800));
        Map<String, Object> host = RecordRule.host(pattern.get(0));
        check("Pattern area".equals(host.get("label")) && "com.android.settings:id/lockPattern".equals(host.get("id")) && host.get("b") != null, "the host keeps its class, id, bounds and own label");
        Map<String, Object> bare = RecordRule.host(row(-1, "android.view.View", null, false, 0, 1500, 1080, 2400));
        check(!bare.containsKey("label"), "a host without its own words takes none");
        pattern.get(0).remove("desc");
        check("Dot 1".equals(RecordRule.label(pattern, 0)) && !RecordRule.host(pattern.get(0)).containsKey("label"), "label() reaches into a cell, host() does not");

        // Typing no tap explains spoils a take (a keyboard is another app, a paste no tap at all).
        long s = 1_000_000_000L;
        check(!RecordRule.typedWithoutClick(Arrays.asList(10 * s), Arrays.asList(10 * s + s / 5), 20 * s), "a keypad's key: the tap and the text change together");
        check(!RecordRule.typedWithoutClick(Arrays.asList(10 * s), Arrays.asList(10 * s - s / 2), 20 * s), "the change may come before its tap's event");
        check(RecordRule.typedWithoutClick(new ArrayList<Long>(), Arrays.asList(10 * s), 20 * s), "text with no tap at all");
        check(RecordRule.typedWithoutClick(Arrays.asList(10 * s), Arrays.asList(10 * s, 10 * s + s / 10), 20 * s), "two changes, one tap");
        check(RecordRule.typedWithoutClick(Arrays.asList(5 * s), Arrays.asList(10 * s), 20 * s), "a tap too long before");
        check(!RecordRule.typedWithoutClick(new ArrayList<Long>(), Arrays.asList(10 * s), 10 * s + s / 2), "a change younger than the window is not judged yet: its tap may still come");
        check(!RecordRule.typedWithoutClick(Arrays.asList(1 * s, 2 * s, 3 * s), Arrays.asList(1 * s, 2 * s, 3 * s), 20 * s), "a PIN: one change per key");
        check(!RecordRule.typedWithoutClick(Arrays.asList(1 * s, 2 * s), Arrays.asList(s + s / 2, 2 * s + s / 2), 20 * s), "each change finds its own tap");

        List<List<Object>> before = RecordRule.clickables(rows);
        check(!RecordRule.changed("a", true, before, "a", true, RecordRule.clickables(rows)), "same app, lock and boxes");
        check(RecordRule.changed("a", true, before, "a", false, before), "the lock went");
        check(RecordRule.changed("a", false, before, "b", false, before), "another app");
        check(RecordRule.changed("a", false, before, "a", false, before.subList(0, 1)), "other boxes");

        // Review 06.12.2026: a recording the app got more of than the recorder is never stored.
        check(RecordRule.whileRecording(false, "screenshots") == null, "no recording: screen reads go on");
        check(String.valueOf(RecordRule.whileRecording(true, "screenshots")).contains("screenshots must wait"), "a recording runs: a screen read is refused");
        // Review of PR 894, M1: the PC keeps a stored secret ready only for a refusal that says nothing was touched.
        check(String.valueOf(RecordRule.whileRecording(true, "touches")).endsWith(" Nothing was touched."), "a refusal while recording says nothing was touched");
        // Review of PR 894, S1, S6: a pattern from the lock screen is kept only as the try that unlocked the phone.
        check(RecordRule.STILL_LOCKED.equals(RecordRule.unlockRefusal(true, true, false, true)), "still locked after the pattern: refused");
        check(RecordRule.STILL_LOCKED.equals(RecordRule.unlockRefusal(true, true, true, true)), "locked again afterwards: refused");
        check(RecordRule.UNLOCKED_OTHERWISE.equals(RecordRule.unlockRefusal(true, true, false, false)), "unlocked, but not right after the pattern: refused");
        check(RecordRule.unlockRefusal(true, true, true, false) == null, "the pattern unlocked the phone: kept");
        check(RecordRule.unlockRefusal(true, false, false, true) == null, "no pattern (a SIM PIN keeps the phone locked): not this rule's");
        check(RecordRule.unlockRefusal(false, true, false, true) == null, "a pattern in Settings: not this rule's");
        for (String why : new String[] { RecordRule.STILL_LOCKED, RecordRule.UNLOCKED_OTHERWISE, RecordRule.IN_PAUSE }) check(!why.matches(".*\\d.*"), "a refusal names no number");
        // Review 2 of PR 894, F2: in time means when the keyguard opened, not when the recording looked (a slow look kept nothing).
        long end = 5_000_000_000L, ms = 1_000_000L;
        check(RecordRule.unlockedBy(end, end + 1_900 * ms), "opened 1.9 s after the try: in time");
        check(RecordRule.unlockedBy(end, end + RecordRule.UNLOCK_MS * ms), "opened right at the limit: in time");
        check(RecordRule.unlockedBy(end, end), "opened at the try's end: in time");
        check(!RecordRule.unlockedBy(end, end + 2_100 * ms), "opened 2.1 s after the try: not in time");
        check(!RecordRule.unlockedBy(end, end - 50 * ms), "opened before the try ended: something else opened it");
        check(!RecordRule.unlockedBy(end, -1), "never seen open: not in time");
        check(!RecordRule.unlockedBy(-1, end), "no try on the lock screen: not in time");
        check(RecordRule.unlockRefusal(true, true, RecordRule.unlockedBy(end, end + 1_900 * ms), false) == null, "opened 1.9 s after the try, looked at later: kept");
        check(RecordRule.UNLOCKED_OTHERWISE.equals(RecordRule.unlockRefusal(true, true, RecordRule.unlockedBy(end, end + 2_100 * ms), false)), "opened 2.1 s after the try: refused");
        check(RecordRule.STILL_LOCKED.equals(RecordRule.unlockRefusal(true, true, RecordRule.unlockedBy(end, -1), true)), "never opened, still locked: refused");
        // Review of PR 910, F1: only a replay that ended whole is kept; a cancelled or unsent one on the lock screen drops the take.
        check(RecordRule.padTry(true, 4, true) == RecordRule.PadTry.KEEP, "completed: kept, the unlock proves it");
        check(RecordRule.padTry(false, 5, true) == RecordRule.PadTry.DROP, "cancelled (a real finger came down) or not sent: the take goes");
        check(RecordRule.padTry(false, 3, true) == RecordRule.PadTry.NOTHING && RecordRule.padTry(true, 3, true) == RecordRule.PadTry.NOTHING, "under four dots: the keyguard counts nothing, nothing changes");
        check(RecordRule.padTry(false, 6, false) == RecordRule.PadTry.NOTHING, "off the lock screen: not this rule's");
        // F4: after two pad tries that left the phone locked, the pad stays off.
        check(!RecordRule.padSpent(1, end, end + 5_000 * ms), "one try: the pad comes back");
        check(!RecordRule.padSpent(2, end, end + 1_900 * ms), "two tries, the second may still unlock: wait");
        check(RecordRule.padSpent(2, end, end + 2_100 * ms), "two tries, still locked after the second: off");
        for (String why : new String[] { RecordRule.REPLAY_CUT, RecordRule.PAD_OFF }) check(!why.matches(".*\\d.*") && why.contains("✕"), "the line names no number and the way out");
        // F4: a try that began after the lock screen opened is no part of the unlock.
        check(RecordRule.afterUnlock(end + 1, end), "began after the unlock: not kept");
        check(!RecordRule.afterUnlock(end, end), "began at the unlock reading: still the lock screen's");
        check(!RecordRule.afterUnlock(end - 1, end), "began before the unlock: kept");
        check(!RecordRule.afterUnlock(end, -1), "not unlocked yet: kept");
        // 21.12.2026: the person's touches reach the phone live, so no touch of the AI may mix into them.
        for (String op : new String[] { "tap", "bubble_tap", "moon", "swipe", "type", "key", "gesture", "let_through", "open", "notification_action" }) check(RecordRule.TOUCHING.contains(op), op + " touches the phone");
        check(!RecordRule.TOUCHING.contains("tree") && !RecordRule.TOUCHING.contains("record"), "a read or the recording itself is no touch");
        // Re-review 06.12.2026: Android folds events of one type within notificationTimeout into the newest – counting clicks
        // and a pattern's dots needs 0.
        check(RecordRule.clickCountTimeout(true, 1000) == 0, "while recording, every event arrives on its own");
        check(RecordRule.clickCountTimeout(false, 1000) == 1000, "afterwards the configured timeout again");

        // 26.12.2026: a stroke far in the future is refused before anything is touched
        check(RecordRule.inReplay(0, 1) && RecordRule.inReplay(14_000, 1_000) && RecordRule.inReplay(RecordRule.REPLAY_MS - 60, 60), "what a recording holds goes on");
        check(!RecordRule.inReplay(RecordRule.REPLAY_MS - 59, 60) && !RecordRule.inReplay(RecordRule.REPLAY_MS, 1) && !RecordRule.inReplay(0, RecordRule.REPLAY_MS + 1), "past its end: refused");
        check(!RecordRule.inReplay(Long.MAX_VALUE, 1) && !RecordRule.inReplay(1, Long.MAX_VALUE) && !RecordRule.inReplay(Long.MAX_VALUE, Long.MAX_VALUE), "also where the sum would overflow");
        String service;
        try { service = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/phoneuse/UseService.java")), java.nio.charset.StandardCharsets.UTF_8); }
        catch (java.io.IOException error) { throw new AssertionError(error); }
        String replay = service.substring(service.indexOf("private void replay("));
        check(replay.contains("if (!RecordRule.inReplay(begins, lasts)) throw new UseError(\"bad_request\"") && replay.indexOf("RecordRule.inReplay(begins, lasts)") < replay.indexOf("passThrough("), "asked for every stroke, before the first touch");

        check(StepDeadline.limitMs("record", false, 90_000, 0) > 2 * 90_000 && StepDeadline.limitMs("record", false, 90_000, 0) < 200_000, "a recording waits for the person (90 s to tap Start, a fresh 90 s for Save), under the PC's 200 s (RECORD_WAIT_MS)");
        check(StepDeadline.limitMs("gesture", false, 60_000, 15_000) == 20_000, "a replay its length and 5 s");
        check(StepDeadline.limitMs("gesture", false, 60_000, 500) == StepDeadline.STEP_MS, "a short replay the ordinary limit");
        System.out.println("RecordRuleTest: " + assertions + " assertions passed");
    }
}
