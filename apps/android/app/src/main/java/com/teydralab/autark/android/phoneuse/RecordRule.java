// Owns: the pure rules of recording the person's own input (owner 06.12.2026, input secrets – desktop
// secrets/input-sequence.ts): which element a tap was on and its label (its own text or description, else the first
// labelled row inside it – the same rule as desktop phone/input-tools.ts screenNodes, so a replay compares like with like),
// the pattern view's element (its own label only: its cells change while drawing), the clickable boxes as the layout's
// fingerprint, whether the screen changed between the start and the end of a recording, and what makes a take one a
// replay cannot repeat (owner 21.12.2026, task 2.1.74: the screen reacts to every touch while recording, so the recording
// reads what the app reports – a tap, a pattern's dots – and what it cannot replay, a scroll, a long press or typing no tap
// explains, spoils the take instead of being left out). Pure Java over the flattened rows, host-tested
// (test/phoneuse/RecordRuleTest.java).
// Never: reads Android itself, or logs a point or a label.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

public final class RecordRule {
    /** At most this many strokes and elements per recording (desktop MAX_STROKES, MAX_ELEMENTS). */
    static final int MAX_STROKES = 64, MAX_ELEMENTS = 64, MAX_CLICKABLES = 200;
    /** A text change is a tap's when one came this close before or after it (ns). */
    static final long TYPED_WINDOW_NANOS = 1_000_000_000L;
    /** A replay ends within this; the desktop asks for less (input-sequence.ts REPLAY_MAX_MS). */
    static final long REPLAY_MS = 25_000;

    /** Why a take cannot be replayed, said on the bar and in the refusal at Save. */
    static final String SCROLLED = "The screen scrolled, and a replay only taps and draws.";
    static final String LONG_PRESS = "A long press was made, and a replay only taps and draws.";
    static final String TYPED = "Text was typed that no tap on the screen explains (a keyboard, a paste), and a replay only taps and draws.";
    static final String TOO_MANY = "More touches than one recording holds (" + MAX_STROKES + ").";
    static final String NO_DOTS = "This screen gave no readable dots.";
    static final String ACROSS_PAUSE = "A pattern was drawn across Pause and Resume.";
    static final String OTHER_APP = "A tap landed in another app than the one in front at Start, and a replay stays in one app.";
    static final String LOST_TAP = "A tapped button was gone before the recording could read it.";
    static final String UNREAD = "The recording could not be read to its end.";
    static final String IN_PAUSE = "A try was made on the lock screen during Pause, so the recording no longer holds the last try. Make the try again after Resume, or tap ✕ and record it again.";
    /** Why a pattern that began on the lock screen is not kept (review of PR 894, S1, S6; unlockRefusal). */
    static final String STILL_LOCKED = "The phone is still locked: the recorded try did not unlock it.";
    static final String UNLOCKED_OTHERWISE = "The phone unlocked, but not right after the recorded pattern (a fingerprint or the face, perhaps), so that pattern may have been a wrong try. Record it again and unlock with the pattern alone.";
    /** A pattern that unlocks the phone has the lock screen gone within this long of its end (ms). */
    static final long UNLOCK_MS = 2_000;
    /** The pad's replay did not reach the lock screen whole (review of PR 910, F1): what the take held goes. */
    static final String REPLAY_CUT = "The replay of your pattern was interrupted, so the recording holds no try that unlocked the phone. Draw the pattern again over the dots, or tap ✕.";
    /** The pad is off for the rest of the recording (review of PR 910, F4). */
    static final String PAD_OFF = "Your pattern could not be read from your finger, so the pad over the dots is off now. Unlock as usual, or tap ✕.";
    /** After this many pad tries that did not unlock the phone, the pad stays off (each one may cost a failed unlock attempt). */
    static final int PAD_TRIES = 2;

    /** What the pad's replayed try does to the take (review of PR 910, F1). */
    enum PadTry { NOTHING, KEEP, DROP }

    /**
     * A try of fewer than MIN_DOTS dots the keyguard refuses without counting it: nothing. A replay that ended whole
     * (onCompleted) is kept, to be proven by the unlock (unlockedBy). One that was cancelled – a real finger came down, and
     * then that finger drew on the view, not the pad – or never sent was not what the keyguard checked: on the lock screen
     * the take loses what it held, so neither this try nor an older one can look verified by an unlock that follows.
     */
    static PadTry padTry(boolean whole, int dots, boolean locked) {
        if (dots < PatternDots.MIN_DOTS) return PadTry.NOTHING;
        if (whole) return PadTry.KEEP;
        return locked ? PadTry.DROP : PadTry.NOTHING;
    }

    /**
     * Whether the pad is spent (F4): PAD_TRIES tries went to the lock screen (`tries`, the last ending at `lastNs`) and the
     * phone is still locked UNLOCK_MS after the last – each such try may have cost a failed unlock attempt, so the pad
     * stays off and he unlocks as usual. All on System.nanoTime's clock.
     */
    static boolean padSpent(int tries, long lastNs, long nowNs) {
        return tries >= PAD_TRIES && nowNs - lastNs > UNLOCK_MS * 1_000_000L;
    }

