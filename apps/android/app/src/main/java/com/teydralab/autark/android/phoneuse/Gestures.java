// Owns: how a swipe moves like a finger – a light curve (a quadratic Bézier whose bend is a few percent of the way, to a
// random side), start and end a few pixels off, and a duration varied around the asked one; a path through given points
// (a lock pattern) runs straight between them; a long press rests, and a drag rests, carries and rests again. Pure Java (host-tested);
// UseService turns the points into a GestureDescription path. Never: leaves the screen.
package com.teydralab.autark.android.phoneuse;

import java.util.Random;

public final class Gestures {
    /** Points along one path (x, y pairs) and its duration. */
    public static final class Stroke {
        public final float[] points;
        public final long durationMs;
        Stroke(float[] points, long durationMs) { this.points = points; this.durationMs = durationMs; }
    }

    static final int STEPS = 16;

    private Gestures() {}

    /** A finger-like swipe from (x1, y1) to (x2, y2) on a screen of `width`×`height`, about `durationMs` long. */
    public static Stroke swipe(float x1, float y1, float x2, float y2, long durationMs, int width, int height, Random random) {
        float dx = x2 - x1, dy = y2 - y1;
        float length = (float) Math.hypot(dx, dy);
        float jitter = Math.min(6f, length * 0.02f);
        float sx = clamp(x1 + gauss(random) * jitter, width), sy = clamp(y1 + gauss(random) * jitter, height);
        float ex = clamp(x2 + gauss(random) * jitter, width), ey = clamp(y2 + gauss(random) * jitter, height);
        // the bend: a few percent of the length, perpendicular to the way, to one side
        float bend = length * (0.04f + random.nextFloat() * 0.06f) * (random.nextBoolean() ? 1 : -1);
        float nx = length == 0 ? 0 : -dy / length, ny = length == 0 ? 0 : dx / length;
        float cx = (sx + ex) / 2 + nx * bend, cy = (sy + ey) / 2 + ny * bend;
        float[] points = new float[(STEPS + 1) * 2];
        for (int i = 0; i <= STEPS; i++) {
            float t = ease((float) i / STEPS);
            float a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t;
            points[i * 2] = clamp(a * sx + b * cx + c * ex, width);
            points[i * 2 + 1] = clamp(a * sy + b * cy + c * ey, height);
        }
        long asked = Math.max(80, Math.min(10_000, durationMs));
        long duration = Math.max(80, Math.round(asked * (0.85 + random.nextDouble() * 0.3)));
        return new Stroke(points, duration);
    }

    /** One finger through the points `through` (x, y pairs, two points or more) without lifting – a lock pattern. Straight
     *  from point to point, so no dot beside the way is caught; `durationMs` is the whole way. */
    public static Stroke path(float[] through, long durationMs, int width, int height, Random random) {
        float[] points = new float[through.length];
        for (int i = 0; i + 1 < through.length; i += 2) {
            points[i] = clamp(through[i] + gauss(random) * 2f, width);
            points[i + 1] = clamp(through[i + 1] + gauss(random) * 2f, height);
        }
        return new Stroke(points, Math.max(80, Math.min(10_000, durationMs)));
    }

    /** A tap's press:a few pixels off the point and 50–120 ms long. */
    public static Stroke tap(float x, float y, int width, int height, Random random) {
        float[] points = { clamp(x + gauss(random) * 1.5f, width), clamp(y + gauss(random) * 1.5f, height) };
        return new Stroke(points, 50 + random.nextInt(70));
    }

    /** A finger that rests on one point for `ms`. */
    static Stroke hold(float x, float y, long ms, int width, int height) {
        return new Stroke(new float[] { clamp(x, width), clamp(y, height) }, ms);
    }

    /** Rests for `ms`, so that the app takes the thing up, carries it to (x2, y2) and rests a moment before it lets go. Android
     *  moves a stroke at one speed: resting is a trembling as long as the way a finger makes in that time, too small to count as moving. */
    static Stroke drag(float x1, float y1, float x2, float y2, long ms, int width, int height) {
        float sx = clamp(x1, width), sy = clamp(y1, height), ex = clamp(x2, width), ey = clamp(y2, height);
        float way = (float) Math.hypot(ex - sx, ey - sy);
        float speed = Math.max(way, 60) / Math.max(500, Math.min(1_500, way)); // px per ms
        int before = Math.max(1, Math.round(ms * speed / (2 * TREMBLE))), after = Math.max(1, Math.round(250 * speed / (2 * TREMBLE)));
        float[] points = new float[(before + after) * 4 + 4];
        int at = tremble(points, 0, sx, sy, before, width);
        points[at++] = sx;
        points[at++] = sy;
        at = tremble(points, at, ex, ey, after, width);
        points[at++] = ex;
        points[at] = ey;
        return new Stroke(points, Math.round((way + (before + after) * 2 * TREMBLE) / speed));
    }

    /** Less than Android's own allowance for a finger that rests (8 dp). */
    static final float TREMBLE = 5;

    private static int tremble(float[] points, int at, float x, float y, int times, int width) {
        float side = x + TREMBLE > width - 1 ? -TREMBLE : TREMBLE;
        for (int i = 0; i < times; i++) {
            points[at++] = x;
            points[at++] = y;
            points[at++] = x + side;
            points[at++] = y;
        }
        return at;
    }

    /** Slow start, faster middle, slow end. */
    static float ease(float t) { return t * t * (3 - 2 * t); }

    private static float gauss(Random random) { return (float) Math.max(-2, Math.min(2, random.nextGaussian())) / 2f; }

    private static float clamp(float value, int size) { return Math.max(0, Math.min(size <= 0 ? value : size - 1, value)); }
}
