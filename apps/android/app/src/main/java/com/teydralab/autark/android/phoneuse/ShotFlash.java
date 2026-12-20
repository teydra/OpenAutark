// Owns: the short light over the whole screen once the bubble took a picture of the page for the person – the screenshot
// button, Send and the dot's hold (Stanislaus, 18.12.2026: like Android's own, weaker and faster). Its window takes no touch
// and no focus, carries the id autark_flash, so a capture right after it knows it (UseService.knownCover), and goes at once when
// the next capture begins (TodoButton.prepareShot). With animations switched off in Android there is no flash.
// Never: shows for the AI's own screenshots or before the picture was taken, or outlives LIMIT_MS.
package com.teydralab.autark.android.phoneuse;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.Handler;
import android.view.View;
import android.view.WindowManager;
import com.teydralab.autark.android.R;

final class ShotFlash {
    // 20.12.2026 "a weak, short white flash" – and the bubble no longer goes off for the picture (UseService.alone).
    private static final float LIGHT = 0.3f;
    private static final long FADE_MS = 140;
    /** A fade Android never drew (the screen went off) must not leave its window behind. */
    private static final long LIMIT_MS = 1_000;

    private final Context context;
    private final WindowManager windows;
    private final Handler main;
    private View shown;
    private final Runnable limit = this::end;

    ShotFlash(Context context, WindowManager windows, Handler main) {
        this.context = context;
        this.windows = windows;
        this.main = main;
    }

    /** The main thread, after the picture was taken. */
    void show() {
        end();
        if (!ValueAnimator.areAnimatorsEnabled()) return;
        View light = new View(context);
        light.setId(R.id.autark_flash);
        light.setBackgroundColor(Color.WHITE);
        light.setAlpha(LIGHT);
        WindowManager.LayoutParams at = new WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                        | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                PixelFormat.TRANSLUCENT);
        TodoButton.inScreen(at);
        try { windows.addView(light, at); } catch (RuntimeException refused) { return; } // the picture is there without it
        shown = light;
        light.animate().alpha(0f).setDuration(FADE_MS).withEndAction(() -> { if (shown == light) end(); });
        main.postDelayed(limit, LIMIT_MS);
    }

    /** Off the screen now (the main thread). */
    void end() {
        main.removeCallbacks(limit);
        View light = shown;
        shown = null;
        if (light == null) return;
        light.animate().cancel();
        try { windows.removeViewImmediate(light); } catch (RuntimeException ignored) { /* already gone */ }
    }
}