    private RecordRule() {}

    /**
     * Why a take that began on the lock screen cannot be kept, or null (review of PR 894, S1, S6): its pattern must be the try
     * that unlocked the phone. Still locked now: that try failed, and a replay would enter a wrong pattern again and again.
     * Unlocked, but not within UNLOCK_MS of that try's end (`unlockedInTime` false): a fingerprint or the face did it after
     * what may have been a wrong try. Only for a take with a pattern: a SIM PIN leaves the phone locked and is still kept.
     */
    static String unlockRefusal(boolean lockedAtStart, boolean pattern, boolean unlockedInTime, boolean lockedNow) {
        if (!lockedAtStart || !pattern) return null;
        if (lockedNow) return STILL_LOCKED;
        return unlockedInTime ? null : UNLOCKED_OTHERWISE;
    }

    /**
     * Whether the lock screen opened in time for the try that ended at `triedEnd` (review 2 of PR 894, F2): `unlockedAt` is
     * when the keyguard was first seen open, both on one clock (ns), -1 for none. Not before the try's end – then something
     * else opened it – and at most UNLOCK_MS after it; how late anyone looks afterwards does not matter.
     */
    static boolean unlockedBy(long triedEnd, long unlockedAt) {
        return triedEnd >= 0 && unlockedAt >= triedEnd && unlockedAt - triedEnd <= UNLOCK_MS * 1_000_000L;
    }

    /** Whether a touch at `time` came after the lock screen opened at `unlockedAt` (-1: not yet): never part of the unlock (F4). */
    static boolean afterUnlock(long time, long unlockedAt) {
        return unlockedAt >= 0 && time > unlockedAt;
    }

    /**
     * Whether text changed that no tap explains: each change needs a tap of its own within TYPED_WINDOW_NANOS before or after
     * it (a keypad's key sends both; a keyboard is another app, so its keys are not the recorded app's taps). Only changes at
     * least that old by `now` are judged – a tap may still come. Earliest change first, earliest fitting tap: the most changes
     * a set of taps can explain.
     */
    static boolean typedWithoutClick(List<Long> clicks, List<Long> texts, long now) {
        List<Long> taps = new ArrayList<>(clicks), changes = new ArrayList<>(texts);
        Collections.sort(taps);
        Collections.sort(changes);
        boolean[] used = new boolean[taps.size()];
        for (long change : changes) {
            if (change > now - TYPED_WINDOW_NANOS) break;
            boolean found = false;
            for (int i = 0; i < taps.size() && !found; i++) {
                if (used[i] || Math.abs(taps.get(i) - change) > TYPED_WINDOW_NANOS) continue;
                used[i] = true;
                found = true;
            }
            if (!found) return true;
        }
        return false;
    }

    /** A stroke that begins at `t` and lasts `d` ends within a replay (ms from its start). */
    static boolean inReplay(long t, long d) { return t <= REPLAY_MS && d <= REPLAY_MS && t + d <= REPLAY_MS; }

    /** What keypads write on the key that sends a typed code. */
    private static final List<String> CONFIRM = Arrays.asList("ok", "enter", "eingabe", "eingabetaste", "bestätigen", "confirm", "✓", "✔");

    /** Whether a row is the keypad's confirm key: Android's lock screen names it key_enter, other keypads write OK, Enter or ✓. */
    static boolean confirmKey(List<Map<String, Object>> rows, int index) {
        Object id = rows.get(index).get("id");
        if (id instanceof String && ((String) id).endsWith(":id/key_enter")) return true;
        String label = label(rows, index);
        return label != null && CONFIRM.contains(label.toLowerCase(Locale.ROOT));
    }

    /** The index of the smallest clickable row holding (x, y), or -1. */
    static int hit(List<Map<String, Object>> rows, float x, float y) {
        int best = -1;
        long bestArea = Long.MAX_VALUE;
        for (int i = 0; i < rows.size(); i++) {
            Map<String, Object> row = rows.get(i);
            if (!Boolean.TRUE.equals(row.get("clickable"))) continue;
            int[] b = bounds(row);
            if (b == null || x < b[0] || x >= b[2] || y < b[1] || y >= b[3]) continue;
            long area = (long) (b[2] - b[0]) * (b[3] - b[1]);
            if (area < bestArea) { bestArea = area; best = i; }
        }
        return best;
    }

    /** A row's label: its own text or description, else the first labelled row inside it; null when none. */
    static String label(List<Map<String, Object>> rows, int index) {
        String own = own(rows.get(index));
        if (own != null) return own;
        for (int next = index + 1; next < rows.size(); next++) {
            if (!inside(rows, next, index)) continue;
            String found = own(rows.get(next));
            if (found != null) return found;
        }
        return null;
    }

