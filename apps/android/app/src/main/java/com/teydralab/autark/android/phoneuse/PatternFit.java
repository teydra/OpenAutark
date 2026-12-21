// Owns: a lock pattern's grid read off the person's own finger, where neither the view's cells nor a picture show its dots
// (owner 21.12.2026, task 2.1.74). Since Android 12 the keyguard's bouncer window is FLAG_SECURE on user builds (AOSP bug
// 215005011), so a picture of the S23's lock screen shows its pattern black, and AOSP's formula (PatternGrid.layout) misses
// dots set in from the view's edges (PatternGridTest: "the formula on a wide padding misses the dots"). He draws over the
// real dots he sees, so his path's corners and passes mark them: this starts from lattices centred on the view at a few
// sizes, maps the path onto each (PatternGrid.dots), moves each by least squares onto where the path came closest to its
// dots until it stands still, and keeps the one that explains both ends and every turn of the path, closest.
// Never: Android, a log – it only reads the path it is given.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;

final class PatternFit {
    /** A grid fitted to a path (PatternGrid's 18 shares) and the dots the path draws on it. */
    static final class Fit {
        final float[] grid;
        final List<Integer> dots;
        Fit(float[] grid, List<Integer> dots) { this.grid = grid; this.dots = dots; }
    }

    /** The lattices it starts from: their size (a share of AOSP's) and their centre's shift down the view (a share of its height). */
    private static final float[] SCALES = { 1f, 0.9f, 0.8f, 0.7f, 0.6f, 0.5f }, SHIFTS = { 0f, -0.1f, 0.1f };
    private static final int ROUNDS = 8;
    /** A turn counts from this angle; it and both ends must lie within EXPLAINED pitch of one of the drawn dots' centres. */
    private static final double TURN = Math.toRadians(35);
    private static final float EXPLAINED = 0.35f;
    /**
     * The path's outline is simplified to within this share of a lattice's pitch before its turns are read (above a finger's
     * wobble, below a corner he cuts); for the first guesses, to within SIMPLIFY_VIEW of the view's shorter side.
     */
    private static final float SIMPLIFY = 0.15f, SIMPLIFY_VIEW = 0.06f;
    /** The pitch's two directions differ by at most this factor (a pattern's dots sit about square). */
    private static final double SQUARE = 1.33;

    private PatternFit() {}

    /** The grid that n points of a finger on a w × h view (px) were drawn over, and their dots; null when none explains them. */
    static Fit fit(float[] xs, float[] ys, int n, float w, float h) {
        if (xs == null || ys == null || n < 2 || xs.length < n || ys.length < n || w <= 0 || h <= 0) return null;
        List<float[]> starts = new ArrayList<>();
        for (float scale : SCALES) {
            for (float shift : SHIFTS) {
                float pitch = scale * Math.min(w, h) / 3;
                starts.add(at(w / 2 - pitch, h / 2 + shift * h - pitch, pitch, w, h));
            }
        }
        spanned(xs, ys, turns(xs, ys, n, SIMPLIFY_VIEW * Math.min(w, h)), w, h, starts);
        Fit best = null;
        double least = Double.MAX_VALUE;
        for (float[] start : starts) {
            float[] grid = settle(xs, ys, n, start, w, h);
            if (grid == null) continue;
            List<Integer> dots = PatternGrid.dots(xs, ys, n, grid, w, h);
            double error = error(xs, ys, n, grid, dots, turnsOn(xs, ys, n, grid, w, h), w, h);
            if (error < least) { least = error; best = new Fit(grid, dots); }
        }
        return best;
    }

    /** A square lattice of `pitch` px whose top left dot sits at (left, top), as shares of the w × h view. */
    private static float[] at(float left, float top, float pitch, float w, float h) {
        float[] grid = new float[18];
        for (int cell = 0; cell < 9; cell++) {
            grid[2 * cell] = (left + cell % 3 * pitch) / w;
            grid[2 * cell + 1] = (top + cell / 3 * pitch) / h;
        }
        return grid;
    }

    /**
     * More starts from the box his ends and turns span (he aims them at dots): its longer side one or two pitches, the box's
     * corner on each dot it can sit on – a pattern over all three columns and rows starts right on its lattice.
     */
    private static void spanned(float[] xs, float[] ys, List<Integer> turns, float w, float h, List<float[]> starts) {
        float left = Float.MAX_VALUE, top = Float.MAX_VALUE, right = -Float.MAX_VALUE, bottom = -Float.MAX_VALUE;
        for (int i : turns) {
            left = Math.min(left, xs[i]); right = Math.max(right, xs[i]);
            top = Math.min(top, ys[i]); bottom = Math.max(bottom, ys[i]);
        }
        float side = Math.max(right - left, bottom - top);
        if (!(side > 0.05f * Math.min(w, h))) return;
        for (int steps = 1; steps <= 2; steps++) {
            float pitch = side / steps;
            int across = Math.round((right - left) / pitch), down = Math.round((bottom - top) / pitch);
            for (int col = 0; col + across <= 2; col++) {
                for (int row = 0; row + down <= 2; row++) starts.add(at(left - col * pitch, top - row * pitch, pitch, w, h));
            }
        }
    }

