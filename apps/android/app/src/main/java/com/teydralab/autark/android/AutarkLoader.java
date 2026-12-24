// Owns: the one sign for "this is loading" in the app's own screens and over other apps (owner 24.12.2026: "remove the load icons
// from the app, on everything"): the Autark A, drawn by its own dot, which then hops into the middle. It is the page's loader
// (apps/desktop: shapes in src/shared/brand/loader.ts, movement in src/ui/styles/loader.css) as a View; the shapes and tables
// below are those, number for number, and apps/desktop/test/unit/shared/native-loader.test.ts fails when one side changes
// alone. The iPhone twin is AutarkLoader.swift. With the phone's animations off it is the whole logo, standing still. Each
// drawn frame asks for the next one, so out of sight, where nothing is drawn, it stops by itself.
// Never: a second loading sign beside it (no turning ProgressBar; a bar with a real percentage is none), or who shows it.
package com.teydralab.autark.android;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.os.SystemClock;
import android.view.View;

public final class AutarkLoader extends View {
    private static final long ROUND_MS = 2_800;
    // 46 units of the logo's 64 grid, from 9, 8.
    private static final Path LEFT = polygon("12 50, 28.5 12, 35.5 12, 32 20.5, 19.5 50");
    private static final Path RIGHT = polygon("35.1 12, 35.5 12, 52 50, 44.5 50, 32 20.5, 31.6 20.5");
    private static final float REST_X = 32f, REST_Y = 41.7f, DOT = 4.3f;
    private static final int SIGNAL = 0xFFFF4F00;

    // The movement. A row is "time value" or "time value x1 y1 x2 y2": the time in % of one round, and the cubic-bezier curve
    // to the next row (none: even). The values of ways are in % of the loader's box.
    private static final float[][] FADE = track("0 1, 76.786 1, 87.5 0, 100 0");
    /** The left leg shows from its foot up to the dot, the right one from the apex down to it. */
    private static final float[][] LEFT_CUT = track("0 91.304, 3.571 91.304 0.5 0 0.7 0.75, 23.571 16.522, 24.2 0, 100 0");
    private static final float[][] RIGHT_CUT = track("0 -100, 23.57 -100, 23.571 -83.478 0.3 0.25 0.5 1, 43.571 -8.696, 44.2 0, 100 0");
    private static final float[][] DOT_X = track("0 -35.326, 3.571 -35.326 0.5 0 0.7 0.75, 23.571 0 0.3 0.25 0.5 1, 43.571 35.326, 45.714 35.326, 60 0, 78.571 0, 92.857 -35.326, 100 -35.326");
    private static final float[][] DOT_Y = track("0 18.043, 3.571 18.043 0.5 0 0.7 0.75, 23.571 -56.739 0.3 0.25 0.5 1, 43.571 18.043, 45.714 18.043 0.33 0.67 0.67 1, 54.504 -11.583 0.33 0 0.67 0.33, 60 0, 78.571 0 0.33 0.67 0.67 1, 84.067 -11.583 0.33 0 0.67 0.33, 92.857 18.043, 100 18.043");
    private static final float[][] WIDE = track("0 1, 41.071 1 0.37 0 0.63 1, 45.714 1.14, 47.857 0.964, 52.857 0.92, 58.571 0.975, 60 1, 61.786 1.16, 63.571 1.118, 65.357 1.065, 68.929 1.015, 72.5 1, 75 1 0.37 0 0.63 1, 78.571 1.1, 80.714 0.97, 85.714 0.93, 91.429 0.975, 92.857 1, 94.643 1.12, 97.143 1.04, 100 1");
    private static final float[][] TALL = track("0 1, 41.071 1 0.37 0 0.63 1, 45.714 0.877, 47.857 1.037, 52.857 1.087, 58.571 1.025, 60 1, 61.786 0.862, 63.571 0.895, 65.357 0.939, 68.929 0.985, 72.5 1, 75 1 0.37 0 0.63 1, 78.571 0.909, 80.714 1.031, 85.714 1.075, 91.429 1.025, 92.857 1, 94.643 0.893, 97.143 0.962, 100 1");