    /** The element a recording keeps for a row: class, id, bounds and label. */
    static Map<String, Object> element(List<Map<String, Object>> rows, int index) {
        Map<String, Object> row = rows.get(index);
        Map<String, Object> out = new LinkedHashMap<>();
        if (row.get("cls") != null) out.put("cls", row.get("cls"));
        if (row.get("id") != null) out.put("id", row.get("id"));
        out.put("b", row.get("bounds"));
        String label = label(rows, index);
        if (label != null) out.put("label", label);
        return out;
    }

    /** The pattern view's element: class, id, bounds and only its own label – its cells' words change while drawing. */
    static Map<String, Object> host(Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (row.get("cls") != null) out.put("cls", row.get("cls"));
        if (row.get("id") != null) out.put("id", row.get("id"));
        out.put("b", row.get("bounds"));
        String label = own(row);
        if (label != null) out.put("label", label);
        return out;
    }

    /** The clickable boxes of the rows (the layout's fingerprint, no labels). */
    static List<List<Object>> clickables(List<Map<String, Object>> rows) {
        List<List<Object>> out = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            if (out.size() >= MAX_CLICKABLES) break;
            if (!Boolean.TRUE.equals(row.get("clickable")) || bounds(row) == null) continue;
            @SuppressWarnings("unchecked") List<Object> b = (List<Object>) row.get("bounds");
            out.add(b);
        }
        return out;
    }

    /** Whether the screen at the end differs from the start: another app, the lock, or another set of clickable boxes. */
    static boolean changed(String appBefore, boolean lockedBefore, List<List<Object>> before, String appAfter, boolean lockedAfter, List<List<Object>> after) {
        if (!Objects.equals(appBefore, appAfter) || lockedBefore != lockedAfter) return true;
        return !signature(before).equals(signature(after));
    }

    /**
     * Felix's review 08.12.2026: the bar promises "die KI sieht nichts davon", so while a recording runs no screen read
     * reaches the AI – not from this link (its steps wait behind the recording anyway) and not from another PC's link.
     * The refusal for `what`, or null when no recording runs. It says that nothing was touched (review of PR 894, M1): the
     * PC reads that and keeps a stored input ready instead of asking the person's OK for a replay that never began.
     */
    static String whileRecording(boolean recording, String what) {
        return recording ? "The person is entering a private code on the phone right now, so " + what
                + " must wait until it ends (three minutes at most). Nothing was touched." : null;
    }

    /**
     * The steps that touch or change the phone – a notification's action can open an app over the one being recorded: refused
     * while a recording is open, so only the person's touches reach the app (21.12.2026).
     */
    static final List<String> TOUCHING = Collections.unmodifiableList(Arrays.asList("tap", "bubble_tap", "moon", "swipe", "type", "key", "gesture", "let_through", "open", "notification_action"));

    /**
     * The service's notificationTimeout while a recording reads the apps' events (counting) and after it. Android holds an
     * event type back for notificationTimeout and keeps only the newest one meanwhile ("at most one pending event",
     * AbstractAccessibilityServiceConnection.notifyAccessibilityEvent); accessibility_service.xml sets 100 ms (1000 ms until Messages, 3.1.216), so the clicks
     * of a quick PIN would arrive as one, and a pattern's dots as its last (re-review 06.12.2026, 21.12.2026). 0 while
     * recording: every event arrives at once; the configured value again afterwards.
     */
    static long clickCountTimeout(boolean counting, long configured) {
        return counting ? 0 : Math.max(0, configured);
    }

    private static List<String> signature(List<List<Object>> boxes) {
        List<String> out = new ArrayList<>();
        for (List<Object> box : boxes) out.add(String.valueOf(box));
        Collections.sort(out);
        return out;
    }

    private static String own(Map<String, Object> row) {
        Object text = row.get("text");
        if (text instanceof String && !((String) text).trim().isEmpty()) return ((String) text).trim();
        Object desc = row.get("desc");
        if (desc instanceof String && !((String) desc).trim().isEmpty()) return ((String) desc).trim();
        return null;
    }

    private static boolean inside(List<Map<String, Object>> rows, int node, int ancestor) {
        int at = parent(rows.get(node));
        for (int hops = 0; at >= 0 && hops < 200; hops++) {
            if (at == ancestor) return true;
            at = at < rows.size() ? parent(rows.get(at)) : -1;
        }
        return false;
    }

    private static int parent(Map<String, Object> row) {
        Object value = row.get("parent");
        return value instanceof Number ? ((Number) value).intValue() : -1;
    }

    static int[] bounds(Map<String, Object> row) {
        Object value = row.get("bounds");
        if (!(value instanceof List) || ((List<?>) value).size() != 4) return null;
        int[] b = new int[4];
        for (int i = 0; i < 4; i++) {
            Object n = ((List<?>) value).get(i);
            if (!(n instanceof Number)) return null;
            b[i] = ((Number) n).intValue();
        }
        return b[2] > b[0] && b[3] > b[1] ? b : null;
    }
}
