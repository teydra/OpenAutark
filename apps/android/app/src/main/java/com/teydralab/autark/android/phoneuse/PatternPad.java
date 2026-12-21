// Owns: the pad a lock pattern is drawn on while an input recording runs on the lock screen (owner 21.12.2026, task 2.1.74:
// the S23's keyguard gave no readable dots – "no readable dots (dotsFrom: none)" – so the dots are read from his finger here
// instead). A transparent window over exactly the pattern view's bounds, up only on the lock screen while the take records
// (RecordWatch decides, place/hide): at rest it draws nothing, so the real dots show through; while the finger is down a thin
// trail and a small ring on each dot it reached, gone at finger up. At finger up the pad leaves, and its try is replayed on
// the real view (dispatchGesture) straight through the dots' centres (PatternGrid.replay) – or, when no dot was reached, as
// the finger went, so a plain tap still lands. Where the dots are: the view's own cells, else one picture of the view taken
// as the pad comes up (the only picture taken while locked; it helps on keyguards without FLAG_SECURE – since Android 12 the
// bouncer is secure on user builds, so on the S23 it comes back black), else the lattice the finger's own path fits
// (PatternFit: he draws over the real dots), else AOSP's formula (PatternGrid). Rings show only on a grid that was read.
// Never: a point, a dot or the picture kept, logged or sent – the picture is a luminance array in memory that goes once read;
// FLAG_SECURE from the first touch or the picture's result on (not before: a secure window would black out that picture).
package com.teydralab.autark.android.phoneuse;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.annotation.TargetApi;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorSpace;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.hardware.HardwareBuffer;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.Display;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.function.BooleanSupplier;

final class PatternPad {
    /** What the pad tells the watch, on the main thread. */
    interface Listener {
        /** The pad came up for the first time in this recording. */
        void shown();
        /** The finger lifted: its try is replayed next, the lock screen still shows. */
        void lifted();
        /**
         * A try's replay ended: the dots it went through in order (none: the finger's own path was replayed), the grid
         * (PatternGrid shares), its source (PatternGrid.from), the touch-down and the replay's end (System.nanoTime's clock).
         * `whole`: the replay reached the view to its end (onCompleted); false when Android cancelled it (a real finger came
         * down) or it was never sent – then the keyguard never checked these dots (review of PR 910, F1).
         */
        void drawn(List<Integer> dots, float[] grid, String from, long firstNs, long endNs, boolean whole);
    }

    /** From finger up to the replay (ms): the pad's window is gone from the input by then. */
    static final long LIFT_MS = 120;
    /** After a replay the pad stays down this long (ms), so the keyguard can answer the try before it comes back. */
    static final long REST_MS = 300;
    /** The picture is taken once the bounds stood still for this many places in a row. */
    private static final int STILL_PLACES = 2;
    /** The finger's own path is replayed through at most this many points. */
    private static final int RAW_POINTS = 200, MAX_POINTS = 20_000;
    /** AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT: too soon after another picture, worth one more try. */
    private static final int SHOT_TOO_SOON = 3;

    private enum State { HIDDEN, IDLE, DRAWING, REPLAYING }

    private final AccessibilityService service;
    private final WindowManager windows;
    private final Listener listener;
    private final BooleanSupplier locked;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService work = Executors.newSingleThreadExecutor();

    // main thread only
    private State state = State.HIDDEN;
    private Surface surface;
    private WindowManager.LayoutParams params;
    private int[] box;
    private float[] cells, screenGrid;
    private int still, shotRound, shotTries;
    private boolean secure, shotAsked, told, closed;
    private float[] xs = new float[256], ys = new float[256];
    private int n;
    private long downMs;
    private List<Integer> reached = new ArrayList<>();

    /** `locked`: whether the keyguard still shows – a replay after a fingerprint or face unlock is not sent. */
    PatternPad(AccessibilityService service, BooleanSupplier locked, Listener listener) {
        this.service = service;
        this.windows = service.getSystemService(WindowManager.class);
        this.locked = locked;
        this.listener = listener;
    }

    /**
     * Up over the pattern view's screen bounds {left, top, right, bottom} (or moved there while they settle), with the view's
     * own grid when its cells gave one (else null). Ignored while a finger draws or a try is replayed. Any thread.
     */
    void place(int[] bounds, float[] cellsGrid) {
        int[] at = bounds.clone();
        float[] own = cellsGrid == null ? null : cellsGrid.clone();
        main.post(() -> placeNow(at, own));
    }

    /** Down (Pause, the unlock, the end of the take); a try being replayed still ends. Any thread. */
    void hide() { main.post(this::hideNow); }

    /** Down for good. Any thread. */
    void close() {
        main.post(() -> {
            closed = true;
            hideNow();
            work.shutdownNow();
        });
    }

