// Owns: a lock pattern's dots, read from what Android's accessibility says about the pattern view while the person draws
// (owner 21.12.2026, task 2.1.74: his pattern starts top left and goes down to the centre, and the replay's first move went
// sideways – a recorded pattern replays the very dots drawn, kept as dots 1-9 row by row, never as a finger's trace).
// The view (AOSP LockPatternView, android16-release) sends one SUBTREE content change for each dot it adds and one each when
// drawing starts and ends; only while drawing it shows nine virtual cells, row by row, a used one no longer clickable. Each
// read of those cells (Read) is the set of dots used so far; the order comes from the sets growing read by read, and a jump
// of several dots from the view's own fill-in rule (1→3 adds 2 when 2 is free) when that leaves exactly one order. Nothing
// that leaves a doubt is kept: a read with an event of the view still in flight is not used (clean), and two possible orders,
// a set that shrank, fewer than 4 dots, an attempt with fewer events than dots + 2, a dot after the last clean read, an end
// the view did not show (gone, unfinished) or event times that cannot be ours (clock) give no dots ("none"): then nothing is
// stored. Announcements that name a dot's number (some phones speak them) are the second signal, cross-checked: when both
// read and disagree, nothing is kept (review of PR 894, M4); when only they read, they count only if they name one dot per
// event of the view between its start and its end (S5), and a run of them with no event of the view at all is a none. Times
// are nanoseconds of the uptime clock (System.nanoTime, the clock of SystemClock.uptimeMillis and of an event's time, which
// has only milliseconds: ×1e6), so that an event that came in just before a read is told apart from one during it. Pure
// Java over plain numbers, host-tested (test/phoneuse/PatternDotsTest.java).
// Never: reads Android itself, or logs a dot, the dots' count or their order; a reason that bounds the count goes to the
// log only coarse (logged()).
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;

final class PatternDots {
    /** Android takes no pattern of fewer dots (LockPatternUtils.MIN_LOCK_PATTERN_SIZE). */
    static final int MIN_DOTS = 4;
    /** The cells a drawing view shows. */
    static final int CELLS = 9;
    /** At most this many new dots between two clean reads are ordered by the fill-in rule; more give none. */
    static final int MAX_NEW = 5;
    /** How long after an attempt's end its late events may still come in (ms). */
    static final long SETTLE_MS = 300;
    /** This much quiet between announced dots ends their run (ms). */
    static final long SAID_GAP_MS = 1500;
    /** An event never takes longer than this from the app to us; a longer or negative way means another clock (ms). */
    static final long MAX_DELIVERY_MS = 2000;
    /** A dot's announcement may come this much before the view's own event for it (ms). */
    static final long SAID_BEFORE_MS = 50;
    /** Nanoseconds in a millisecond. */
    static final long MS = 1_000_000L;

    /** One read of the pattern view: when it began and ended (uptime ns), its children (-1: the view is gone), the used cells. */
    static final class Read {
        final long start, end;
        final int children;
        final int[] used;
        /** The nine cell centres as shares of the view (x, y of cell 1, then 2 …, 4 decimals), or null. */
        final float[] grid;

        Read(long start, long end, int children, int[] used, float[] grid) {
            this.start = start;
            this.end = end;
            this.children = children;
            this.used = used;
            this.grid = grid;
        }

        boolean drawing() { return children > 0; }
    }

    /** What one attempt (or one run of announcements) came to. */
    static final class Result {
        /** 1..9 row by row in drawing order, the view's fill-ins included; null for none. */
        final int[] dots;
        final float[] grid;
        /** "cells", "announcements" or "none". */
        final String from;
        /** One word: ok, or why none (the log takes it through logged()). */
        final String why;
        /** The event times of the attempt's first and last event (uptime ns). */
        final long first, last;

        Result(int[] dots, float[] grid, String from, String why, long first, long last) {
            this.dots = dots;
            this.grid = grid;
            this.from = from;
            this.why = why;
            this.first = first;
            this.last = last;
        }

        boolean read() { return dots != null; }

        /** The same attempt as a none (review of PR 894, M4: two signals that disagree keep nothing). */
        Result none(String other) { return new Result(null, null, "none", other, first, last); }
    }

    /**
     * The word a log may carry for `why` (review of PR 894, S4): a reason that bounds how many dots were drawn – too few
     * dots, too few events for them, too many new at once – is only "count" or "order" there, so the log never narrows
     * the pattern's length.
     */
    static String logged(String why) {
        if ("short".equals(why) || "events".equals(why)) return "count";
        if ("jump".equals(why)) return "order";
        return why;
    }

