// Owns: host checks of PatternFit (owner 21.12.2026, task 2.1.74) – where neither the view's cells nor its picture give the
// dots (the S23's bouncer is FLAG_SECURE, its picture black), the lattice his finger's path fits: on AOSP's, Samsung-like and
// wide paddings, set off the centre, on a view taller or wider than square, under a finger off the centres that wobbles,
// jitters and overshoots its turns, the fit finds the dots he drew, and the replay through its centres registers exactly
// those on the real grid (PatternGrid's hit test, and AOSP's own on a square view). A line or a tap fits no pattern.
// Never: a device test – where Samsung draws its dots and how One UI takes the replay are for the S23 to show.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Random;

public final class PatternFitTest {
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

    /** The dots' centres as PatternGrid shares on a w × h view: a lattice of `pitch` px whose top left dot sits at (left, top). */
    private static float[] lattice(float w, float h, float left, float top, float pitch) {
        float[] out = new float[18];
        for (int cell = 0; cell < 9; cell++) {
            out[2 * cell] = (left + cell % 3 * pitch) / w;
            out[2 * cell + 1] = (top + cell / 3 * pitch) / h;
        }
        return out;
    }

    /**
     * A finger over the real dots (px on a w × h view): it aims anywhere within `aim` pitch of each centre, wobbles between
     * them, jitters (sd 3 px), runs `over` pitch past each turn before it heads on (short of it when negative: he cuts the
     * corner), and lifts by the last dot.
     */
    private static float[][] finger(float[] grid, float w, float h, long seed, float aim, float over, int... dots) {
        Random random = new Random(seed);
        float pitch = PatternGrid.pitch(grid, w, h);
        float[][] targets = new float[dots.length][];
        for (int i = 0; i < dots.length; i++) {
            double r = aim * pitch * Math.sqrt(random.nextDouble()), a = 2 * Math.PI * random.nextDouble();
            targets[i] = new float[] { grid[2 * (dots[i] - 1)] * w + (float) (r * Math.cos(a)), grid[2 * (dots[i] - 1) + 1] * h + (float) (r * Math.sin(a)) };
        }
        List<float[]> points = new ArrayList<>();
        float x = targets[0][0], y = targets[0][1];
        points.add(new float[] { x, y });
        for (int i = 1; i < dots.length; i++) {
            float sx = x, sy = y, tx = targets[i][0], ty = targets[i][1];
            float len = (float) Math.hypot(tx - sx, ty - sy);
            if (over < 0 && i < dots.length - 1) { // he cuts the corner: turns before the dot
                tx += (tx - sx) / len * over * pitch;
                ty += (ty - sy) / len * over * pitch;
                len = (float) Math.hypot(tx - sx, ty - sy);
            }
            float nx = -(ty - sy) / len, ny = (tx - sx) / len;
            int steps = 6 + random.nextInt(14);
            float side = random.nextBoolean() ? 1 : -1;
            for (int s = 1; s <= steps; s++) {
                float f = (float) s / steps, wobble = (float) Math.sin(f * Math.PI) * pitch * 0.06f * side;
                x = sx + (tx - sx) * f + nx * wobble + (float) random.nextGaussian() * 3;
                y = sy + (ty - sy) * f + ny * wobble + (float) random.nextGaussian() * 3;
                points.add(new float[] { x, y });
            }
            if (over > 0 && i < dots.length - 1) { // past the dot, then on
                x = tx + (tx - sx) / len * over * pitch;
                y = ty + (ty - sy) / len * over * pitch;
                points.add(new float[] { x, y });
            }
        }
        float[][] out = new float[2][points.size()];
        for (int i = 0; i < points.size(); i++) { out[0][i] = points.get(i)[0]; out[1][i] = points.get(i)[1]; }
        return out;
    }

