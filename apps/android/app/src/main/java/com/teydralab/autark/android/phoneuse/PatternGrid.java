// Owns: where the nine dots of a lock pattern view are, and what a finger drawn over them means (owner 21.12.2026, task
// 2.1.74: the S23's keyguard gave no readable dots – "no readable dots (dotsFrom: none)" – and an older replay of his top
// left → centre went sideways to the top middle). The person draws on Autark's pad over the view (PatternPad); this maps
// the finger's path onto the view's dots and plans the replay that enters them on the real view, through the centres.
// The grid is the same 18 shares of the view's box as PatternDots' and the desktop's dotCentres (x, y of cell 1, 2 … 9,
// row by row, 4 decimals): from the view's own cells when it has them, else found on one picture of the view (find), else
// AOSP's formula (layout: 1/6, 1/2, 5/6 – exact only without padding; Samsung pads its view). A dot counts once the path
// comes within HIT of its pitch – AOSP's hit radius, min(cell)/2 · 0.6 – with AOSP's fill-in of a skipped middle dot; the
// replay runs straight from centre to centre at one speed, at most MAX_SPEED and every segment at least SEGMENT_MS (the
// desktop's input-pattern.ts), so the view registers exactly those dots and the first move of 1 → 5 never touches 2 or 4.
// Never: Android, a log, a stored picture – a picture is a luminance array in memory that this only reads.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

final class PatternGrid {
    /** A dot is hit within this share of the pitch (AOSP: half the cell, times its hit factor 0.6). */
    static final float HIT = 0.3f;
    /** Every replayed segment takes at least this long, at most MAX_SPEED px per ms (desktop SEGMENT_MS, MAX_SPEED). */
    static final long SEGMENT_MS = 150;
    static final double MAX_SPEED = 1;
    /** The width (px) a picture of the view is scaled to before it is searched. */
    static final int SHOT_WIDTH = 160;
    /** A lattice counts only with at least this contrast (luminance 0-255) on its weakest dot, and this score. */
    private static final float MIN_CONTRAST = 12, MIN_SCORE = 2.5f;
    private static final int TRIPLES = 6;

    private PatternGrid() {}

    /** AOSP's formula on a view without padding: the centres at 1/6, 1/2 and 5/6 of each side. */
    static float[] layout() {
        float[] out = new float[18];
        for (int cell = 0; cell < 9; cell++) {
            out[2 * cell] = round((2 * (cell % 3) + 1) / 6f);
            out[2 * cell + 1] = round((2 * (cell / 3) + 1) / 6f);
        }
        return out;
    }

    /**
     * Where the grid comes from: "cells" (the view's own), "screen" (found on its picture) or "layout" (the formula, which the
     * pad replaces by "fit" – the lattice the finger's path fits, PatternFit – wherever one fits).
     */
    static String from(float[] cells, float[] screen) {
        return sound(cells) ? "cells" : sound(screen) ? "screen" : "layout";
    }

    /** The grid of that source (from). */
    static float[] pick(float[] cells, float[] screen) {
        return sound(cells) ? cells : sound(screen) ? screen : layout();
    }

    /** 18 shares in 0-1 that form a 3×3 lattice in order: x grows along each row, y down each column. */
    static boolean sound(float[] grid) {
        if (grid == null || grid.length != 18) return false;
        for (float share : grid) if (!(share >= 0 && share <= 1)) return false;
        for (int row = 0; row < 3; row++) {
            for (int col = 0; col < 2; col++) {
                if (!(grid[2 * (row * 3 + col)] < grid[2 * (row * 3 + col + 1)])) return false;
                if (!(grid[2 * (col * 3 + row) + 1] < grid[2 * ((col + 1) * 3 + row) + 1])) return false;
            }
        }
        return true;
    }

    /** An ARGB picture's luminance, 0-255 (Rec. 601). */
    static int[] luminance(int[] argb) {
        int[] out = new int[argb.length];
        for (int i = 0; i < argb.length; i++) {
            int c = argb[i];
            out[i] = (77 * ((c >> 16) & 0xff) + 150 * ((c >> 8) & 0xff) + 29 * (c & 0xff)) >> 8;
        }
        return out;
    }

