// Owns: the answer one sees when the bubble heard "Hey Autark" (owner 19.12.2026: something must happen on the screen) –
// orange light and rings running out from the bubble while its panel opens and records. Like ShotFlash its window takes no touch
// and no focus, carries the id autark_flash, so a capture knows it (UseService.knownCover), and goes at once when one begins
// (TodoButton.prepareShot). With animations switched off in Android there is none: the panel with its waves is the answer.
// Never: shows before the words were heard, holds up the recording, or outlives LIMIT_MS.
package com.teydralab.autark.android.phoneuse;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.RadialGradient;
import android.graphics.Shader;
import android.os.Handler;
import android.view.View;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import com.teydralab.autark.android.R;

final class WakeGlow {
    private static final long RUN_MS = 900;
    /** An animation Android never drew (the screen went off) must not leave its window behind. */
    private static final long LIMIT_MS = 1_500;
    private static final int RINGS = 3;
    private static final float REACH_DP = 190;

    private final Context context;
    private final WindowManager windows;
    private final Handler main;
    private final int color;
    private View shown;
    private ValueAnimator run;
    private final Runnable limit = this::end;

    WakeGlow(Context context, WindowManager windows, Handler main, int color) {
        this.context = context;
        this.windows = windows;
        this.main = main;
        this.color = color;
    }

    /** From the middle of `from`, which is on the screen now (main thread). */
    void show(View from) {
        int[] at = new int[2];
        from.getLocationOnScreen(at);
        show(at[0] + from.getWidth() / 2f, at[1] + from.getHeight() / 2f);
    }

    /** From this place on the screen: the bubble's own, while it is not there (yet). */
    void show(float x, float y) {
        end();
        if (!ValueAnimator.areAnimatorsEnabled()) return;
        Light light = new Light(x, y);
        light.setId(R.id.autark_flash);
        WindowManager.LayoutParams where = new WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                        | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                PixelFormat.TRANSLUCENT);
        TodoButton.inScreen(where);
        try { windows.addView(light, where); } catch (RuntimeException refused) { return; } // the panel opens without it
        shown = light;
        run = ValueAnimator.ofFloat(0f, 1f);
        run.setDuration(RUN_MS);
        run.setInterpolator(new DecelerateInterpolator(1.4f));
        run.addUpdateListener((now) -> {
            light.part = (float) now.getAnimatedValue();
            light.invalidate();
            if (light.part >= 1f) main.post(() -> { if (shown == light) end(); });
        });
        run.start();
        main.postDelayed(limit, LIMIT_MS);
    }

    /** Off the screen now (the main thread). */
    void end() {
        main.removeCallbacks(limit);
        if (run != null) run.cancel();
        run = null;
        View light = shown;
        shown = null;
        if (light == null) return;
        try { windows.removeViewImmediate(light); } catch (RuntimeException ignored) { /* already gone */ }
    }

    private final class Light extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint glow = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final float reach = REACH_DP * context.getResources().getDisplayMetrics().density;
        private final float x, y;
        private float part;

        Light(float x, float y) {
            super(context);
            this.x = x;
            this.y = y;
            paint.setStyle(Paint.Style.STROKE);
            glow.setShader(new RadialGradient(0, 0, reach, Color.argb(150, Color.red(color), Color.green(color), Color.blue(color)), Color.TRANSPARENT, Shader.TileMode.CLAMP));
        }

        @Override protected void onDraw(Canvas canvas) {
            int[] own = new int[2];
            getLocationOnScreen(own);
            canvas.translate(x - own[0], y - own[1]);
            glow.setAlpha(Math.round(255 * (1 - part)));
            canvas.drawCircle(0, 0, reach * (0.35f + 0.65f * part), glow);
            for (int i = 0; i < RINGS; i++) {
                float ring = part * (1 + 0.28f * (RINGS - 1)) - 0.28f * i; // one after the other
                if (ring <= 0 || ring >= 1) continue;
                paint.setColor(color);
                paint.setAlpha(Math.round(230 * (1 - ring)));
                paint.setStrokeWidth(reach * 0.03f * (1 - 0.6f * ring));
                canvas.drawCircle(0, 0, reach * (0.1f + 0.9f * ring), paint);
            }
        }
    }
}