    /** The lattice moved onto the path until it stands still; null when the path draws too few dots on it or it leaves the view. */
    private static float[] settle(float[] xs, float[] ys, int n, float[] start, float w, float h) {
        float[] grid = start;
        List<Integer> dots = null;
        for (int round = 0; round < ROUNDS; round++) {
            dots = PatternGrid.dots(xs, ys, n, grid, w, h);
            if (dots.size() < PatternDots.MIN_DOTS) return null;
            float[] next = lattice(xs, ys, n, turnsOn(xs, ys, n, grid, w, h), grid, dots, w, h);
            if (next == null) return null;
            double moved = 0;
            for (int i = 0; i < 18; i += 2) moved = Math.max(moved, Math.hypot((next[i] - grid[i]) * w, (next[i + 1] - grid[i + 1]) * h));
            grid = next;
            if (moved < 0.5) break;
        }
        return PatternGrid.dots(xs, ys, n, grid, w, h).equals(dots) ? grid : null;
    }

    /**
     * Least squares per axis of x = left + column · across and y = top + row · down, through each dot's anchor (a dot only
     * filled in between two others does not pull); null when that lattice is not about square or does not fit in the view.
     */
    private static float[] lattice(float[] xs, float[] ys, int n, List<Integer> turns, float[] grid, List<Integer> dots, float w, float h) {
        float pitch = PatternGrid.pitch(grid, w, h);
        List<double[]> points = new ArrayList<>();
        for (int dot : dots) {
            int cell = dot - 1;
            float[] at = anchor(xs, ys, n, turns, grid[2 * cell] * w, grid[2 * cell + 1] * h, pitch);
            if (at != null) points.add(new double[] { cell % 3, cell / 3, at[0], at[1] });
        }
        double[] across = line(points, 0, 2), down = line(points, 1, 3);
        if (across == null || down == null || across[1] <= 0 || down[1] <= 0) return null;
        if (across[1] > SQUARE * down[1] || down[1] > SQUARE * across[1]) return null;
        if (across[0] < 0 || across[0] + 2 * across[1] > w || down[0] < 0 || down[0] + 2 * down[1] > h) return null;
        float[] out = new float[18];
        for (int cell = 0; cell < 9; cell++) {
            out[2 * cell] = round((across[0] + cell % 3 * across[1]) / w);
            out[2 * cell + 1] = round((down[0] + cell / 3 * down[1]) / h);
        }
        return PatternGrid.sound(out) ? out : null;
    }

    /** {intercept, slope} of the least-squares line of value (index v) over place (index t); null unless two places differ. */
    private static double[] line(List<double[]> points, int t, int v) {
        if (points.size() < 2) return null;
        double mt = 0, mv = 0;
        for (double[] p : points) { mt += p[t]; mv += p[v]; }
        mt /= points.size();
        mv /= points.size();
        double tt = 0, tv = 0;
        for (double[] p : points) { tt += (p[t] - mt) * (p[t] - mt); tv += (p[t] - mt) * (p[v] - mv); }
        if (tt <= 0) return null;
        double slope = tv / tt;
        return new double[] { mv - slope * mt, slope };
    }

    /**
     * Where the finger marked the dot at (cx, cy): an end or a turn of the path within EXPLAINED pitch (there he aimed at it,
     * so it pins both directions), else the path's closest pass within HIT pitch (it pins only across the path: a centre
     * slides along a line at no cost), else null.
     */
    private static float[] anchor(float[] xs, float[] ys, int n, List<Integer> turns, float cx, float cy, float pitch) {
        float[] best = null;
        double least = EXPLAINED * pitch;
        for (int at : turns) {
            double d = Math.hypot(xs[at] - cx, ys[at] - cy);
            if (d <= least) { least = d; best = new float[] { xs[at], ys[at] }; }
        }
        if (best != null) return best;
        float[] near = closest(xs, ys, n, cx, cy);
        return Math.hypot(near[0] - cx, near[1] - cy) <= PatternGrid.HIT * pitch ? near : null;
    }