    // ------------------------------------------------------------------ the dots on a picture

    /**
     * The nine dots on a picture of the view (luminance, w × h, row by row, about SHOT_WIDTH wide), as the grid's 18 shares,
     * or null when no evenly spaced 3×3 lattice of alike dots stands out clearly – a black or blank picture, a wallpaper.
     * A dot is a centre-surround blob (bright on dark or dark on light) at one of a few radii, read off an integral image;
     * three equally spaced peaks of the column and of the row profile propose lattices, and a lattice is taken only when
     * all nine of its points answer far above the points between them and the picture's own noise.
     */
    static float[] find(int[] lum, int w, int h) {
        if (lum == null || w < 24 || h < 24 || lum.length < w * h) return null;
        long[] sum = integral(lum, w, h);
        int shorter = Math.min(w, h);
        Lattice best = null;
        for (int r : new int[] { 1, Math.max(2, shorter / 64), Math.max(3, shorter / 40), Math.max(4, shorter / 26), Math.max(6, shorter / 16) }) {
            for (int sign = -1; sign <= 1; sign += 2) {
                float[] m = response(sum, w, h, r, sign);
                Lattice found = lattice(m, w, h, r);
                if (found != null && (best == null || found.score > best.score)) best = found;
            }
        }
        return best == null ? null : best.grid;
    }

    private static final class Lattice { float score; float[] grid; }