    /** {drawn, what the keyguard registers}: a straight jump over a free dot takes it in (AOSP's fill-in). */
    private static final int[][][] PATTERNS = {
        { { 1, 5, 9, 6, 3 }, { 1, 5, 9, 6, 3 } }, { { 1, 5, 9, 6 }, { 1, 5, 9, 6 } }, { { 1, 5, 7, 6, 2 }, { 1, 5, 7, 6, 2 } },
        { { 1, 6, 7, 2 }, { 1, 6, 7, 2 } }, { { 5, 2, 3, 7 }, { 5, 2, 3, 7 } }, { { 7, 4, 1, 2, 3, 6, 9 }, { 7, 4, 1, 2, 3, 6, 9 } },
        { { 3, 5, 7, 8 }, { 3, 5, 7, 8 } }, { { 1, 3, 9, 7 }, { 1, 2, 3, 6, 9, 8, 7 } }, { { 2, 4, 9, 6 }, { 2, 4, 9, 6 } },
        { { 1, 4, 7, 8, 9 }, { 1, 4, 7, 8, 9 } }, { { 1, 2, 5, 4 }, { 1, 2, 5, 4 } }, { { 6, 5, 8, 9 }, { 6, 5, 8, 9 } },
    };

    /** Spans all three columns and rows: then the lattice is pinned, and the fit must find his dots and their centres. */
    private static boolean spans(int[] dots) {
        boolean[] cols = new boolean[3], rows = new boolean[3];
        for (int dot : dots) { cols[(dot - 1) % 3] = true; rows[(dot - 1) / 3] = true; }
        return cols[0] && cols[1] && cols[2] && rows[0] && rows[1] && rows[2];
    }

    private static boolean knight(int[] dots) {
        for (int i = 1; i < dots.length; i++) {
            int rows = Math.abs((dots[i] - 1) / 3 - (dots[i - 1] - 1) / 3), cols = Math.abs((dots[i] - 1) % 3 - (dots[i - 1] - 1) % 3);
            if (rows * cols == 2) return true;
        }
        return false;
    }

    /**
     * One view (w × h, its real dots `real`, on screen at `box`): every pattern under every finger fits, and the replay of
     * what it fitted, through the fitted centres, registers exactly the pattern on the real dots. On a square view with its
     * dots centred (lo: the share AOSP's padding sets them in), AOSP's own hit test with its gap rule says the same.
     */
    private static void view(float w, float h, float[] real, int[] box, float lo, String what) {
        float pitch = PatternGrid.pitch(real, w, h);
        int tries = 0, strays = 0;
        for (int[][] pattern : PATTERNS) {
            int[] drawn = pattern[0];
            List<Integer> want = list(pattern[1]);
            for (long seed = 1; seed <= 6; seed++) {
                for (float[] finger : new float[][] { { 0.06f, 0 }, { 0.14f, 0 }, { 0.08f, 0.12f }, { 0.06f, -0.12f } }) {
                    String at = what + " " + Arrays.toString(drawn) + " seed " + seed + " aim " + finger[0] + " over " + finger[1];
                    float[][] path = finger(real, w, h, seed, finger[0], finger[1], drawn);
                    int n = path[0].length;
                    tries++;
                    // A sloppy knight's move can graze the dot beside it: that try is another pattern on the phone too.
                    if (!PatternGrid.dots(path[0], path[1], n, real, w, h).equals(want)) { strays++; continue; }
                    PatternFit.Fit fit = PatternFit.fit(path[0], path[1], n, w, h);
                    check(fit != null, at + ": a fit");
                    check(PatternGrid.sound(fit.grid), at + ": a sound grid");
                    if (spans(drawn)) {
                        check(fit.dots.equals(want), at + ": fitted " + fit.dots);
                        for (int i = 0; i < 18; i += 2) {
                            double off = Math.hypot((fit.grid[i] - real[i]) * w, (fit.grid[i + 1] - real[i + 1]) * h) / pitch;
                            // his aim and how far he runs past or short of a turn, and a little
                            check(off <= finger[0] + Math.abs(finger[1]) + 0.06, at + ": centre " + (i / 2 + 1) + " off by " + off + " pitch");
                        }
                    }
                    PatternGrid.Replay replay = PatternGrid.replay(fit.dots, fit.grid, box);
                    float[] rx = new float[replay.x.length], ry = new float[replay.y.length];
                    for (int i = 0; i < rx.length; i++) { rx[i] = replay.x[i] - box[0]; ry[i] = replay.y[i] - box[1]; }
                    List<Integer> got = PatternGrid.dots(rx, ry, rx.length, real, w, h);
                    check(got.equals(want), at + ": the replay registers " + got);
                    if (lo > 0) {
                        // A knight's move passes 0.447 pitch from the dots beside it: a hit area grown to 0.85 of the half cell
                        // (0.425 pitch) leaves 0.02 pitch, finer than any finger shows a centre – there only AOSP's own 0.6.
                        for (float factor : knight(pattern[1]) ? new float[] { 0.6f } : new float[] { 0.6f, 0.85f }) {
                            List<Integer> aosp = PatternGridTest.aosp(replay, box, lo, factor, false);
                            check(aosp.equals(want), at + ": AOSP registers " + aosp + " factor " + factor);
                        }
                    }
                }
            }
        }
        check(strays * 10 < tries, what + ": " + strays + " of " + tries + " tries strayed onto another pattern");
    }