    /** The point of the path, its segments included, closest to (cx, cy). */
    private static float[] closest(float[] xs, float[] ys, int n, float cx, float cy) {
        float bx = xs[0], by = ys[0];
        double least = Double.MAX_VALUE;
        for (int i = 0; i < n; i++) {
            float ax = xs[Math.max(0, i - 1)], ay = ys[Math.max(0, i - 1)], dx = xs[i] - ax, dy = ys[i] - ay, length = dx * dx + dy * dy;
            float f = length <= 0 ? 0 : Math.max(0, Math.min(1, ((cx - ax) * dx + (cy - ay) * dy) / length));
            float x = ax + f * dx, y = ay + f * dy;
            double d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
            if (d < least) { least = d; bx = x; by = y; }
        }
        return new float[] { bx, by };
    }

    /**
     * How far, in pitches (root mean square), the dots' anchors lie from their centres; MAX_VALUE when an end or a turn of
     * the path lies off every drawn dot – a lattice that leaves part of the drawing unexplained.
     */
    private static double error(float[] xs, float[] ys, int n, float[] grid, List<Integer> dots, List<Integer> turns, float w, float h) {
        float pitch = PatternGrid.pitch(grid, w, h);
        if (!(pitch > 0) || dots.size() < PatternDots.MIN_DOTS) return Double.MAX_VALUE;
        for (int at : turns) {
            boolean explained = false;
            for (int dot : dots) {
                explained |= Math.hypot(xs[at] - grid[2 * (dot - 1)] * w, ys[at] - grid[2 * (dot - 1) + 1] * h) <= EXPLAINED * pitch;
            }
            if (!explained) return Double.MAX_VALUE;
        }
        double sum = 0;
        for (int dot : dots) {
            float cx = grid[2 * (dot - 1)] * w, cy = grid[2 * (dot - 1) + 1] * h;
            float[] at = anchor(xs, ys, n, turns, cx, cy, pitch);
            if (at == null) at = closest(xs, ys, n, cx, cy);
            double d = Math.hypot(at[0] - cx, at[1] - cy) / pitch;
            sum += d * d;
        }
        return Math.sqrt(sum / dots.size());
    }

    /** The path's turns as a lattice of that grid's pitch sees them. */
    private static List<Integer> turnsOn(float[] xs, float[] ys, int n, float[] grid, float w, float h) {
        return turns(xs, ys, n, SIMPLIFY * PatternGrid.pitch(grid, w, h));
    }

    /** Both ends of the path and each point where its outline, simplified to within `tolerance` px, turns by more than TURN. */
    static List<Integer> turns(float[] xs, float[] ys, int n, float tolerance) {
        boolean[] keep = new boolean[n];
        keep[0] = true;
        keep[n - 1] = true;
        List<int[]> spans = new ArrayList<>();
        spans.add(new int[] { 0, n - 1 });
        while (!spans.isEmpty()) { // Douglas-Peucker
            int[] span = spans.remove(spans.size() - 1);
            int far = -1;
            double most = tolerance;
            for (int i = span[0] + 1; i < span[1]; i++) {
                double d = off(xs, ys, span[0], span[1], i);
                if (d > most) { most = d; far = i; }
            }
            if (far < 0) continue;
            keep[far] = true;
            spans.add(new int[] { span[0], far });
            spans.add(new int[] { far, span[1] });
        }
        List<Integer> kept = new ArrayList<>();
        for (int i = 0; i < n; i++) if (keep[i]) kept.add(i);
        List<Integer> out = new ArrayList<>();
        out.add(0);
        out.add(n - 1);
        for (int k = 1; k + 1 < kept.size(); k++) {
            int p = kept.get(k - 1), q = kept.get(k), r = kept.get(k + 1);
            double in = Math.atan2(ys[q] - ys[p], xs[q] - xs[p]), on = Math.atan2(ys[r] - ys[q], xs[r] - xs[q]);
            if (Math.abs(Math.atan2(Math.sin(on - in), Math.cos(on - in))) > TURN) out.add(q);
        }
        return out;
    }

    /** The distance (px) of point i from the segment a → b. */
    private static double off(float[] xs, float[] ys, int a, int b, int i) {
        double dx = xs[b] - xs[a], dy = ys[b] - ys[a], length = dx * dx + dy * dy;
        double f = length <= 0 ? 0 : Math.max(0, Math.min(1, ((xs[i] - xs[a]) * dx + (ys[i] - ys[a]) * dy) / length));
        return Math.hypot(xs[i] - (xs[a] + f * dx), ys[i] - (ys[a] + f * dy));
    }

    private static float round(double share) { return Math.round(share * 10_000d) / 10_000f; }
}