    private static long[] integral(int[] lum, int w, int h) {
        long[] s = new long[(w + 1) * (h + 1)];
        for (int y = 0; y < h; y++) {
            long row = 0;
            for (int x = 0; x < w; x++) {
                row += lum[y * w + x];
                s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1] + row;
            }
        }
        return s;
    }

    /** The sum of the box [x0, x1) × [y0, y1), clamped to the picture, and its area in out[1]. */
    private static long box(long[] s, int w, int h, int x0, int y0, int x1, int y1, long[] area) {
        x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(w, x1); y1 = Math.min(h, y1);
        area[0] = Math.max(0, (long) (x1 - x0) * (y1 - y0));
        if (area[0] == 0) return 0;
        int W = w + 1;
        return s[y1 * W + x1] - s[y0 * W + x1] - s[y1 * W + x0] + s[y0 * W + x0];
    }

    /** How much brighter (sign 1) or darker (-1) a disc of radius r is than its ring out to 3r, per pixel, never below 0. */
    private static float[] response(long[] s, int w, int h, int r, int sign) {
        float[] m = new float[w * h];
        long[] a = new long[1], b = new long[1];
        int R = 3 * r;
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                long in = box(s, w, h, x - r, y - r, x + r + 1, y + r + 1, a);
                long out = box(s, w, h, x - R, y - R, x + R + 1, y + R + 1, b);
                if (a[0] == 0 || b[0] <= a[0]) continue;
                float d = sign * ((float) in / a[0] - (float) (out - in) / (b[0] - a[0]));
                m[y * w + x] = Math.max(0, d);
            }
        }
        return m;
    }

    private static Lattice lattice(float[] m, int w, int h, int r) {
        float[] cols = new float[w], rows = new float[h];
        for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) { cols[x] += m[y * w + x]; rows[y] += m[y * w + x]; }
        List<int[]> xs = triples(cols, r), ys = triples(rows, r);
        if (xs.isEmpty() || ys.isEmpty()) return null;
        float noise = percentile(m, 0.95f);
        Lattice best = null;
        for (int[] tx : xs) {
            for (int[] ty : ys) {
                float ratio = (float) tx[1] / ty[1];
                if (ratio < 0.6f || ratio > 1.67f) continue;
                float[] at = new float[9];
                float low = Float.MAX_VALUE, high = 0;
                for (int j = 0; j < 3; j++) for (int i = 0; i < 3; i++) {
                    float v = peak(m, w, h, tx[0] + i * tx[1], ty[0] + j * ty[1]);
                    at[j * 3 + i] = v;
                    low = Math.min(low, v);
                    high = Math.max(high, v);
                }
                float between = 0;
                for (int j = 0; j < 5; j++) for (int i = 0; i < 5; i++) {
                    if (i % 2 == 0 && j % 2 == 0) continue;
                    between = Math.max(between, peak(m, w, h, tx[0] + Math.round(i * tx[1] / 2f), ty[0] + Math.round(j * ty[1] / 2f)));
                }
                if (low < MIN_CONTRAST || low < 0.35f * high || low < 2 * between + 1 || low < 3 * noise + 1) continue;
                float score = low / (Math.max(between, noise) + 4);
                if (score < MIN_SCORE || (best != null && score <= best.score)) continue;
                Lattice found = new Lattice();
                found.score = score;
                found.grid = new float[18];
                for (int j = 0; j < 3; j++) for (int i = 0; i < 3; i++) {
                    float[] c = centroid(m, w, h, tx[0] + i * tx[1], ty[0] + j * ty[1], Math.max(1, r));
                    found.grid[2 * (j * 3 + i)] = round((c[0] + 0.5f) / w);
                    found.grid[2 * (j * 3 + i) + 1] = round((c[1] + 0.5f) / h);
                }
                if (sound(found.grid)) best = found;
            }
        }
        return best;
    }

    /** The best few (start, pitch) of three equally spaced peaks of a profile: the weakest of the three, highest first. */
    private static List<int[]> triples(float[] profile, int r) {
        int n = profile.length;
        float[] near = new float[n];
        for (int i = 0; i < n; i++) {
            float v = profile[i];
            if (i > 0) v = Math.max(v, profile[i - 1]);
            if (i < n - 1) v = Math.max(v, profile[i + 1]);
            near[i] = v;
        }
        int minPitch = Math.max(2 * r + 2, Math.round(n * 0.12f)), maxPitch = (n - 1) / 2;
        List<float[]> all = new ArrayList<>();
        for (int p = minPitch; p <= maxPitch; p++) {
            for (int x0 = 0; x0 + 2 * p < n; x0++) {
                float v = Math.min(near[x0], Math.min(near[x0 + p], near[x0 + 2 * p]));
                if (v > 0) all.add(new float[] { v, x0, p });
            }
        }
        all.sort((a, b) -> Float.compare(b[0], a[0]));
        List<int[]> out = new ArrayList<>();
        for (float[] c : all) {
            boolean close = false;
            for (int[] o : out) close |= Math.abs(o[0] - (int) c[1]) <= 2 && Math.abs(o[1] - (int) c[2]) <= 2;
            if (close) continue;
            out.add(new int[] { (int) c[1], (int) c[2] });
            if (out.size() >= TRIPLES) break;
        }
        return out;
    }

    private static float peak(float[] m, int w, int h, int x, int y) {
        float v = 0;
        for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
            int px = x + dx, py = y + dy;
            if (px >= 0 && py >= 0 && px < w && py < h) v = Math.max(v, m[py * w + px]);
        }
        return v;
    }

    private static float[] centroid(float[] m, int w, int h, int x, int y, int r) {
        double sx = 0, sy = 0, sw = 0;
        for (int py = Math.max(0, y - r); py <= Math.min(h - 1, y + r); py++) {
            for (int px = Math.max(0, x - r); px <= Math.min(w - 1, x + r); px++) {
                double v = m[py * w + px];
                sx += v * px; sy += v * py; sw += v;
            }
        }
        return sw <= 0 ? new float[] { x, y } : new float[] { (float) (sx / sw), (float) (sy / sw) };
    }

    private static float percentile(float[] m, float share) {
        float[] copy = Arrays.copyOf(m, m.length);
        Arrays.sort(copy);
        return copy[Math.min(copy.length - 1, (int) (share * copy.length))];
    }

    // ------------------------------------------------------------------ a finger's path on the grid

    /** The smaller of the grid's horizontal and vertical dot spacing on a w × h box (px). */
    static float pitch(float[] grid, float w, float h) {
        float across = 0, down = 0;
        for (int row = 0; row < 3; row++) across += (grid[2 * (row * 3 + 2)] - grid[2 * (row * 3)]) * w / 6;
        for (int col = 0; col < 3; col++) down += (grid[2 * (6 + col) + 1] - grid[2 * col + 1]) * h / 6;
        return Math.min(across, down);
    }

    /**
     * The dots a finger path (n points on the view's w × h box, its history included) drew, in order: a dot the path came
     * within HIT · pitch of, the first time, and a skipped middle dot before it (AOSP's fill-in, PatternDots.fillIn); each
     * dot once. Between two points the path is the straight segment, so a quick move does not jump a dot.
     */
    static List<Integer> dots(float[] xs, float[] ys, int n, float[] grid, float w, float h) {
        List<Integer> out = new ArrayList<>();
        if (n <= 0 || grid == null || w <= 0 || h <= 0) return out;
        float r = HIT * pitch(grid, w, h);
        boolean[] used = new boolean[10];
        for (int i = 0; i < n; i++) {
            float ax = xs[Math.max(0, i - 1)], ay = ys[Math.max(0, i - 1)], bx = xs[i], by = ys[i];
            float[] entry = new float[10];
            Arrays.fill(entry, Float.NaN);
            for (int cell = 1; cell <= 9; cell++) {
                if (used[cell]) continue;
                entry[cell] = enters(ax, ay, bx, by, grid[2 * (cell - 1)] * w, grid[2 * (cell - 1) + 1] * h, r);
            }
            while (true) {
                int next = 0;
                for (int cell = 1; cell <= 9; cell++) {
                    if (!used[cell] && !Float.isNaN(entry[cell]) && (next == 0 || entry[cell] < entry[next])) next = cell;
                }
                if (next == 0) break;
                if (!out.isEmpty()) {
                    int middle = PatternDots.fillIn(out.get(out.size() - 1), next);
                    if (middle != 0 && !used[middle]) { used[middle] = true; out.add(middle); }
                }
                used[next] = true;
                out.add(next);
            }
        }
        return out;
    }

    /** Where along a → b (0-1) the segment first comes within r of (cx, cy), or NaN when it never does. */
    private static float enters(float ax, float ay, float bx, float by, float cx, float cy, float r) {
        float dx = bx - ax, dy = by - ay, fx = ax - cx, fy = ay - cy;
        float c = fx * fx + fy * fy - r * r;
        if (c <= 0) return 0;
        float a = dx * dx + dy * dy;
        if (a <= 0) return Float.NaN;
        float b = 2 * (fx * dx + fy * dy), disc = b * b - 4 * a * c;
        if (disc < 0) return Float.NaN;
        float t = (float) ((-b - Math.sqrt(disc)) / (2 * a));
        return t >= 0 && t <= 1 ? t : Float.NaN;
    }

    // ------------------------------------------------------------------ the replay

    /** A replay: the dot centres on the screen (px) in drawing order, and how long the finger takes along them (ms). */
    static final class Replay {
        final float[] x, y;
        final long ms;
        Replay(float[] x, float[] y, long ms) { this.x = x; this.y = y; this.ms = ms; }
    }

    /** The replay of `dots` on the view's screen box {left, top, right, bottom}: straight through the grid's centres. */
    static Replay replay(List<Integer> dots, float[] grid, int[] box) {
        int n = dots.size();
        float[] x = new float[n], y = new float[n];
        float w = box[2] - box[0], h = box[3] - box[1];
        double total = 0, shortest = Double.MAX_VALUE;
        for (int i = 0; i < n; i++) {
            int cell = dots.get(i) - 1;
            x[i] = box[0] + grid[2 * cell] * w;
            y[i] = box[1] + grid[2 * cell + 1] * h;
            if (i == 0) continue;
            double length = Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]);
            total += length;
            if (length > 0) shortest = Math.min(shortest, length);
        }
        if (!(total > 0)) return new Replay(x, y, SEGMENT_MS);
        double speed = Math.min(MAX_SPEED, shortest / SEGMENT_MS);
        return new Replay(x, y, (long) Math.ceil(total / speed));
    }

    private static float round(float share) { return Math.round(share * 10_000f) / 10_000f; }
}
