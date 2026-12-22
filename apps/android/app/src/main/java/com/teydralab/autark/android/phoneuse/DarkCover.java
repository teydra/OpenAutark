// Owns: the black window over the whole phone while the AI works on it and nobody is meant to see it (2.1.98, 22.12.2026): the
// display is on, because Android draws apps only then, but at its lowest light and black, so the phone lies there dark. Pages
// below go on as usual; the AI's own touches pass through it (passThrough), a real finger does not: `touched` hears it.
// Android takes a moment to let touches through, so one that lands on the cover meanwhile is the AI's own: `landed` counts them,
// so the step knows that the page below got nothing, and they count as nobody's finger. Relock decides when the cover is up.
// Never: takes the focus, or stays when the display went off.
package com.teydralab.autark.android.phoneuse;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.Handler;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import com.teydralab.autark.android.R;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

final class DarkCover {
    private static final long WAIT_MS = 1_000, SETTLE_MS = 80, SETTLE_MOST_MS = 640;

    private final Context context;
    private final WindowManager windows;
    private final Handler main;
    private final Runnable touched;
    private volatile View shown;
    /** The AI's own gesture runs. */
    private volatile boolean passing;
    /** So many of its touches landed here instead of below. */
    private volatile int landed;
    /** How long this phone takes from the changed window to touches that pass; longer after each one that landed here. */
    private volatile long settle = SETTLE_MS;
    private WindowManager.LayoutParams at;

    DarkCover(Context context, Handler main, Runnable touched) {
        this.context = context;
        this.windows = context.getSystemService(WindowManager.class);
        this.main = main;
        this.touched = touched;
    }

    boolean up() { return shown != null; }

    /** The main thread. False when Android refused the window: then nothing is dark. */
    @SuppressLint("ClickableViewAccessibility") // no button: a finger anywhere ends the AI's work
    boolean show() {
        if (shown != null) return true;
        View black = new View(context);
        black.setId(R.id.autark_cover);
        black.setBackgroundColor(Color.BLACK);
        black.setOnTouchListener((view, event) -> {
            int action = event.getActionMasked();
            if (action != MotionEvent.ACTION_DOWN && action != MotionEvent.ACTION_POINTER_DOWN) return true;
            if (!passing) touched.run();
            else if (event.getDeviceId() <= 0) landed++; // Android gives a service's gesture no device; a real finger has one
            return true;
        });
        at = new WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                        | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                PixelFormat.OPAQUE);
        at.gravity = Gravity.TOP | Gravity.START;
        at.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_OFF;
        if (Build.VERSION.SDK_INT >= 30) { // over the bars and the camera's cutout too
            at.setFitInsetsTypes(0);
            at.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        } else if (Build.VERSION.SDK_INT >= 28) at.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        try { windows.addView(black, at); } catch (RuntimeException refused) { return false; }
        shown = black;
        return true;
    }

    /** The main thread. */
    void end() {
        View black = shown;
        shown = null;
        if (black == null) return;
        try { windows.removeViewImmediate(black); } catch (RuntimeException ignored) { /* already gone */ }
    }

    /** While the AI's own gesture runs, touches pass through (a step's thread; on: returns once applied). */
    void passThrough(boolean on) {
        if (on) {
            landed = 0;
            passing = true;
        }
        change(on, () -> {
            if (on) at.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
            else {
                at.flags &= ~WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
                passing = false;
            }
        });
    }

    /** So many touches of the gesture that just ended landed on the cover: the page below got none of these (a step's thread). */
    int landed() {
        CountDownLatch read = new CountDownLatch(1);
        main.post(read::countDown); // its touches are heard on the main thread: none is still on its way there
        await(read, WAIT_MS);
        return landed;
    }

    /** Touches need longer to pass on this phone; waits that long, then counts anew (a step's thread, between passThrough on and off). */
    void slower() {
        settle = Math.min(SETTLE_MOST_MS, settle * 2);
        SystemClock.sleep(settle);
        landed = 0;
    }

    /** Clear for the length of one picture, still at the lowest light (below Android 14, which gives no picture of a window
     *  under another; a step's thread; on: returns once applied). */
    void clear(boolean on) {
        change(on, () -> {
            at.format = on ? PixelFormat.TRANSLUCENT : PixelFormat.OPAQUE;
            at.alpha = on ? 0f : 1f;
        });
    }

    private void change(boolean wait, Runnable flags) {
        CountDownLatch applied = new CountDownLatch(1);
        main.post(() -> {
            View black = shown;
            if (black == null) { passing = false; applied.countDown(); return; }
            flags.run();
            try { windows.updateViewLayout(black, at); } catch (RuntimeException gone) { applied.countDown(); return; }
            black.postOnAnimation(() -> main.postDelayed(applied::countDown, settle));
        });
        if (wait) await(applied, WAIT_MS);
    }

    private static void await(CountDownLatch done, long ms) {
        try { done.await(ms, TimeUnit.MILLISECONDS); } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
    }
}