    private static void views() {
        // Square 1000 px views at y 1400 on a 1080 px screen: AOSP's padding, Samsung-like ones, a wide one; centred and set low.
        int[] box = { 40, 1400, 1040, 2400 };
        for (float lo : new float[] { 1 / 6f, 0.2f, 0.22f, 0.25f, 0.3f }) {
            float pitch = (0.5f - lo) * 1000;
            view(1000, 1000, lattice(1000, 1000, lo * 1000, lo * 1000, pitch), box, lo, "lo " + lo);
            if (lo > 0.19f) view(1000, 1000, lattice(1000, 1000, lo * 1000, lo * 1000 + 50, pitch), box, 0, "lo " + lo + " set low");
        }
        // A view taller than wide with its dots in the lower part, and one wider than tall (a landscape bouncer).
        view(1000, 1300, lattice(1000, 1300, 220, 420, 280), new int[] { 40, 1100, 1040, 2400 }, 0, "tall");
        view(1300, 1000, lattice(1300, 1000, 370, 220, 280), new int[] { 0, 600, 1300, 1600 }, 0, "wide");
    }

    private static void none() {
        float[] real = lattice(1000, 1000, 220, 220, 280);
        // A straight line passes at most three dots of any lattice: no pattern.
        for (long seed = 1; seed <= 4; seed++) {
            for (int[] line : new int[][] { { 1, 2, 3 }, { 1, 5, 9 }, { 7, 8 }, { 3, 6, 9 } }) {
                float[][] path = finger(real, 1000, 1000, seed, 0.06f, 0, line);
                check(PatternFit.fit(path[0], path[1], path[0].length, 1000, 1000) == null, "a line " + Arrays.toString(line) + " fits no pattern, seed " + seed);
            }
        }
        check(PatternFit.fit(new float[] { 500 }, new float[] { 500 }, 1, 1000, 1000) == null, "a tap fits no pattern");
        check(PatternFit.fit(new float[] { 220, 780 }, new float[] { 220, 220 }, 2, 1000, 1000) == null, "a flick fits no pattern");
        check(PatternFit.fit(new float[0], new float[0], 0, 1000, 1000) == null, "no path, no fit");
        check(PatternFit.fit(new float[] { 1, 2 }, new float[] { 1, 2 }, 2, 0, 1000) == null, "no view, no fit");
        // The turns read off an L: both ends and its corner.
        float[] xs = { 100, 300, 500, 500, 500 }, ys = { 100, 100, 100, 300, 500 };
        check(PatternFit.turns(xs, ys, 5, 30).equals(list(0, 4, 2)), "an L turns at its corner");
    }

    public static void main(String[] args) {
        none();
        views();
        System.out.println("PatternFitTest: " + assertions + " assertions passed");
    }
}