    /**
     * A read from the view's bounds (left, top, right, bottom; null: the view is gone) and its children's bounds and clickable
     * flags, child by child (a null child is left out). A cell's number is its place in the 3×3 grid by its centre, row by
     * row, when the nine children are nine different places; else its child order (the view's own, row by row).
     */
    static Read read(long start, long end, int[] host, int[][] cells, boolean[] clickable) {
        if (host == null) return new Read(start, end, -1, new int[0], null);
        int n = cells == null ? 0 : cells.length;
        int[] index = new int[n];
        float[] grid = new float[2 * CELLS];
        boolean placed = n == CELLS && host[2] > host[0] && host[3] > host[1];
        boolean[] seen = new boolean[CELLS + 1];
        for (int i = 0; placed && i < n; i++) {
            float fx = ((cells[i][0] + cells[i][2]) / 2f - host[0]) / (host[2] - host[0]);
            float fy = ((cells[i][1] + cells[i][3]) / 2f - host[1]) / (host[3] - host[1]);
            int col = (int) Math.floor(3 * fx), row = (int) Math.floor(3 * fy);
            int cell = row * 3 + col + 1;
            if (col < 0 || col > 2 || row < 0 || row > 2 || seen[cell]) { placed = false; break; }
            seen[cell] = true;
            index[i] = cell;
            grid[2 * (cell - 1)] = Math.round(fx * 10_000f) / 10_000f;
            grid[2 * (cell - 1) + 1] = Math.round(fy * 10_000f) / 10_000f;
        }
        if (!placed) { grid = null; for (int i = 0; i < n; i++) index[i] = i + 1; }
        List<Integer> used = new ArrayList<>();
        for (int i = 0; i < n; i++) if (clickable != null && i < clickable.length && !clickable[i]) used.add(index[i]);
        return new Read(start, end, n, ints(used), grid);
    }

    /** The first digit 1..9 of an announcement (any script's digits), or 0 when it names none. */
    static int digit(CharSequence text) {
        if (text == null) return 0;
        for (int i = 0; i < text.length(); i++) {
            int value = Character.digit(text.charAt(i), 10);
            if (value >= 0) return value >= 1 && value <= 9 ? value : 0;
        }
        return 0;
    }

    /** The cell the view adds between `from` and `to` when it is free (AOSP detectAndAddHit's fill-in), or 0. */
    static int fillIn(int from, int to) {
        int r0 = (from - 1) / 3, c0 = (from - 1) % 3, dr = (to - 1) / 3 - r0, dc = (to - 1) % 3 - c0;
        int r = r0, c = c0;
        if (Math.abs(dr) == 2 && Math.abs(dc) != 1) r = r0 + Integer.signum(dr);
        if (Math.abs(dc) == 2 && Math.abs(dr) != 1) c = c0 + Integer.signum(dc);
        int cell = r * 3 + c + 1;
        return cell == from ? 0 : cell;
    }

    /** Whether the view can have drawn these dots in this order: distinct, 1..9, and a cell passed between two already used. */
    static boolean drawable(List<Integer> dots) {
        boolean[] used = new boolean[CELLS + 1];
        for (int i = 0; i < dots.size(); i++) {
            int dot = dots.get(i);
            if (dot < 1 || dot > CELLS || used[dot]) return false;
            if (i > 0) {
                int between = fillIn(dots.get(i - 1), dot);
                if (between != 0 && !used[between]) return false;
            }
            used[dot] = true;
        }
        return true;
    }

    /** The orders of `fresh` after `before` that the view can have drawn; at most two are looked for (one is all that counts). */
    static List<List<Integer>> orders(List<Integer> before, List<Integer> fresh) {
        List<List<Integer>> out = new ArrayList<>();
        permute(new ArrayList<>(before), new ArrayList<>(fresh), out);
        return out;
    }

    private static void permute(List<Integer> sofar, List<Integer> left, List<List<Integer>> out) {
        if (out.size() >= 2) return;
        if (left.isEmpty()) { if (drawable(sofar)) out.add(new ArrayList<>(sofar)); return; }
        for (int i = 0; i < left.size(); i++) {
            Integer next = left.remove(i);
            sofar.add(next);
            if (drawable(sofar)) permute(sofar, left, out);
            sofar.remove(sofar.size() - 1);
            left.add(i, next);
        }
    }