    private void placeNow(int[] at, float[] own) {
        if (closed || state == State.DRAWING || state == State.REPLAYING) return;
        if (at[2] - at[0] < 30 || at[3] - at[1] < 30) { hideNow(); return; }
        boolean moved = box == null || !Arrays.equals(box, at);
        if (moved) {
            still = 0;
            if (!secure) { screenGrid = null; shotRound++; shotAsked = false; } // a picture of other bounds is no use
        } else {
            still++;
        }
        box = at;
        cells = own;
        if (state == State.HIDDEN) {
            if (!add()) return;
            state = State.IDLE;
            if (!told) { told = true; listener.shown(); }
        } else if (moved) {
            fit();
            // review of PR 910, F3: a window that could not be moved is removed, never forgotten while still attached
            try { windows.updateViewLayout(surface, params); } catch (RuntimeException gone) { remove(); state = State.HIDDEN; return; }
        }
        if (Build.VERSION.SDK_INT >= 30 && !secure && !shotAsked && still >= STILL_PLACES && !PatternGrid.sound(cells)) shoot();
    }

    private boolean add() {
        Context context = service;
        surface = new Surface(context);
        params = new WindowManager.LayoutParams(1, 1, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
                        | (secure ? WindowManager.LayoutParams.FLAG_SECURE : 0),
                PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.LEFT;
        params.setTitle("Autark pattern pad");
        inScreen(params);
        fit();
        try { windows.addView(surface, params); return true; }
        catch (RuntimeException refused) { surface = null; return false; }
    }

    /** The window exactly on the view's box: screen coordinates, no insets, cutout or not. */
    private void fit() {
        params.x = box[0];
        params.y = box[1];
        params.width = box[2] - box[0];
        params.height = box[3] - box[1];
    }

    private static void inScreen(WindowManager.LayoutParams at) {
        if (Build.VERSION.SDK_INT >= 30) {
            at.setFitInsetsTypes(0);
            at.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        } else if (Build.VERSION.SDK_INT >= 28) {
            at.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
    }

    private void hideNow() {
        if (state == State.REPLAYING) return; // its window is gone already; it ends as HIDDEN by itself
        remove();
        forget();
        state = State.HIDDEN;
    }

    /** The finger's path goes, its coordinates too (review of PR 910, N3): nothing of it stays in memory. */
    private void forget() {
        n = 0;
        Arrays.fill(xs, 0f);
        Arrays.fill(ys, 0f);
        reached = new ArrayList<>();
    }

    private void remove() {
        if (surface == null) return;
        try { windows.removeViewImmediate(surface); } catch (RuntimeException gone) { /* already gone */ }
        surface = null;
    }

    /** From now on out of screenshots and screen recordings: the trail shows the pattern. */
    private void secure() {
        if (secure) return;
        secure = true;
        shotRound++; // a picture still on its way is ignored
        if (surface == null || params == null) return;
        params.flags |= WindowManager.LayoutParams.FLAG_SECURE;
        try { windows.updateViewLayout(surface, params); } catch (RuntimeException gone) { /* re-added secure */ }
    }

    // ------------------------------------------------------------------ the picture

    /**
     * One picture of the screen, cut to the pattern view, scaled to PatternGrid.SHOT_WIDTH, turned into luminance in memory
     * and searched for the nine dots (PatternGrid.find); every buffer goes at once. This is the only path that may take a
     * picture while the phone is locked: ShotFail.LOCKED stays for every other caller (the AI's screenshots and screen reads).
     * Below API 30, on a failure or a black picture the grid comes from the formula.
     */
    @TargetApi(30)
    private void shoot() {
        if (box == null) return;
        shotAsked = true;
        int round = shotRound;
        int[] at = box.clone();
        Rect display = windows.getCurrentWindowMetrics().getBounds();
        try {
            service.takeScreenshot(Display.DEFAULT_DISPLAY, command -> {
                try { work.execute(command); } catch (RejectedExecutionException closedPad) { /* the pad went */ }
            }, new AccessibilityService.TakeScreenshotCallback() {
                @Override public void onSuccess(AccessibilityService.ScreenshotResult result) {
                    float[] found = null;
                    try (HardwareBuffer buffer = result.getHardwareBuffer()) {
                        found = analyse(buffer, result.getColorSpace(), at, display.width(), display.height());
                    } catch (RuntimeException unreadable) {
                        found = null;
                    }
                    float[] grid = found;
                    main.post(() -> shot(round, grid, false));
                }
                @Override public void onFailure(int code) { main.post(() -> shot(round, null, code == SHOT_TOO_SOON)); }
            });
        } catch (RuntimeException refused) {
            shot(round, null, false);
        }
    }

    private void shot(int round, float[] grid, boolean again) {
        if (closed || round != shotRound) return; // a touch came first, or the view moved: not this picture's
        if (again && ++shotTries < 3) { shotAsked = false; return; } // the next place asks once more
        screenGrid = PatternGrid.sound(grid) ? grid : null;
        secure();
    }

    @TargetApi(30)
    private static float[] analyse(HardwareBuffer buffer, ColorSpace space, int[] at, int screenW, int screenH) {
        Bitmap hardware = Bitmap.wrapHardwareBuffer(buffer, space);
        if (hardware == null || screenW <= 0 || screenH <= 0) return null;
        Bitmap soft = null, crop = null, small = null;
        try {
            soft = hardware.copy(Bitmap.Config.ARGB_8888, false);
            if (soft == null) return null;
            float sx = soft.getWidth() / (float) screenW, sy = soft.getHeight() / (float) screenH;
            int left = clamp(Math.round(at[0] * sx), soft.getWidth()), top = clamp(Math.round(at[1] * sy), soft.getHeight());
            int right = clamp(Math.round(at[2] * sx), soft.getWidth()), bottom = clamp(Math.round(at[3] * sy), soft.getHeight());
            if (right - left < 30 || bottom - top < 30) return null;
            crop = Bitmap.createBitmap(soft, left, top, right - left, bottom - top);
            int w = PatternGrid.SHOT_WIDTH, h = Math.max(1, Math.round(w * (bottom - top) / (float) (right - left)));
            small = Bitmap.createScaledBitmap(crop, w, h, true);
            int[] argb = new int[w * h];
            small.getPixels(argb, 0, w, 0, 0, w, h);
            int[] lum = PatternGrid.luminance(argb);
            Arrays.fill(argb, 0);
            float[] found = PatternGrid.find(lum, w, h);
            Arrays.fill(lum, 0);
            return found;
        } finally {
            if (small != null && small != crop) small.recycle();
            if (crop != null && crop != soft) crop.recycle();
            if (soft != null) soft.recycle();
            hardware.recycle();
        }
    }

    private static int clamp(int value, int size) { return Math.max(0, Math.min(size, value)); }

    // ------------------------------------------------------------------ the finger

    private float[] grid() { return PatternGrid.pick(cells, screenGrid); }

    /** The grid was read (the view's cells or its picture), not guessed: only then are rings drawn while the finger moves. */
    private boolean read() { return PatternGrid.sound(cells) || PatternGrid.sound(screenGrid); }

    private void down(MotionEvent event) {
        state = State.DRAWING;
        secure();
        downMs = event.getDownTime();
        n = 0;
        reached = new ArrayList<>();
        point(event.getX(), event.getY());
    }

    private void moved(MotionEvent event) {
        for (int i = 0; i < event.getHistorySize(); i++) point(event.getHistoricalX(0, i), event.getHistoricalY(0, i));
        point(event.getX(), event.getY());
        if (read()) reached = PatternGrid.dots(xs, ys, n, grid(), box[2] - box[0], box[3] - box[1]);
    }

    private void point(float x, float y) {
        if (n >= MAX_POINTS) return;
        if (n == xs.length) { xs = Arrays.copyOf(xs, 2 * n); ys = Arrays.copyOf(ys, 2 * n); }
        xs[n] = x;
        ys[n] = y;
        n++;
    }

    /**
     * Finger up: the pad leaves, then the try is replayed on the real view. Without a grid that was read, the lattice his
     * path fits ("fit") stands in for the formula; a wrong one only makes a try that does not unlock, which is not kept.
     */
    private void lifted(MotionEvent event) {
        moved(event);
        float w = box[2] - box[0], h = box[3] - box[1];
        String source = PatternGrid.from(cells, screenGrid);
        PatternFit.Fit fit = "layout".equals(source) ? PatternFit.fit(xs, ys, n, w, h) : null;
        float[] grid = fit != null ? fit.grid : grid();
        String from = fit != null ? "fit" : source;
        List<Integer> got = fit != null ? fit.dots : PatternGrid.dots(xs, ys, n, grid, w, h);
        Path path = new Path();
        long ms;
        if (!got.isEmpty()) {
            PatternGrid.Replay replay = PatternGrid.replay(got, grid, box);
            path.moveTo(replay.x[0], replay.y[0]);
            for (int i = 1; i < replay.x.length; i++) path.lineTo(replay.x[i], replay.y[i]);
            ms = replay.ms;
        } else {
            int step = Math.max(1, (n + RAW_POINTS - 1) / RAW_POINTS);
            path.moveTo(box[0] + xs[0], box[1] + ys[0]);
            for (int i = step; i < n; i += step) path.lineTo(box[0] + xs[i], box[1] + ys[i]);
            if (n > 1 && (n - 1) % step != 0) path.lineTo(box[0] + xs[n - 1], box[1] + ys[n - 1]);
            ms = event.getEventTime() - downMs;
        }
        long duration = Math.max(1, Math.min(ms, GestureDescription.getMaxGestureDuration()));
        long firstNs = downMs * PatternDots.MS;
        state = State.REPLAYING;
        forget();
        remove();
        listener.lifted();
        main.postDelayed(() -> replay(path, duration, got, grid, from, firstNs), LIFT_MS);
    }

    private void replay(Path path, long duration, List<Integer> got, float[] grid, String from, long firstNs) {
        if (closed) { state = State.HIDDEN; return; } // the recording ended meanwhile (review of PR 910, N1)
        boolean sent = false;
        // The replay's end as planned: the injected finger lifts no sooner, so the unlock is never timed before it
        // (RecordRule.unlockedBy), however late the callback comes.
        long endNs = System.nanoTime() + duration * PatternDots.MS;
        try {
            // Unlocked meanwhile (a fingerprint, the face): no drag on the home screen; the try counts as not sent.
            if (locked.getAsBoolean()) {
                GestureDescription gesture = new GestureDescription.Builder().addStroke(new GestureDescription.StrokeDescription(path, 0, duration)).build();
                sent = service.dispatchGesture(gesture, new AccessibilityService.GestureResultCallback() {
                    @Override public void onCompleted(GestureDescription done) { replayed(got, grid, from, firstNs, endNs, true); }
                    // Android cancels an injected gesture when a real finger comes down meanwhile; that finger then draws on
                    // the view, so these dots were never what the keyguard checked (review of PR 910, F1): not kept.
                    @Override public void onCancelled(GestureDescription done) { replayed(got, grid, from, firstNs, endNs, false); }
                }, main);
            }
        } catch (RuntimeException refused) {
            sent = false;
        }
        if (!sent) replayed(got, grid, from, firstNs, endNs, false);
    }

    private void replayed(List<Integer> got, float[] grid, String from, long firstNs, long endNs, boolean whole) {
        listener.drawn(got, grid, from, firstNs, Math.min(endNs, System.nanoTime()), whole);
        main.postDelayed(() -> { if (state == State.REPLAYING) state = State.HIDDEN; }, REST_MS);
    }

    // ------------------------------------------------------------------ the window

    private final class Surface extends View {
        private final Paint under = new Paint(Paint.ANTI_ALIAS_FLAG), over = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path trail = new Path();

        Surface(Context context) {
            super(context);
            float dp = context.getResources().getDisplayMetrics().density;
            for (Paint paint : new Paint[] { under, over }) {
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeCap(Paint.Cap.ROUND);
                paint.setStrokeJoin(Paint.Join.ROUND);
            }
            under.setColor(Color.argb(90, 0, 0, 0)); // a dark edge and a light core: seen on a light and a dark lock screen
            under.setStrokeWidth(4 * dp);
            over.setColor(Color.argb(150, 255, 255, 255));
            over.setStrokeWidth(2 * dp);
        }

        @Override public boolean onTouchEvent(MotionEvent event) {
            if (event.getPointerId(event.getActionIndex()) != event.getPointerId(0) && event.getActionMasked() != MotionEvent.ACTION_MOVE) return true;
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    if (state != State.IDLE) return false;
                    down(event);
                    break;
                case MotionEvent.ACTION_MOVE:
                    if (state != State.DRAWING) return false;
                    moved(event);
                    break;
                case MotionEvent.ACTION_UP:
                    if (state != State.DRAWING) return false;
                    lifted(event);
                    return true;
                case MotionEvent.ACTION_CANCEL: // Android took the touch away: nothing was drawn
                    if (state == State.DRAWING) { state = State.IDLE; forget(); }
                    break;
                default:
                    return true;
            }
            invalidate();
            return true;
        }

        @Override protected void onDraw(Canvas canvas) {
            if (state != State.DRAWING || n == 0 || box == null) return; // at rest nothing: the real dots show
            trail.reset();
            trail.moveTo(xs[0], ys[0]);
            for (int i = 1; i < n; i++) trail.lineTo(xs[i], ys[i]);
            canvas.drawPath(trail, under);
            canvas.drawPath(trail, over);
            float[] grid = grid();
            float w = box[2] - box[0], h = box[3] - box[1], ring = 0.12f * PatternGrid.pitch(grid, w, h);
            for (int dot : reached) {
                float x = grid[2 * (dot - 1)] * w, y = grid[2 * (dot - 1) + 1] * h;
                canvas.drawCircle(x, y, ring, under);
                canvas.drawCircle(x, y, ring, over);
            }
        }
    }
}
