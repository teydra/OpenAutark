// Owns: knowing that a view's change has reached the screen – used when the bubble and the to-do button go off for a
// screenshot (UseBubble/TodoButton.prepareShot). Cause of the bubble in the picture (Mika, emulator API 34, 29.11.2026: the
// "Sending …" panel lay over the headline in 3 of 10 attachments): the old wait was one animation frame plus a fixed 32 ms
// after the view was set invisible, but a slow screen (the emulator's software GPU) needs longer from drawing to the screen,
// so Android's screenshot got the frame before. Now the wait is for the frame commit (ViewTreeObserver.registerFrameCommitCallback,
// Android 10+: the frame that no longer shows the view was rendered and handed on) plus SETTLE_MS for the composition; where
// no commit comes (nothing to draw, an older Android) COMMIT_LIMIT_MS ends it. A window added a moment ago hangs on the screen
// only from its first frame on, and an agent's step often adds the bubble right before the picture (Android 16 emulator, a lit
// lock screen, 22.12.2026: "overlays not hidden: bubble not attached"); it gets ENTER_LIMIT_MS to come, already see-through,
// then the same wait. A window picture (keep, Android 14+: the app's
// window alone, 20.12.2026) hides nothing and waits for no frame. Never: waits on the main thread (the callers do).
package com.teydralab.autark.android.phoneuse;

import android.os.Build;
import android.os.Handler;
import android.view.View;
import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

final class ShotHide implements View.OnAttachStateChangeListener {
    final BubbleCapture.Shot shot;
    private final ArrayList<View> watched = new ArrayList<>(2);
    private final IdentityHashMap<View, ShotWait.Entry> entering = new IdentityHashMap<>(2);
    private volatile String missing = "no answer";

    ShotHide(boolean explicit) { this(explicit, false); }

    /** keep: a window picture, which leaves the overlays out by itself – they stay on the screen. */
    ShotHide(boolean explicit, boolean keep) { shot = new BubbleCapture.Shot(explicit, keep); }

    @Override public void onViewAttachedToWindow(View view) {
        ShotWait.Entry entry = entering.remove(view);
        if (entry != null) entry.came();
    }
    @Override public void onViewDetachedFromWindow(View view) { missing = "an overlay went"; shot.cancel(); }

    void release() {
        for (View view : watched) view.removeOnAttachStateChangeListener(this);
        watched.clear();
        entering.clear();
    }

    /** After the frame that shows the change was rendered, this long until the screen has it (composition, two frames at 60 Hz). */
    static final long SETTLE_MS = 48;
    /** Only the recording path may continue without a commit. */
    static final long COMMIT_LIMIT_MS = 400;
    /** A window just added may take this long to its first frame. With the two waits above it stays inside the 1,000 ms
     *  UseService.capture gives both overlays. */
    static final long ENTER_LIMIT_MS = 500;

    /** Recording keeps its bounded best-effort wait. Screenshots use confirm below. */
    static void afterFrame(View view, Handler main, Runnable then) {
        if (view == null || !view.isAttachedToWindow()) { then.run(); return; }
        waitForFrame(view, main, then, () -> main.postDelayed(then, SETTLE_MS));
    }

    /** What kept the picture back, for the log and the AI: "no answer" while an overlay has not said anything. */
    String missing() { return missing; }

    /** A missing overlay needs no frame. A detached or uncommitted window cannot certify a screenshot. */
    void confirm(View view, Handler main, String name) {
        if (view == null) { shot.confirmed(); return; }
        watched.add(view);
        view.addOnAttachStateChangeListener(this);
        if (view.isAttachedToWindow()) { hidden(view, main, name); return; }
        missing = name + " not attached";
        ShotWait.Entry entry = new ShotWait.Entry(() -> main.post(() -> { // after the pass that attached it
            if (!shot.cancelled()) missing = "no answer";
            hidden(view, main, name);
        }), shot::cancel);
        entering.put(view, entry);
        main.postDelayed(entry::late, ENTER_LIMIT_MS);
    }

    private void hidden(View view, Handler main, String name) {
        // nothing changed on the screen, no frame to wait for: a window picture, or a bubble that does not show anyway (DarkCover)
        if (shot.keep || view.getVisibility() != View.VISIBLE) { shot.confirmed(); return; }
        waitForFrame(view, main, shot::confirmed, () -> { missing = name + " drew no frame"; shot.cancel(); });
    }

    private static void waitForFrame(View view, Handler main, Runnable then, Runnable timeout) {
        AtomicBoolean once = new AtomicBoolean();
        Runnable settle = () -> main.post(() -> { if (once.compareAndSet(false, true)) main.postDelayed(then, SETTLE_MS); });
        if (Build.VERSION.SDK_INT >= 29) {
            try { view.getViewTreeObserver().registerFrameCommitCallback(settle); }
            catch (RuntimeException unavailable) { /* the limit below ends the wait */ }
        }
        view.invalidate(); // a frame must be drawn for the commit to come
        main.postDelayed(() -> { if (once.compareAndSet(false, true)) timeout.run(); }, COMMIT_LIMIT_MS);
    }
}