    // ------------------------------------------------------------------ the timeline of one recording

    /** The view's events {eventTime, arrival}, its reads and the announcements {eventTime, arrival, digit, source} not yet used. */
    private final List<long[]> events = new ArrayList<>();
    private final List<Read> reads = new ArrayList<>();
    private final List<long[]> said = new ArrayList<>();

    void event(long eventTime, long arrival) { events.add(new long[] { eventTime, arrival }); }

    void read(Read read) { reads.add(read); }

    void said(long eventTime, long arrival, int digit, long source) { said.add(new long[] { eventTime, arrival, digit, source }); }

    /** Nothing waits to be resolved. */
    boolean empty() { return events.isEmpty() && reads.isEmpty() && said.isEmpty(); }

    /** An attempt is being drawn right now (a drawing read with no end yet). */
    boolean drawing() {
        for (Read read : reads) if (read.drawing()) return true;
        return false;
    }

    /**
     * The attempts and announcement runs that are over, oldest first: an attempt once its end read is SETTLE_MS old, a run
     * after SAID_GAP_MS of quiet. `all` (a tap elsewhere, or Save) takes every ended attempt at once, and at Save
     * (`unfinished` too) also one still drawing (none: "unfinished") and every run.
     */
    List<Result> due(long now, boolean all, boolean unfinished) {
        List<Result> out = new ArrayList<>();
        while (true) {
            dropIdle();
            if (reads.isEmpty()) break;
            int end = -1;
            for (int i = 1; i < reads.size(); i++) if (!reads.get(i).drawing()) { end = i; break; }
            if (end < 0 && !unfinished) break;
            if (end >= 0 && !all && reads.get(end).end + SETTLE_MS * MS > now) break;
            out.add(attempt(end));
        }
        if (unfinished) events.clear();
        runs(now, all, unfinished, out);
        return out;
    }

    /** Reads of a view that is not drawing before any attempt, and the events they already show, belong to no attempt. */
    private void dropIdle() {
        while (!reads.isEmpty() && !reads.get(0).drawing()) {
            Read idle = reads.remove(0);
            events.removeIf(event -> event[1] < idle.start);
        }
    }

    private Result attempt(int end) {
        Read last = end >= 0 ? reads.get(end) : null;
        long until = last != null ? last.end : Long.MAX_VALUE;
        List<long[]> mine = new ArrayList<>();
        for (Iterator<long[]> it = events.iterator(); it.hasNext(); ) {
            long[] event = it.next();
            if (event[0] <= until) { mine.add(event); it.remove(); }
        }
        List<Read> drawn = new ArrayList<>(reads.subList(0, end >= 0 ? end : reads.size()));
        reads.subList(0, end >= 0 ? end + 1 : reads.size()).clear();
        long first = Long.MAX_VALUE, lastAt = Long.MIN_VALUE;
        for (long[] event : mine) { first = Math.min(first, event[0]); lastAt = Math.max(lastAt, event[0]); }
        if (mine.isEmpty()) { first = drawn.get(0).start; lastAt = drawn.get(drawn.size() - 1).end; }
        List<Integer> digits = new ArrayList<>();
        for (Iterator<long[]> it = said.iterator(); it.hasNext(); ) {
            long[] one = it.next();
            if (one[0] > until) continue;
            it.remove();
            if (one[2] > 0 && one[0] >= first - SAID_BEFORE_MS * MS && (last == null || one[0] <= lastAt)) digits.add((int) one[2]);
        }
        Result cells = cells(mine, drawn, last, first, lastAt);
        int[] spoken = digits.size() >= MIN_DOTS && drawable(digits) ? ints(digits) : null;
        if (cells.read()) return spoken != null && !Arrays.equals(spoken, cells.dots) ? cells.none("disagree") : cells;
        // Review of PR 894, S5: the announcements alone count only when they name every dot the view's events show (one
        // event per added dot, plus the start and the end of drawing) and the attempt was ours from its start to its end.
        boolean complete = digits.size() == mine.size() - 2 && !"clock".equals(cells.why) && !"unfinished".equals(cells.why) && !"gone".equals(cells.why);
        if (spoken != null && complete) return new Result(spoken, null, "announcements", "ok", first, lastAt);
        return cells;
    }

