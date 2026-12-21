// Owns: host checks of PatternGrid (owner 21.12.2026, task 2.1.74) – the dots found on a picture of the pattern view (Samsung's
// padding, bright on dark and dark on light, a busy wallpaper; nothing on a black, blank or noisy picture), a wobbly finger
// path mapped onto exactly the dots it drew, and the replay through the centres run through AOSP's hit test and gap rule on
// the same view: it registers exactly those dots, and the first move of 1 → 5 never goes sideways to 2 or 4.
// Never: a device test – how the S23's keyguard draws its dots and takes the replay is for the phone to show.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Random;

public final class PatternGridTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static List<Integer> list(int... values) {
        List<Integer> out = new ArrayList<>();
        for (int value : values) out.add(value);
        return out;
    }

    /** A square pattern view `size` px wide whose centres sit at `lo`, 0.5 and 1 - lo of each side (AOSP: padding + cells). */
    private static float[] gridAt(float lo) {
        float[] out = new float[18];
        float[] at = { lo, 0.5f, 1 - lo };
        for (int cell = 0; cell < 9; cell++) { out[2 * cell] = at[cell % 3]; out[2 * cell + 1] = at[cell / 3]; }
        return out;
    }

    /** A picture (luminance, w × h) of nine discs of radius r at the grid's centres, `dot` on `back`, 4×4 samples a pixel. */
    private static int[] picture(int w, int h, float[] grid, float r, int back, int dot, float[] noise) {
        int[] out = new int[w * h];
        for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
            int inside = 0;
            for (int sy = 0; sy < 4; sy++) for (int sx = 0; sx < 4; sx++) {
                float px = x + (sx + 0.5f) / 4, py = y + (sy + 0.5f) / 4;
                for (int cell = 0; cell < 9; cell++) {
                    float dx = px - grid[2 * cell] * w, dy = py - grid[2 * cell + 1] * h;
                    if (dx * dx + dy * dy <= r * r) { inside++; break; }
                }
            }
            float v = back + (dot - back) * inside / 16f + (noise == null ? 0 : noise[y * w + x]);
            out[y * w + x] = Math.max(0, Math.min(255, Math.round(v)));
        }
        return out;
    }

    /** A wallpaper: a gradient, soft blobs of every size and pixel noise (sd `sd`), from a fixed seed. */
    private static float[] wallpaper(int w, int h, long seed, float sd) {
        Random random = new Random(seed);
        float[] out = new float[w * h];
        float[][] blobs = new float[14][];
        for (int i = 0; i < blobs.length; i++) blobs[i] = new float[] { random.nextFloat() * w, random.nextFloat() * h, 3 + random.nextFloat() * 25, (random.nextFloat() - 0.5f) * 120 };
        for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
            float v = 40f * x / w - 30f * y / h + (float) random.nextGaussian() * sd;
            for (float[] b : blobs) {
                float dx = x - b[0], dy = y - b[1];
                v += b[3] * (float) Math.exp(-(dx * dx + dy * dy) / (2 * b[2] * b[2]));
            }
            out[y * w + x] = v;
        }
        return out;
    }

    private static void near(float[] found, float[] want, float tolerance, String what) {
        check(found != null, what + ": a grid");
        for (int i = 0; i < 18; i++) check(Math.abs(found[i] - want[i]) <= tolerance, what + ": share " + i + " " + found[i] + " vs " + want[i]);
    }

    private static void finds() {
        // Samsung-like padding, bright dots on a dark keyguard, small dots (a 1000 px view's 18 px dot at 160 px).
        float[] samsung = gridAt(0.22f);
        near(PatternGrid.find(picture(160, 160, samsung, 2.9f, 18, 235, null), 160, 160), samsung, 0.01f, "bright on dark");
        // AOSP without padding, dark dots on a light screen, a view taller than wide.
        float[] plain = PatternGrid.layout();
        near(PatternGrid.find(picture(160, 200, plain, 4f, 225, 40, null), 160, 200), plain, 0.01f, "dark on light");
        // A busy wallpaper behind dimmer dots.
        for (long seed = 1; seed <= 6; seed++) {
            float[] tight = gridAt(0.3f);
            near(PatternGrid.find(picture(160, 160, tight, 3.2f, 90, 220, wallpaper(160, 160, seed, 14)), 160, 160), tight, 0.015f, "wallpaper " + seed);
            near(PatternGrid.find(picture(160, 170, samsung, 3.5f, 170, 30, wallpaper(160, 170, seed + 50, 14)), 160, 170), samsung, 0.015f, "dark on wallpaper " + seed);
        }
        // Nothing to find: black (a secure window's picture), blank grey, noise, a wallpaper without dots.
        check(PatternGrid.find(new int[160 * 160], 160, 160) == null, "a black picture gives none");
        int[] grey = new int[160 * 160];
        Arrays.fill(grey, 128);
        check(PatternGrid.find(grey, 160, 160) == null, "a blank picture gives none");
        for (long seed = 1; seed <= 6; seed++) {
            check(PatternGrid.find(picture(160, 160, gridAt(0.2f), 0, 100, 100, wallpaper(160, 160, seed, 30)), 160, 160) == null, "a wallpaper without dots gives none " + seed);
        }
        check(PatternGrid.find(new int[10], 4, 4) == null, "too small a picture gives none");
        // Eight dots are no lattice.
        int[] eight = picture(160, 160, samsung, 3f, 18, 235, null);
        for (int y = 0; y < 160; y++) for (int x = 0; x < 160; x++) if (Math.hypot(x - 0.78 * 160, y - 0.78 * 160) < 8) eight[y * 160 + x] = 18;
        check(PatternGrid.find(eight, 160, 160) == null, "eight dots give none");
    }

    /** A finger along the dots' centres (px on a size × size view): off the centre, wobbling, jittering, sampled unevenly. */
    private static float[][] finger(float[] grid, float size, long seed, int... dots) {
        Random random = new Random(seed);
        List<float[]> points = new ArrayList<>();
        float pitch = PatternGrid.pitch(grid, size, size);
        // a knight move (1 → 6) passes 0.45 pitch from the dot beside it: a finger that strays further hits it on AOSP too
        float x = grid[2 * (dots[0] - 1)] * size + pitch * 0.05f, y = grid[2 * (dots[0] - 1) + 1] * size - pitch * 0.04f;
        points.add(new float[] { x, y });
        for (int i = 1; i < dots.length; i++) {
            float tx = grid[2 * (dots[i] - 1)] * size, ty = grid[2 * (dots[i] - 1) + 1] * size;
            if (i == dots.length - 1) { tx -= pitch * 0.1f; ty += pitch * 0.08f; } // the finger lifts a little short
            float sx = x, sy = y, len = (float) Math.hypot(tx - sx, ty - sy), nx = -(ty - sy) / len, ny = (tx - sx) / len;
            int steps = 6 + random.nextInt(14);
            for (int s = 1; s <= steps; s++) {
                float f = (float) s / steps, wobble = (float) Math.sin(f * Math.PI) * pitch * 0.07f * (random.nextBoolean() ? 1 : -1);
                x = sx + (tx - sx) * f + nx * wobble + (float) random.nextGaussian() * 3;
                y = sy + (ty - sy) * f + ny * wobble + (float) random.nextGaussian() * 3;
                points.add(new float[] { x, y });
            }
        }
        float[][] out = new float[2][points.size()];
        for (int i = 0; i < points.size(); i++) { out[0][i] = points.get(i)[0]; out[1][i] = points.get(i)[1]; }
        return out;
    }

    private static List<Integer> mapped(float[][] path, float[] grid, float size) {
        return PatternGrid.dots(path[0], path[1], path[0].length, grid, size, size);
    }

    /**
     * What AOSP's LockPatternView registers along a replay sampled every 16 ms at its uniform speed (the desktop test's
     * aospRegisters): a view `size` square whose centres sit at `lo` of each side (padding (lo·size − cell/2)), hit radius
     * min(cell)/2 · factor (the corners at the whole half cell with enlargeVertex), and the gap rule's fill-in.
     */
    static List<Integer> aosp(PatternGrid.Replay replay, int[] box, float lo, float factor, boolean enlarge) {
        float size = box[2] - box[0], sq = (size - 2 * (lo * size - (0.5f - lo) * size / 2)) / 3;
        float pad = lo * size - sq / 2, maxR = sq / 2, r = maxR * factor;
        List<int[]> pattern = new ArrayList<>();
        boolean[][] used = new boolean[3][3];
        double[] lengths = new double[Math.max(0, replay.x.length - 1)];
        double total = 0;
        for (int i = 0; i < lengths.length; i++) { lengths[i] = Math.hypot(replay.x[i + 1] - replay.x[i], replay.y[i + 1] - replay.y[i]); total += lengths[i]; }
        for (long ms = 0; ms <= replay.ms; ms += 16) {
            double s = total * Math.min(1, (double) ms / replay.ms);
            float px = replay.x[replay.x.length - 1], py = replay.y[replay.y.length - 1];
            for (int i = 0; i < lengths.length; i++) {
                if (s <= lengths[i]) {
                    double f = lengths[i] == 0 ? 0 : s / lengths[i];
                    px = (float) (replay.x[i] + f * (replay.x[i + 1] - replay.x[i]));
                    py = (float) (replay.y[i] + f * (replay.y[i + 1] - replay.y[i]));
                    break;
                }
                s -= lengths[i];
            }
            float lx = px - box[0], ly = py - box[1];
            int[] cell = null;
            for (int row = 0; row < 3 && cell == null; row++) for (int col = 0; col < 3 && cell == null; col++) {
                float radius = enlarge && row != 1 && col != 1 ? maxR : r;
                float dx = lx - (pad + col * sq + sq / 2), dy = ly - (pad + row * sq + sq / 2);
                if (dx * dx + dy * dy < radius * radius) cell = new int[] { row, col };
            }
            if (cell == null || used[cell[0]][cell[1]]) continue;
            if (!pattern.isEmpty()) {
                int[] last = pattern.get(pattern.size() - 1);
                int dRow = cell[0] - last[0], dCol = cell[1] - last[1], fillRow = last[0], fillCol = last[1];
                if (Math.abs(dRow) == 2 && Math.abs(dCol) != 1) fillRow = last[0] + Integer.signum(dRow);
                if (Math.abs(dCol) == 2 && Math.abs(dRow) != 1) fillCol = last[1] + Integer.signum(dCol);
                if (!used[fillRow][fillCol]) { used[fillRow][fillCol] = true; pattern.add(new int[] { fillRow, fillCol }); }
            }
            used[cell[0]][cell[1]] = true;
            pattern.add(cell);
        }
        List<Integer> out = new ArrayList<>();
        for (int[] cell : pattern) out.add(cell[0] * 3 + cell[1] + 1);
        return out;
    }

    private static final int[][] PATTERNS = { { 1, 5, 9, 6, 3 }, { 1, 5, 9, 6 }, { 1, 5, 7, 6, 2 }, { 1, 6, 7, 2 }, { 5, 2, 3, 7 }, { 7, 4, 1, 2, 3, 6, 9 }, { 3, 5, 7, 8 } };

    /** The whole way on one view: its picture, the grid found on it, his finger mapped, the replay AOSP registers. */
    private static void throughTheView(float lo, int[] box, String what) {
        float size = box[2] - box[0];
        float[] real = gridAt(lo);
        int shot = PatternGrid.SHOT_WIDTH;
        float[] found = PatternGrid.find(picture(shot, shot, real, 0.018f * shot, 20, 230, wallpaper(shot, shot, 7, 8)), shot, shot);
        near(found, real, 0.01f, what + ": the grid on its picture");
        check("screen".equals(PatternGrid.from(null, found)), what + ": from the screen");
        for (int[] dots : PATTERNS) {
            for (long seed = 1; seed <= 8; seed++) {
                List<Integer> drawn = mapped(finger(real, size, seed, dots), found, size);
                check(drawn.equals(list(dots)), what + ": the finger drew " + Arrays.toString(dots) + ", mapped " + drawn + " seed " + seed);
            }
            PatternGrid.Replay replay = PatternGrid.replay(list(dots), found, box);
            for (float factor : new float[] { 0.6f, 0.85f }) {
                for (boolean enlarge : new boolean[] { false, true }) {
                    List<Integer> got = aosp(replay, box, lo, factor, enlarge);
                    check(got.equals(list(dots)), what + ": AOSP registers " + got + " for " + Arrays.toString(dots) + " factor " + factor + " enlarge " + enlarge);
                }
            }
        }
    }

    private static void mapping() {
        float[] grid = gridAt(0.22f);
        // 1 → 5 → 9 → 6 → 3: the first move goes down to the centre, never sideways.
        for (long seed = 1; seed <= 20; seed++) {
            List<Integer> drawn = mapped(finger(grid, 1000, seed, 1, 5, 9, 6, 3), grid, 1000);
            check(drawn.equals(list(1, 5, 9, 6, 3)), "1,5,9,6,3 mapped as " + drawn + " seed " + seed);
        }
        // A fast flick: two points only, 1 straight to 9, crosses 5 (the segment, not the samples, counts).
        check(PatternGrid.dots(new float[] { 220, 780 }, new float[] { 220, 780 }, 2, grid, 1000, 1000).equals(list(1, 5, 9)), "a flick through 5");
        // Around 2 from 1 to 3, never within its reach: AOSP fills it in all the same.
        float[] xs = { 220, 300, 500, 700, 780 }, ys = { 220, 120, 60, 120, 220 };
        check(PatternGrid.dots(xs, ys, 5, grid, 1000, 1000).equals(list(1, 2, 3)), "1 → 3 around 2 fills in 2");
        // A tap off every dot, and on one.
        check(PatternGrid.dots(new float[] { 360 }, new float[] { 360 }, 1, grid, 1000, 1000).isEmpty(), "a tap between dots hits none");
        check(PatternGrid.dots(new float[] { 505 }, new float[] { 490 }, 1, grid, 1000, 1000).equals(list(5)), "a tap on the centre hits 5");
        // Back over a used dot: once only.
        check(PatternGrid.dots(new float[] { 220, 500, 220, 220 }, new float[] { 220, 500, 220, 500 }, 4, grid, 1000, 1000).equals(list(1, 5, 4)), "each dot once");
        check(PatternGrid.dots(new float[0], new float[0], 0, grid, 1000, 1000).isEmpty(), "no path, no dots");
    }

    private static void replays() {
        int[] box = { 40, 1400, 1040, 2400 };
        // Samsung-like padding: through the found grid, and the plain formula would be off there.
        throughTheView(0.22f, box, "Samsung padding");
        throughTheView(1 / 6f, box, "AOSP without padding");
        throughTheView(0.3f, box, "a wide padding");
        PatternGrid.Replay off = PatternGrid.replay(list(1, 5, 9, 6, 3), PatternGrid.layout(), box);
        check(!aosp(off, box, 0.3f, 0.6f, false).equals(list(1, 5, 9, 6, 3)), "the formula on a wide padding misses the dots");
        // The first move of 1 → 5 goes down to the centre: the replay's second point is 5's centre, not 2's or 4's.
        PatternGrid.Replay first = PatternGrid.replay(list(1, 5, 9, 6, 3), gridAt(0.22f), box);
        check(Math.abs(first.x[1] - 540) < 1 && Math.abs(first.y[1] - 1900) < 1, "1 → 5 heads for the centre");
        // Every segment at least SEGMENT_MS, the finger at most MAX_SPEED.
        for (int[] dots : PATTERNS) {
            PatternGrid.Replay replay = PatternGrid.replay(list(dots), gridAt(0.22f), box);
            double total = 0;
            for (int i = 1; i < replay.x.length; i++) total += Math.hypot(replay.x[i] - replay.x[i - 1], replay.y[i] - replay.y[i - 1]);
            check(total / replay.ms <= PatternGrid.MAX_SPEED + 1e-9, Arrays.toString(dots) + ": at most MAX_SPEED");
            for (int i = 1; i < replay.x.length; i++) {
                double length = Math.hypot(replay.x[i] - replay.x[i - 1], replay.y[i] - replay.y[i - 1]);
                check(length / total * replay.ms >= PatternGrid.SEGMENT_MS - 1e-6, Arrays.toString(dots) + ": segment " + i + " takes SEGMENT_MS");
            }
        }
        // A small view (300 px): the speed cap gives way to SEGMENT_MS.
        PatternGrid.Replay small = PatternGrid.replay(list(1, 2, 3, 6), PatternGrid.layout(), new int[] { 0, 0, 300, 300 });
        check(small.ms >= 3 * PatternGrid.SEGMENT_MS, "a small view still takes SEGMENT_MS a segment");
        check(PatternGrid.replay(list(5), PatternGrid.layout(), box).ms == PatternGrid.SEGMENT_MS, "one dot is a press of SEGMENT_MS");
    }

    private static void sources() {
        float[] cells = gridAt(0.2f), screen = gridAt(0.25f);
        check("cells".equals(PatternGrid.from(cells, screen)) && PatternGrid.pick(cells, screen) == cells, "the view's own cells win");
        check("screen".equals(PatternGrid.from(null, screen)) && PatternGrid.pick(null, screen) == screen, "then the picture");
        check("layout".equals(PatternGrid.from(null, null)) && Arrays.equals(PatternGrid.pick(null, null), PatternGrid.layout()), "then the formula");
        float[] swapped = gridAt(0.2f);
        swapped[0] = 0.9f;
        check(!PatternGrid.sound(swapped) && !PatternGrid.sound(new float[17]), "an unordered or short grid is not sound");
        check(PatternGrid.layout()[0] == 0.1667f && PatternGrid.layout()[8] == 0.5f && PatternGrid.layout()[17] == 0.8333f, "the formula's shares");
        check(PatternGrid.luminance(new int[] { 0xffffffff, 0xff000000 })[0] == 255 && PatternGrid.luminance(new int[] { 0xff000000 })[0] == 0, "luminance");
    }

    public static void main(String[] args) {
        sources();
        finds();
        mapping();
        replays();
        System.out.println("PatternGridTest: " + assertions + " assertions passed");
    }
}
