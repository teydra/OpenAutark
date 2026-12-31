// Owns: the black window over the whole phone while the AI works on it and nobody is meant to see it (2.1.98, 22.12.2026): the
// display is on, because Android draws apps only then, but at its lowest light and black, so the phone lies there dark. Pages
// below go on as usual; the AI's own touches pass through it (passThrough), a real finger does not: `touched` hears it, also
// while the AI's gesture runs. From Android 13 on the cover opens only a few pixels then, where the gesture's strokes begin:
// Android asks what lies under a finger only as it comes down, so the stroke goes on below, and any other finger meets the
// cover. Before that the whole cover lets touches through, and Android only tells it that a finger came down: the phone locks
// then too, but that first touch can reach the page below. The same holds for `starts` null: while ADB's touches pass, and for
// a stored input, whose places nobody may read from the openings (Android lists them to ADB).
// Android takes a moment to let touches through, so one that lands on the cover meanwhile is the AI's own: `landed` counts them,
// so the step knows that the page below got nothing, and they count as nobody's finger. Relock decides when the cover is up.
// The window is a frame of the control add-on: only one of those shows on the lock screen, and Android trusts it with touches below it.
// Never: takes the focus, or stays when the display went off.
package com.teydralab.autark.android.phoneuse;

import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Region;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.WindowManager;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

final class DarkCover implements Overlay.Framed {
    private static final long WAIT_MS = 1_000, SETTLE_MS = 80, SETTLE_MOST_MS = 640, FRAME_MS = 17;
    private static final int ALL = 1 << 14; // more than any screen

    private final Handler main;
    private final Runnable touched;
    private volatile int shown; // the frame, 0: none
    /** The AI's own gesture runs. */
    private volatile boolean passing;
    /** A real finger came down since the cover went up. */
    private volatile boolean fingered;
    /** So many of its touches landed here instead of below. */
    private volatile int landed;
    /** How long this phone takes from the changed window to touches that pass; longer after each one that landed here. */
    private volatile long settle = SETTLE_MS;
    private WindowManager.LayoutParams at;
    private Region touchable; // null: the whole cover

    DarkCover(Handler main, Runnable touched) {
        this.main = main;
        this.touched = touched;
    }

    boolean up() { return shown != 0; }

    /** The main thread. False when Android refused the window: then nothing is dark. */
    boolean show() {
        if (shown != 0) return true;
        at = new WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, // the add-on makes it its own
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                        | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
                        | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH,
                PixelFormat.OPAQUE);
        at.gravity = Gravity.TOP | Gravity.START;
        at.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_OFF;
        if (Build.VERSION.SDK_INT >= 30) { // over the bars and the camera's cutout too
            at.setFitInsetsTypes(0);
            at.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        } else if (Build.VERSION.SDK_INT >= 28) at.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        touchable = null;
        passing = false;
        fingered = false;
        int frame = Overlay.frame(this);
        if (!Overlay.place(frame, at, Color.BLACK, null)) { Overlay.unframe(frame); return false; }
        shown = frame;
        return true;
    }

    /** A finger anywhere ends the AI's work. */
    @Override public void touch(MotionEvent event) {
        CoverTouch.Whose whose = CoverTouch.whose(event.getActionMasked(), event.getDeviceId(), passing);
        if (whose == CoverTouch.Whose.MINE) landed++;
        else if (whose == CoverTouch.Whose.FINGER) {
            fingered = true;
            if (passing) change(false, () -> open(false, null)); // the next finger meets the cover everywhere
            touched.run();
        }
    }

    @Override public void stands(int width, int height, IBinder token) { } // its color is all it shows
    @Override public void key(KeyEvent event) { }

    /** The main thread. */
    void end() {
        int black = shown;
        shown = 0;
        if (black != 0) Overlay.unframe(black);
    }

    /** While the AI's own gesture runs, it passes through (a step's thread; on: returns once applied). `starts`: x, y where each
     *  of its strokes begins; null when this app does not know them or they are a secret. */
    void passThrough(boolean on, float[] starts) {
        if (on) landed = 0;
        change(on, () -> open(on, starts));
    }

    /** The main thread, before the window is updated. */
    private void open(boolean on, float[] starts) {
        passing = on;
        boolean spots = on && starts != null && Build.VERSION.SDK_INT >= 33;
        touchable = spots ? allBut(starts) : null;
        if (on && !spots) at.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
        else at.flags &= ~WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
    }

    /** The whole cover without a small opening at each start. */
    private Region allBut(float[] starts) {
        Region rest = new Region(0, 0, ALL, ALL); // the cover begins in the screen's corner
        for (int i = 0; i + 1 < starts.length; i += 2) {
            int[] spot = CoverTouch.opening(starts[i], starts[i + 1]);
            rest.op(spot[0], spot[1], spot[2], spot[3], Region.Op.DIFFERENCE);
        }
        return rest;
    }

    /** Somebody touched the phone since this cover went up, so it is locking or locked (any thread). */
    boolean fingered() { return fingered; }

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
            if (shown == 0) { applied.countDown(); return; }
            flags.run();
            if (!Overlay.place(shown, at, Color.BLACK, touchable)) { applied.countDown(); return; }
            main.postDelayed(applied::countDown, FRAME_MS + settle);
        });
        if (wait) await(applied, WAIT_MS);
    }

    private static void await(CountDownLatch done, long ms) {
        try { done.await(ms, TimeUnit.MILLISECONDS); } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
    }
}