    /**
     * The cells' answer for one attempt: its events, its drawing reads and the read that ended it (null: none yet). X, the
     * attempt's last event, is the end of drawing when the end read shows the view still there and not drawing (only
     * setPatternInProgress(false) ends drawing, and it always sends one); it moves no dot, so a read may have it in flight.
     * Every other event the reads must have had (clean), and the last clean read every one of them.
     */
    private static Result cells(List<long[]> mine, List<Read> drawn, Read end, long first, long lastAt) {
        String why = null;
        long[] x = null;
        for (long[] event : mine) {
            if (event[1] < event[0] || event[1] - event[0] > MAX_DELIVERY_MS * MS) why = "clock";
            if (x == null || event[0] > x[0] || (event[0] == x[0] && event[1] > x[1])) x = event;
        }
        if (why == null && end == null) why = "unfinished";
        if (why == null && end.children < 0) why = "gone";
        List<Integer> order = new ArrayList<>();
        Read lastClean = null;
        float[] grid = null;
        for (Read read : drawn) {
            if (why != null) break;
            if (read.grid != null) grid = read.grid;
            if (read.children != CELLS || !clean(read, mine, x)) continue;
            lastClean = read;
            List<Integer> used = new ArrayList<>();
            for (int cell : read.used) used.add(cell);
            if (!used.containsAll(order)) { why = "order"; break; }
            List<Integer> fresh = new ArrayList<>(used);
            fresh.removeAll(order);
            if (fresh.isEmpty()) continue;
            if (fresh.size() > MAX_NEW) { why = "jump"; break; }
            List<List<Integer>> ways = orders(order, fresh);
            if (ways.size() != 1) { why = ways.isEmpty() ? "order" : "ambiguous"; break; }
            order = ways.get(0);
        }
        if (why == null && lastClean == null) why = "noread";
        if (why == null) for (long[] event : mine) if (event != x && event[1] >= lastClean.start) { why = "after"; break; }
        if (why == null && mine.size() < order.size() + 2) why = "events";
        if (why == null && order.size() < MIN_DOTS) why = "short";
        if (why != null) return new Result(null, null, "none", why, first, lastAt);
        return new Result(ints(order), grid, "cells", "ok", first, lastAt);
    }

    /** A read had every event of the attempt but X that happened before it ended: each had come in before it began. */
    private static boolean clean(Read read, List<long[]> mine, long[] x) {
        for (long[] event : mine) if (event != x && event[0] <= read.end && event[1] >= read.start) return false;
        return true;
    }

    /**
     * Announcements no attempt took, run by run: a run of numbered dots from one source ends at an announcement without a
     * number, a number said twice, another source or SAID_GAP_MS of quiet (`close`: now). While the view itself has events or
     * reads waiting, its attempt takes them first (`force`: Save, nothing waits any more). A run of fewer than MIN_DOTS
     * numbers is no pattern (a "try again in 30 seconds") and goes. A longer one is a try whose view gave no events, so
     * nothing shows that it names every dot (review of PR 894, S5): it is a none ("said"), and the take keeps nothing.
     */
    private void runs(long now, boolean close, boolean force, List<Result> out) {
        while (!said.isEmpty()) {
            if (!force && (!events.isEmpty() || !reads.isEmpty())) return;
            int i = 0;
            while (i < said.size() && said.get(i)[2] == 0) i++;
            if (i == said.size()) { said.clear(); return; }
            List<long[]> run = new ArrayList<>();
            boolean[] seen = new boolean[CELLS + 1];
            long source = said.get(i)[3];
            boolean closed = false;
            for (; i < said.size(); i++) {
                long[] one = said.get(i);
                long[] prev = run.isEmpty() ? null : run.get(run.size() - 1);
                if (prev != null && (one[2] == 0 || seen[(int) one[2]] || one[3] != source || one[0] - prev[0] > SAID_GAP_MS * MS)) { closed = true; break; }
                seen[(int) one[2]] = true;
                run.add(one);
            }
            if (!closed && !close && now - run.get(run.size() - 1)[1] < SAID_GAP_MS * MS) return;
            said.subList(0, i).clear();
            if (run.size() < MIN_DOTS) continue;
            out.add(new Result(null, null, "none", "said", run.get(0)[0], run.get(run.size() - 1)[0]));
        }
    }

    private static int[] ints(List<Integer> values) {
        int[] out = new int[values.size()];
        for (int i = 0; i < out.length; i++) out[i] = values.get(i);
        return out;
    }
}
