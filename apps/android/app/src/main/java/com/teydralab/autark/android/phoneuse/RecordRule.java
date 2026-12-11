// Owns: the pure rules of recording the person's own input (owner 06.12.2026, input secrets – desktop
// secrets/input-sequence.ts): which element is under a touch (the smallest clickable row of ScreenTree.flatten that holds
// the point), its label (its own text or description, else the first labelled row inside it – the same rule as desktop
// phone/input-tools.ts screenNodes, so a replay compares like with like), which points of a finger's way are kept (moved at
// least MIN_MOVE px, the first and the last always, at most MAX_POINTS), the clickable boxes as the layout's fingerprint,
// and whether the screen changed between the start and the end of a recording. Pure Java over the flattened rows, host-tested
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
    /** A point of a finger's way is kept when it moved this far from the last kept one. */
    static final float MIN_MOVE = 4f;
    /** At most this many points per stroke (desktop MAX_POINTS). */
    static final int MAX_POINTS = 400;
    /** At most this many strokes and elements per recording (desktop MAX_STROKES, MAX_ELEMENTS). */
    static final int MAX_STROKES = 64, MAX_ELEMENTS = 64, MAX_CLICKABLES = 200;

    private RecordRule() {}

    /** One finger's way while it is down: x, y and ms since it came down. */
    static final class Track {
        final long downAt;
        private final List<float[]> points = new ArrayList<>();
        private float[] pending;

        Track(long downAt) { this.downAt = downAt; }

        void add(float x, float y, long at) {
            float[] point = { x, y, Math.max(0, at - downAt) };
            if (points.isEmpty()) { points.add(point); return; }
            float[] last = points.get(points.size() - 1);
            if (Math.hypot(x - last[0], y - last[1]) >= MIN_MOVE && points.size() < MAX_POINTS - 1) { points.add(point); pending = null; }
            else pending = point;
        }

        /** The kept points, the finger's last position at the end. */
        List<float[]> end() {
            List<float[]> out = new ArrayList<>(points);
            if (pending != null) out.add(pending);
            return out;
        }
    }

    /**
     * Whether a finger's way is a drawing or a swipe, not a tap on a key: it went further from where it came down than an
     * eighth of the screen's shorter side. A pattern's dots and a swipe up lie much further apart; a tap stays far inside.
     */
    static boolean drawn(List<float[]> points, int[] screen) {
        float reach = Math.min(screen[0], screen[1]) / 8f;
        float[] from = points.get(0);
        for (float[] point : points) if (Math.hypot(point[0] - from[0], point[1] - from[1]) > reach) return true;
        return false;
    }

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
     * Review 06.12.2026: a recording whose app got touches the recorder missed must never be stored – its first replay would
     * enter a shorter PIN, one wrong try toward a lockout. Why this one is incomplete, or null when it is whole: a finger the
     * layer lost (Android cancelled it while the layer switched), a recorded stroke that did not reach the app (Android
     * cancelled the passed-on gesture: a finger on the glass meanwhile), more strokes than a recording holds, or more clicks
     * in the app than strokes passed on (a touch slipped through while the layer let a stroke through).
     */
    /**
     * Felix's review 08.12.2026: the bar promises "die KI sieht nichts davon", so while a recording runs no screen read
     * reaches the AI – not from this link (its steps wait behind the recording anyway) and not from another PC's link.
     * The refusal for `what`, or null when no recording runs.
     */
    static String whileRecording(boolean recording, String what) {
        return recording ? "The person is entering a private code on the phone right now, so " + what
                + " must wait until it ends (about a minute at most)." : null;
    }

    static String incomplete(int passed, int lostFingers, int cancelledPasses, int tooMany, int clicks) {
        if (lostFingers > 0 || cancelledPasses > 0) return "A touch was lost while recording (two fingers at once, or a finger down while the red frame was faded).";
        if (tooMany > 0) return "More touches than one recording holds (" + MAX_STROKES + ").";
        if (clicks > passed) return "The app got a touch the recording missed (made while the red frame was faded).";
        return null;
    }

    /**
     * The service's notificationTimeout while a recording counts the apps' clicks (counting) and after it. Android holds an
     * event type back for notificationTimeout and keeps only the newest one meanwhile ("at most one pending event",
     * AbstractAccessibilityServiceConnection.notifyAccessibilityEvent); accessibility_service.xml sets 100 ms (1000 ms until Messages, 3.1.216), so the clicks
     * of a quick PIN would arrive as one, a second after the count ended – and a touch that slipped through would never show
     * (re-review 06.12.2026). 0 while counting: every click arrives at once; the configured value again afterwards.
     */
    static long clickCountTimeout(boolean counting, long configured) {
        return counting ? 0 : Math.max(0, configured);
    }

    /** A touch the recording takes: from a real input device – never adb's `input tap` or another app's injected touch. */
    static boolean realFinger(boolean deviceKnown, boolean deviceVirtual) {
        return deviceKnown && !deviceVirtual;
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