    private final Paint ink = new Paint(Paint.ANTI_ALIAS_FLAG), signal = new Paint(Paint.ANTI_ALIAS_FLAG);
    private long start = SystemClock.uptimeMillis();

    /** `color`: the A's; the dot is always the logo's orange. The size comes from the layout params, a square. */
    public AutarkLoader(Context context, int color) {
        super(context);
        ink.setColor(color);
        signal.setColor(SIGNAL);
        setContentDescription("Loading");
    }

    /** It comes into sight: from the left foot again. */
    @Override public void onVisibilityAggregated(boolean visible) {
        super.onVisibilityAggregated(visible);
        if (!visible) return;
        start = SystemClock.uptimeMillis();
        invalidate();
    }

    @Override protected void onDraw(Canvas canvas) {
        boolean moves = ValueAnimator.areAnimatorsEnabled();
        float time = (SystemClock.uptimeMillis() - start) % ROUND_MS * 100f / ROUND_MS;
        // Half a unit of air around the 46: at a foot the dot reaches 0.3 below them, and a view is cut at its edge.
        float side = Math.min(getWidth(), getHeight()), scale = side / 47f;
        canvas.save();
        canvas.translate((getWidth() - side) / 2f, (getHeight() - side) / 2f);
        canvas.scale(scale, scale);
        canvas.translate(-8.5f, -7.5f);
        float opacity = moves ? value(FADE, time) : 1f;
        if (opacity > 0f) {
            int layer = opacity < 1f ? canvas.saveLayerAlpha(8f, 7f, 56f, 55f, Math.round(255 * opacity)) : canvas.save();
            leg(canvas, LEFT, moves ? 8f + 0.46f * value(LEFT_CUT, time) : 7f, 55f);
            leg(canvas, RIGHT, 7f, moves ? 54f + 0.46f * value(RIGHT_CUT, time) : 55f);
            canvas.restoreToCount(layer);
        }
        // Squash and stretch go from the dot's bottom.
        float x = REST_X + (moves ? 0.46f * value(DOT_X, time) : 0f), bottom = REST_Y + (moves ? 0.46f * value(DOT_Y, time) : 0f) + DOT;
        float wide = DOT * (moves ? value(WIDE, time) : 1f), tall = 2 * DOT * (moves ? value(TALL, time) : 1f);
        canvas.drawOval(x - wide, bottom - tall, x + wide, bottom, signal);
        canvas.restore();
        if (moves) postInvalidateOnAnimation();
    }

    private void leg(Canvas canvas, Path leg, float from, float to) {
        if (to <= from) return;
        canvas.save();
        canvas.clipRect(8f, from, 56f, to);
        canvas.drawPath(leg, ink);
        canvas.restore();
    }

    private static float value(float[][] track, float time) {
        int next = 1;
        while (next < track.length - 1 && track[next][0] <= time) next++;
        float[] from = track[next - 1], to = track[next];
        float even = (time - from[0]) / (to[0] - from[0]);
        return from[1] + (to[1] - from[1]) * (from.length == 6 ? curve(from[2], from[3], from[4], from[5], even) : even);
    }

    /** CSS cubic-bezier: the curve's y where its x is `share` (x only grows, so halving finds it). */
    private static float curve(float x1, float y1, float x2, float y2, float share) {
        float low = 0f, high = 1f;
        for (int i = 0; i < 20; i++) {
            float middle = (low + high) / 2;
            if (along(x1, x2, middle) < share) low = middle; else high = middle;
        }
        return along(y1, y2, (low + high) / 2);
    }

    private static float along(float a, float b, float t) {
        return 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
    }

    private static float[][] track(String text) {
        String[] rows = text.split(", ");
        float[][] track = new float[rows.length][];
        for (int i = 0; i < rows.length; i++) {
            String[] numbers = rows[i].split(" ");
            track[i] = new float[numbers.length];
            for (int k = 0; k < numbers.length; k++) track[i][k] = Float.parseFloat(numbers[k]);
        }
        return track;
    }

    private static Path polygon(String text) {
        Path path = new Path();
        for (float[] point : track(text)) {
            if (path.isEmpty()) path.moveTo(point[0], point[1]); else path.lineTo(point[0], point[1]);
        }
        path.close();
        return path;
    }
}
