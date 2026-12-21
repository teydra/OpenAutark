// Owns: host checks of PatternDots – the dots of a drawn lock pattern from the pattern view's events and reads as AOSP's
// LockPatternView sends them (owner 21.12.2026, task 2.1.74: top left, then down to the centre, replays those very dots),
// every reason for none, the cells' grid, the announcements' cross-check and their own runs, and when an attempt is due.
// Never: a device test – how a Samsung keyguard sends its events is for the phone to show.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public final class PatternDotsTest {
    private static final long M = PatternDots.MS;
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static int[] ints(List<Integer> values) {
        int[] out = new int[values.size()];
        for (int i = 0; i < out.length; i++) out[i] = values.get(i);
        return out;
    }
    private static List<Integer> list(int... values) {
        List<Integer> out = new ArrayList<>();
        for (int value : values) out.add(value);
        return out;
    }
    private static void event(PatternDots d, long eMs, long aMs) { d.event(eMs * M, aMs * M); }
    private static void drawing(PatternDots d, long startMs, long endMs, int... used) {
        d.read(new PatternDots.Read(startMs * M, endMs * M, PatternDots.CELLS, used, null));
    }
    private static void idle(PatternDots d, long startMs, long endMs) {
        d.read(new PatternDots.Read(startMs * M, endMs * M, 0, new int[0], null));
    }

    /**
     * The dots drawn one by one, `step` ms apart from t0, as AOSP sends them: one event per dot (the first also starts the
     * drawing, one more event), a read after each that has it, then the finger's up (one event) and the idle read. Returns
     * the idle read's end (ms).
     */
    private static long draw(PatternDots d, long t0, long step, int... dots) {
        List<Integer> used = new ArrayList<>();
        long t = t0;
        for (int i = 0; i < dots.length; i++) {
            t = t0 + i * step;
            event(d, t, t + 1);
            if (i == 0) event(d, t, t + 1);
            used.add(dots[i]);
            drawing(d, t + 2, t + 8, ints(used));
        }
        long up = t + step;
        event(d, up, up + 1);
        idle(d, up + 2, up + 8);
        return up + 8;
    }

    private static PatternDots.Result only(List<PatternDots.Result> out, String what) {
        check(out.size() == 1, what + ": one result, not " + out.size());
        return out.get(0);
    }
    private static void none(PatternDots.Result result, String why, String what) {
        check(!result.read() && result.dots == null, what + ": no dots");
        check("none".equals(result.from), what + ": from none, not " + result.from);
        check(why.equals(result.why), what + ": " + why + ", not " + result.why);
    }
    private static void dots(PatternDots.Result result, String from, String what, int... expected) {
        check(result.read(), what + ": read, not none (" + result.why + ")");
        check(from.equals(result.from), what + ": from " + from + ", not " + result.from);
        check(Arrays.equals(result.dots, expected), what + ": " + Arrays.toString(expected) + ", not " + Arrays.toString(result.dots));
    }

    public static void main(String[] args) {
        rules();
        grid();
        digits();
        attempts();
        nones();
        announced();
        timing();
        System.out.println("PatternDotsTest: " + assertions + " assertions passed");
    }

    private static void rules() {
        // The view's own fill-in (AOSP detectAndAddHit): a straight jump over a free cell adds it, a knight's move adds none.
        check(PatternDots.fillIn(1, 3) == 2, "1→3 passes 2");
        check(PatternDots.fillIn(1, 9) == 5, "1→9 passes 5");
        check(PatternDots.fillIn(1, 7) == 4, "1→7 passes 4");
        check(PatternDots.fillIn(3, 7) == 5, "3→7 passes 5");
        check(PatternDots.fillIn(2, 8) == 5 && PatternDots.fillIn(4, 6) == 5, "the middle lines pass 5");
        check(PatternDots.fillIn(1, 5) == 0 && PatternDots.fillIn(1, 2) == 0, "neighbours pass nothing");
        check(PatternDots.fillIn(1, 6) == 0 && PatternDots.fillIn(1, 8) == 0 && PatternDots.fillIn(9, 4) == 0, "a knight's move passes nothing");
        check(PatternDots.drawable(list(1, 5, 9, 6)), "top left, centre, … is drawable");
        check(!PatternDots.drawable(list(1, 3, 6, 9)), "1→3 with 2 free cannot be drawn");
        check(PatternDots.drawable(list(2, 1, 3, 6)), "1→3 with 2 used can");
        check(!PatternDots.drawable(list(1, 5, 1, 6)) && !PatternDots.drawable(list(0, 1, 2, 3)), "no dot twice, none outside 1-9");
        check(PatternDots.orders(list(1), list(2, 3)).equals(Arrays.asList(list(1, 2, 3))), "{2,3} after 1: only 1,2,3");
        check(PatternDots.orders(list(1), list(2, 4)).size() == 2, "{2,4} after 1: two orders");
        check(PatternDots.orders(list(), list(1, 3)).size() == 0, "{1,3} alone cannot be drawn");
    }

    private static void grid() {
        // A 900×900 view at (100,200); its nine cells come in the reverse of their places, 1 and 5 used.
        int[] host = { 100, 200, 1000, 1100 };
        int[][] cells = new int[9][];
        boolean[] clickable = new boolean[9];
        for (int i = 0; i < 9; i++) {
            int cell = 9 - i, col = (cell - 1) % 3, row = (cell - 1) / 3;
            int cx = 100 + 150 + 300 * col, cy = 200 + 150 + 300 * row;
            cells[i] = new int[] { cx - 60, cy - 60, cx + 60, cy + 60 };
            clickable[i] = cell != 1 && cell != 5;
        }
        PatternDots.Read read = PatternDots.read(1, 2, host, cells, clickable);
        check(read.children == 9 && read.drawing(), "nine cells: drawing");
        int[] used = read.used.clone();
        Arrays.sort(used);
        check(Arrays.equals(used, new int[] { 1, 5 }), "the used cells by their place: " + Arrays.toString(used));
        check(read.grid != null && Math.abs(read.grid[0] - 0.1667f) < 1e-6 && Math.abs(read.grid[1] - 0.1667f) < 1e-6, "cell 1 at a sixth, 4 decimals");
        check(Math.abs(read.grid[8] - 0.5f) < 1e-6 && Math.abs(read.grid[9] - 0.5f) < 1e-6, "cell 5 in the middle");
        check(Math.abs(read.grid[16] - 0.8333f) < 1e-6 && Math.abs(read.grid[17] - 0.8333f) < 1e-6, "cell 9 at five sixths");
        // Two cells on one place: the child order counts (the view's own, row by row), and no grid.
        int[][] twice = cells.clone();
        twice[1] = cells[0];
        PatternDots.Read fallback = PatternDots.read(1, 2, host, twice, clickable);
        check(fallback.grid == null, "two cells in one place: no grid");
        int[] byOrder = fallback.used.clone();
        Arrays.sort(byOrder);
        check(Arrays.equals(byOrder, new int[] { 5, 9 }), "then the child order: children 5 and 9 are used");
        PatternDots.Read eight = PatternDots.read(1, 2, host, Arrays.copyOf(cells, 8), clickable);
        check(eight.children == 8 && eight.grid == null, "eight cells: no grid");
        check(PatternDots.read(1, 2, null, null, null).children == -1, "no view: gone");
        PatternDots.Read rest = PatternDots.read(1, 2, host, new int[0][], new boolean[0]);
        check(rest.children == 0 && !rest.drawing(), "no cells: the view is not drawing");
    }

    private static void digits() {
        check(PatternDots.digit("Cell 5 added") == 5, "Cell 5 added");
        check(PatternDots.digit("Punkt 7 hinzugefügt") == 7, "a German announcement");
        check(PatternDots.digit("\u0662 \u0623\u0636\u064a\u0641") == 2, "Arabic-Indic digits");
        check(PatternDots.digit("12 dots") == 1, "the first digit");
        check(PatternDots.digit("0") == 0 && PatternDots.digit("Cell added") == 0 && PatternDots.digit(null) == 0, "no dot named");
    }

    private static void attempts() {
        // The owner's case: top left, then down to the centre, … – the first move is 1→5, never 1→2.
        PatternDots d = new PatternDots();
        long end = draw(d, 1000, 200, 1, 5, 9, 6);
        PatternDots.Result result = only(d.due((end + PatternDots.SETTLE_MS) * M, false, false), "top left → centre");
        dots(result, "cells", "top left → centre", 1, 5, 9, 6);
        check("ok".equals(result.why), "top left → centre: ok");
        check(result.first == 1000 * M && result.last == 1800 * M, "the attempt's first and last event");
        check(d.empty() && !d.drawing(), "nothing left");

        d = new PatternDots();
        end = draw(d, 1000, 200, 1, 5, 7, 6, 2);
        dots(only(d.due((end + 300) * M, false, false), "with a knight's move"), "cells", "with a knight's move", 1, 5, 7, 6, 2);

        // 1 → 3 in one move: the view adds 2 then 3 in one go, one read sees both; only 1,2,3 can be drawn.
        d = new PatternDots();
        event(d, 1000, 1001);
        event(d, 1000, 1001);
        drawing(d, 1002, 1008, 1);
        event(d, 1200, 1201);
        event(d, 1200, 1201);
        drawing(d, 1202, 1208, 1, 2, 3);
        event(d, 1400, 1401);
        drawing(d, 1402, 1408, 1, 2, 3, 6);
        event(d, 1600, 1601);
        idle(d, 1602, 1608);
        dots(only(d.due(2000 * M, false, false), "a jump over 2"), "cells", "a jump over 2", 1, 2, 3, 6);

        // A read with an event in flight is not used: this one shows 4 (never drawn); the next clean read orders 5 and 9.
        d = new PatternDots();
        event(d, 1000, 1001);
        event(d, 1000, 1001);
        drawing(d, 1002, 1008, 1);
        event(d, 1200, 1205);
        drawing(d, 1203, 1210, 1, 4);
        event(d, 1400, 1401);
        drawing(d, 1402, 1408, 1, 5, 9);
        event(d, 1600, 1601);
        drawing(d, 1602, 1608, 1, 5, 9, 6);
        event(d, 1800, 1801);
        idle(d, 1802, 1808);
        dots(only(d.due(2200 * M, false, false), "an unclean read"), "cells", "an unclean read is skipped", 1, 5, 9, 6);

        // The finger's up comes in during the last drawing read: it moves no dot (the next read shows the view idle).
        d = new PatternDots();
        event(d, 1000, 1001);
        event(d, 1000, 1001);
        drawing(d, 1002, 1008, 1);
        event(d, 1200, 1201);
        drawing(d, 1202, 1208, 1, 5);
        event(d, 1400, 1401);
        drawing(d, 1402, 1408, 1, 5, 9);
        event(d, 1600, 1601);
        event(d, 1605, 1606);
        drawing(d, 1602, 1610, 1, 5, 9, 6);
        idle(d, 1611, 1615);
        dots(only(d.due(2000 * M, false, false), "the up in flight"), "cells", "the up in flight", 1, 5, 9, 6);

        // Reads of the idle view before the first dot, and the event of a touch beside the dots, belong to no attempt.
        d = new PatternDots();
        event(d, 500, 501);
        idle(d, 502, 508);
        end = draw(d, 1000, 200, 1, 5, 9, 6);
        result = only(d.due((end + 300) * M, false, false), "after an idle read");
        dots(result, "cells", "after an idle read", 1, 5, 9, 6);
        check(result.first == 1000 * M, "the attempt begins at its own first dot");

        // A wrong try, then the right one: two results, in order.
        d = new PatternDots();
        long first = draw(d, 1000, 200, 1, 2, 3);
        draw(d, first + 500, 200, 1, 5, 9, 6);
        List<PatternDots.Result> two = d.due(10_000 * M, false, false);
        check(two.size() == 2, "two attempts");
        none(two.get(0), "short", "the wrong try");
        dots(two.get(1), "cells", "the right one", 1, 5, 9, 6);

        // The grid of the last drawing read goes with the dots.
        d = new PatternDots();
        float[] grid = new float[18];
        grid[0] = 0.25f;
        event(d, 1000, 1001);
        event(d, 1000, 1001);
        d.read(new PatternDots.Read(1002 * M, 1008 * M, 9, new int[] { 1 }, null));
        event(d, 1200, 1201);
        d.read(new PatternDots.Read(1202 * M, 1208 * M, 9, new int[] { 1, 5 }, grid));
        event(d, 1400, 1401);
        d.read(new PatternDots.Read(1402 * M, 1408 * M, 9, new int[] { 1, 5, 9 }, null));
        event(d, 1600, 1601);
        d.read(new PatternDots.Read(1602 * M, 1608 * M, 9, new int[] { 1, 5, 9, 6 }, grid));
        event(d, 1800, 1801);
        idle(d, 1802, 1808);
        result = only(d.due(3000 * M, false, false), "with a grid");
        check(result.grid == grid, "the grid goes with the dots");
    }

    private static void nones() {
        // Fewer than 4 dots.
        PatternDots d = new PatternDots();
        long end = draw(d, 1000, 200, 1, 5, 9);
        none(only(d.due((end + 300) * M, false, false), "three dots"), "short", "three dots");

        // {2,4} after 1 in one read: 1,2,4 and 1,4,2 are both drawable.
        d = new PatternDots();
        event(d, 1000, 1001);
        event(d, 1000, 1001);
        drawing(d, 1002, 1008, 1);
        event(d, 1200, 1201);
        event(d, 1210, 1211);
        drawing(d, 1212, 1218, 1, 2, 4);
        event(d, 1400, 1401);
        drawing(d, 1402, 1408, 1, 2, 4, 5);
        event(d, 1600, 1601);
        idle(d, 1602, 1608);
        none(only(d.due(2000 * M, false, false), "two orders"), "ambiguous", "two orders");

        // A set that lost a dot.
        d = new PatternDots();
        event(d, 1000, 1001);
        event(d, 1000, 1001);
        drawing(d, 1002, 1008, 1);
        event(d, 1200, 1201);
        drawing(d, 1202, 1208, 1, 5);
        event(d, 1400, 1401);
        drawing(d, 1402, 1408, 1, 9);
        event(d, 1600, 1601);
        idle(d, 1602, 1608);
        none(only(d.due(2000 * M, false, false), "a lost dot"), "order", "a lost dot");

        // The last dot and the up come in together: the read after them already shows the view idle.
        d = new PatternDots();
        event(d, 1000, 1001);
        event(d, 1000, 1001);
        drawing(d, 1002, 1008, 1);
        event(d, 1200, 1201);
        drawing(d, 1202, 1208, 1, 5);
        event(d, 1400, 1401);
        drawing(d, 1402, 1408, 1, 5, 9);
        event(d, 1600, 1601);
        event(d, 1605, 1606);
        idle(d, 1607, 1612);
        none(only(d.due(2000 * M, false, false), "a dot after the last read"), "after", "a dot after the last read");

        // An event missing (fewer than dots + 2): no read can be trusted to have seen every dot.
        d = new PatternDots();
        event(d, 1000, 1001);
        drawing(d, 1002, 1008, 1);
        event(d, 1200, 1201);
        drawing(d, 1202, 1208, 1, 5);
        event(d, 1400, 1401);
        drawing(d, 1402, 1408, 1, 5, 9);
        event(d, 1600, 1601);
        drawing(d, 1602, 1608, 1, 5, 9, 6);
        event(d, 1800, 1801);
        idle(d, 1802, 1808);
        none(only(d.due(2200 * M, false, false), "an event missing"), "events", "an event missing");

        // More than five new dots between two clean reads.
        d = new PatternDots();
        event(d, 1000, 1001);
        event(d, 1000, 1001);
        for (int i = 0; i < 6; i++) event(d, 1100 + i, 1101 + i);
        drawing(d, 1200, 1208, 1, 2, 3, 6, 5, 4, 7);
        event(d, 1400, 1401);
        idle(d, 1402, 1408);
        none(only(d.due(2000 * M, false, false), "a jump"), "jump", "six new dots at once");

        // No read without an event in flight.
        d = new PatternDots();
        event(d, 1000, 1003);
        event(d, 1000, 1003);
        drawing(d, 1002, 1008, 1);
        event(d, 1200, 1203);
        drawing(d, 1202, 1208, 1, 5);
        event(d, 1400, 1401);
        idle(d, 1402, 1408);
        none(only(d.due(2000 * M, false, false), "no clean read"), "noread", "no clean read");

        // The view went away instead of showing its end: the last dot cannot be told from the end of drawing.
        d = new PatternDots();
        event(d, 1000, 1001);
        event(d, 1000, 1001);
        drawing(d, 1002, 1008, 1);
        event(d, 1200, 1201);
        drawing(d, 1202, 1208, 1, 5);
        event(d, 1400, 1401);
        drawing(d, 1402, 1408, 1, 5, 9);
        event(d, 1600, 1601);
        drawing(d, 1602, 1608, 1, 5, 9, 6);
        event(d, 1800, 1801);
        d.read(new PatternDots.Read(1802 * M, 1808 * M, -1, new int[0], null));
        none(only(d.due(2200 * M, false, false), "gone"), "gone", "the view gone");

        // An event time that cannot be ours: 3 s on the way, or before it was sent.
        d = new PatternDots();
        event(d, 1000, 4000);
        event(d, 1000, 1001);
        drawing(d, 4002, 4008, 1);
        event(d, 4200, 4201);
        idle(d, 4202, 4208);
        none(only(d.due(5000 * M, false, false), "a late clock"), "clock", "3 s on the way");
        d = new PatternDots();
        event(d, 1000, 999);
        event(d, 1000, 1001);
        drawing(d, 1002, 1008, 1);
        event(d, 1200, 1201);
        idle(d, 1202, 1208);
        none(only(d.due(2000 * M, false, false), "an early clock"), "clock", "arrived before it was sent");

        // Save while the person still draws: unfinished, and nothing stays.
        d = new PatternDots();
        event(d, 1000, 1001);
        event(d, 1000, 1001);
        drawing(d, 1002, 1008, 1);
        event(d, 1200, 1201);
        drawing(d, 1202, 1208, 1, 5);
        check(d.drawing(), "still drawing");
        check(d.due(5000 * M, true, false).isEmpty(), "a tap elsewhere does not end a drawing attempt");
        none(only(d.due(5000 * M, true, true), "Save while drawing"), "unfinished", "Save while drawing");
        check(d.empty(), "nothing stays after Save");
    }

    private static void announced() {
        // The view's cells and its announcements agree.
        PatternDots d = new PatternDots();
        d.said(0, 1 * M, 3, 7);
        long end = draw(d, 1000, 200, 1, 5, 9, 6);
        for (int i = 0; i < 4; i++) d.said((1000 + 200 * i) * M, (1001 + 200 * i) * M, new int[] { 1, 5, 9, 6 }[i], 7);
        PatternDots.Result result = only(d.due((end + 300) * M, false, false), "agree");
        dots(result, "cells", "agree", 1, 5, 9, 6);
        check("ok".equals(result.why), "agree: ok (the 3 long before the attempt is no part of it)");
        check(d.empty(), "the announcements went with the attempt");

        // They disagree (review of PR 894, M4): neither is kept – a doubt is no pattern.
        d = new PatternDots();
        end = draw(d, 1000, 200, 1, 5, 9, 6);
        for (int i = 0; i < 4; i++) d.said((1000 + 200 * i) * M, (1001 + 200 * i) * M, new int[] { 1, 5, 9, 8 }[i], 7);
        none(only(d.due((end + 300) * M, false, false), "disagree"), "disagree", "cells and announcements disagree");
        check(d.empty(), "nothing of a disagreeing attempt stays");

        // Review of PR 894, S5: the cells give none and the announcements name fewer dots than the view's events show (one
        // was dropped): a pattern of five is never stored as four.
        d = new PatternDots();
        event(d, 1000, 1001);
        event(d, 1000, 1001);
        drawing(d, 1002, 1008, 1);
        event(d, 1200, 1201);
        drawing(d, 1202, 1208, 1, 5);
        event(d, 1400, 1401);
        drawing(d, 1402, 1408, 1, 5, 9);
        event(d, 1600, 1601);
        drawing(d, 1602, 1608, 1, 5, 9, 6);
        event(d, 1800, 1801);
        event(d, 1805, 1806);
        idle(d, 1807, 1812);
        for (int i = 0; i < 4; i++) d.said((1000 + 200 * i) * M, (1001 + 200 * i) * M, new int[] { 1, 5, 9, 6 }[i], 7);
        none(only(d.due(2200 * M, false, false), "an announcement short"), "after", "four announced of five drawn");
        // … and an attempt whose view went away before its end is not completed by announcements either.
        d = new PatternDots();
        event(d, 1000, 1001);
        event(d, 1000, 1001);
        drawing(d, 1002, 1008, 1);
        event(d, 1200, 1201);
        drawing(d, 1202, 1208, 1, 5);
        event(d, 1400, 1401);
        event(d, 1600, 1601);
        event(d, 1605, 1606);
        d.read(new PatternDots.Read(1607 * M, 1612 * M, -1, new int[0], null));
        for (int i = 0; i < 4; i++) d.said((1000 + 200 * i) * M, (1001 + 200 * i) * M, new int[] { 1, 5, 9, 6 }[i], 7);
        none(only(d.due(2000 * M, false, false), "gone, all announced"), "gone", "the view went before the end: nothing");

        // The cells give none (the last dot came with the up), the announcements name all four.
        d = new PatternDots();
        event(d, 1000, 1001);
        event(d, 1000, 1001);
        drawing(d, 1002, 1008, 1);
        event(d, 1200, 1201);
        drawing(d, 1202, 1208, 1, 5);
        event(d, 1400, 1401);
        drawing(d, 1402, 1408, 1, 5, 9);
        event(d, 1600, 1601);
        event(d, 1605, 1606);
        idle(d, 1607, 1612);
        for (int i = 0; i < 4; i++) d.said((1000 + 200 * i) * M, (1001 + 200 * i) * M, new int[] { 1, 5, 9, 6 }[i], 7);
        dots(only(d.due(2000 * M, false, false), "announcements only"), "announcements", "the cells none, the announcements all", 1, 5, 9, 6);

        // A screen that only announces: a run ends after 1.5 s of quiet, and with no event of the view nothing shows that it
        // named every dot (review of PR 894, S5) – a try, but none: the take keeps nothing.
        d = new PatternDots();
        for (int i = 0; i < 4; i++) d.said((1000 + 200 * i) * M, (1001 + 200 * i) * M, new int[] { 1, 5, 9, 6 }[i], 7);
        check(d.due((1601 + PatternDots.SAID_GAP_MS - 1) * M, false, false).isEmpty(), "a run waits for its quiet");
        none(only(d.due((1601 + PatternDots.SAID_GAP_MS) * M, false, false), "said only"), "said", "announcements without the view's events");
        check(d.empty(), "the run is used up");

        // Runs break at a gap, a dot said twice, an announcement without a dot or another source; short runs go.
        d = new PatternDots();
        say(d, 1000, 7, 1, 5);
        say(d, 4000, 7, 9, 6, 3, 2);
        none(only(d.due(10_000 * M, false, false), "after a gap"), "said", "the run after a gap");
        d = new PatternDots();
        say(d, 1000, 7, 1, 2, 3, 2, 5, 4, 7);
        none(only(d.due(10_000 * M, false, false), "a dot twice"), "said", "a new run at a dot said twice");
        d = new PatternDots();
        say(d, 1000, 7, 1, 2, 0, 3, 6, 9, 8);
        none(only(d.due(10_000 * M, false, false), "no dot"), "said", "a new run after an announcement without a dot");
        d = new PatternDots();
        say(d, 1000, 7, 1, 5, 9);
        say(d, 1700, 8, 6, 3, 2, 1);
        none(only(d.due(10_000 * M, false, false), "another source"), "said", "a new run from another source");
        d = new PatternDots();
        say(d, 1000, 7, 1, 3, 5, 7);
        none(only(d.due(10_000 * M, false, false), "undrawable"), "said", "1→3 past a free 2 cannot have been drawn");
        d = new PatternDots();
        say(d, 1000, 7, 3, 0);
        check(d.due(10_000 * M, false, false).isEmpty() && d.empty(), "a 3 alone (\"try again in 30 seconds\") is no pattern");

        // While the view's own events wait, its attempt takes the announcements first; at Save nothing waits any more.
        d = new PatternDots();
        say(d, 1000, 7, 1, 5, 9, 6);
        event(d, 900, 901);
        check(d.due(10_000 * M, false, false).isEmpty(), "a run waits for the view's events");
        none(only(d.due(10_000 * M, true, true), "at Save"), "said", "at Save the run is taken, as a none");

        // The log's word for a reason never narrows the count (review of PR 894, S4).
        check("count".equals(PatternDots.logged("short")) && "count".equals(PatternDots.logged("events")), "too few dots or events: only \"count\"");
        check("order".equals(PatternDots.logged("jump")), "too many new dots at once: only \"order\"");
        check("gone".equals(PatternDots.logged("gone")) && "ok".equals(PatternDots.logged("ok")), "other reasons as they are");
    }

    private static void say(PatternDots d, long fromMs, long source, int... digits) {
        for (int i = 0; i < digits.length; i++) d.said((fromMs + 100 * i) * M, (fromMs + 100 * i + 1) * M, digits[i], source);
    }

    private static void timing() {
        PatternDots d = new PatternDots();
        long end = draw(d, 1000, 200, 1, 5, 9, 6);
        check(d.due((end + PatternDots.SETTLE_MS) * M - 1, false, false).isEmpty(), "not before its end read is SETTLE_MS old");
        check(!d.empty(), "it waits");
        check(d.due((end + 1) * M, true, false).size() == 1, "a tap elsewhere takes it at once");
        check(d.empty(), "and nothing stays");
    }
}
