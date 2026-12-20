// Owns: the live waves of a dictation take in the bubble's send row (owner 19.12.2026: one must see that it hears) – how loud
// it was in the last moments, the newest at the right beside the mic. They follow the take's own microphone, so a take that
// hears nothing shows a flat line. Never: takes a touch, changes the row's height, or runs on after the take.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.view.View;

final class TakeWaves extends View {
    /** The take that records now. */
    interface Take {
        /** 0 to 1; below 0 once it records no more. */
        float level();
    }

    private static final long STEP_MS = 60;
    private static final float BAR_DP = 2.5f, GAP_DP = 2f;

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float density;
    private final float[] heights = new float[48];
    private Take take;
    private final Runnable step = this::step;

    TakeWaves(Context context, int color) {
        super(context);
        density = context.getResources().getDisplayMetrics().density;
        paint.setColor(color);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    /** Shows `next` until it ends (main thread). */
    void follow(Take next) {
        take = next;
        java.util.Arrays.fill(heights, 0);
        removeCallbacks(step);
        step();
    }

    @Override protected void onAttachedToWindow() { // the panel moved to another window meanwhile: its callbacks stayed behind
        super.onAttachedToWindow();
        removeCallbacks(step);
        if (take != null) post(step);
    }

    private void step() {
        if (take == null) return;
        float level = take.level();
        if (level < 0) take = null;
        else {
            System.arraycopy(heights, 1, heights, 0, heights.length - 1);
            heights[heights.length - 1] = height(level);
            postDelayed(step, STEP_MS);
        }
        invalidate();
    }

    /** Speech close to the phone is about 0.02 to 0.2 of full scale: the root makes the quiet end visible. */
    static float height(float level) { return Math.min(1f, (float) Math.sqrt(Math.max(0f, level) * 6)); }

    @Override protected void onDraw(Canvas canvas) {
        if (take == null) return;
        float bar = BAR_DP * density, pitch = bar + GAP_DP * density, middle = getHeight() / 2f, most = getHeight() * 0.62f;
        float x = getWidth() - pitch;
        for (int i = heights.length - 1; i >= 0 && x >= 0; i--, x -= pitch) {
            float half = Math.max(bar, heights[i] * most) / 2;
            canvas.drawRoundRect(x, middle - half, x + bar, middle + half, bar / 2, bar / 2, paint);
        }
    }
}
