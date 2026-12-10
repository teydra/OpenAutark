// Owns: what the phone shows while the person records an input secret (owner 06.12.2026: "irgendwas zeichnen oder so, was ich
// nicht will, dass die KI das sieht"; 09.12.2026: the red bar sat on the buttons he wanted to tap, and everything from the
// moment it opened was recorded, "man klickt selbstständig auf Start und dann auf Stopp"). Two looks of one window:
//  1. WAITING – only the small red bar (WRAP_CONTENT, not full screen): when to tap Start, with Start and ✕. The rest of the phone works as always – the person wakes it, swipes up to the keypad or the
//     pattern – and nothing of that is seen.
//  2. RECORDING – after Start the full-screen layer: the red frame, the bar ("Enter your code, then tap Stop." with Stop,
//     "Try again", ✕) where the person dragged it, and the person's own touches – one finger, a faint trail while it is down –
//     handed to UseService, which reads the element under each stroke and passes it on to the app below while this layer
//     lets touches through (passThrough). FLAG_SECURE keeps the layer and its trail out of every screenshot and recording.
// "Try again" goes back to the first look, and Stop leaves "Saved." in it for a moment.
// The bar starts at the top (keypads and pattern grids lie in the lower half) and moves by a drag up or down, in both looks;
// a touch on the bar (drag, buttons) is never a stroke (RecordSession.takes). Buttons sit side by side when their words,
// measured at the phone's real font size, fit the bar's width, else stacked – "✓ Fertig" broke in two at 1.3× font (Sara,
// 09.12.2026). The window keeps the screen on and sits in the accessibility layer, which shows over the lock screen: a
// pattern can only be drawn there, and the recording must not end when the screen would time out. Its words are English. A finger Android cancels part-way is reported (Listener.lost), never dropped
// in silence; a touch from a virtual device (adb's `input tap`, another service) is neither recorded nor passed on.
// Never: shows the agent anything, keeps a stroke after close, or records a touch on its own bar.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

final class RecordOverlay {
    /** What the person does on the layer (main thread). */
    interface Listener {
        /** Start was tapped: read what is on screen now (the layer is not up yet). False: no recording can start (the call has its reason). */
        boolean starting();
        /** One finger down to up: its kept points (x, y in screen pixels, ms since down) and when it came down (uptime ms). */
        void stroke(long downAt, List<float[]> points);
        /** A finger the layer lost part-way (Android cancelled it, e.g. while the layer switched): the recording is incomplete. */
        void lost();
        void stop();
        /** "Try again": what was recorded since Start goes, the recording goes back to Start. */
        void redo();
        /** Whether "Try again" is offered: not on the lock screen, where the first try already reached the real lock (a PIN field keeps the digits, a wrong pattern counts). */
        boolean redoAllowed();
        void cancel();
    }

    private static final int RED = 0xFFD32F2F, GREEN = 0xFF1B5E20;
    /** How long the last line (saved, timed out, refused) stays. */
    private static final long SAY_MS = 2500;
    private final Context context;
    private final WindowManager windows;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final RecordSession session;
    private final Listener listener;
    private FrameLayout root;
    private boolean saying, again; // main thread
    private WindowManager.LayoutParams params;
    private DragBar bar;
    private Trail trail;
    /** The bar's top edge on the screen, in pixels: where the person left it. */
    private int barY;
    private float dp;
    private int screenW, screenH;

    RecordOverlay(Context context, RecordSession session, Listener listener) {
        this.context = context;
        this.windows = context.getSystemService(WindowManager.class);
        this.session = session;
        this.listener = listener;
    }

    /** Puts the small bar up; false when Android refused it (nothing is recorded then). Any thread. */
    boolean show() throws InterruptedException {
        CountDownLatch up = new CountDownLatch(1);
        boolean[] shown = { false };
        main.post(() -> {
            try { build(); windows.addView(root, params); shown[0] = true; }
            catch (RuntimeException refused) { root = null; }
            finally { up.countDown(); }
        });
        up.await(3, TimeUnit.SECONDS);
        return shown[0];
    }

    /** While a recorded stroke passes on to the app below, touches go through the layer (its own bar too). Waits until it applies. */
    void passThrough(boolean on) throws InterruptedException {
        CountDownLatch applied = new CountDownLatch(1);
        main.post(() -> {
            try {
                if (root == null) return;
                if (on) params.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
                else params.flags &= ~WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
                root.setAlpha(on ? 0.6f : 1f);
                windows.updateViewLayout(root, params);
            } catch (RuntimeException gone) {
                // the layer is already gone
            } finally {
                applied.countDown();
            }
        });
        applied.await(1, TimeUnit.SECONDS);
        Thread.sleep(48); // the window manager applies the new flags with the next frame
    }

    /** Takes the layer down – at once, unless it is still saying its last line (say, saved). Any thread. */
    void close() {
        main.post(() -> { if (!saying) remove(); });
    }

    /**
     * A timeout or a refusal ends the recording: one short line in the bar, then it goes after SAY_MS, so the person is not left
     * wondering where it went. Any thread.
     */
    void say(boolean timeUp) { last(timeUp ? "Time is up. Nothing was saved." : "Nothing was saved."); }

    /** Stop kept a take: the bar says so before it goes. Any thread. */
    void saved() { last("Saved."); }

    private void last(String line) {
        main.post(() -> {
            small();
            if (root == null) return;
            saying = true;
            bar.removeAllViews();
            addWords(line);
            main.postDelayed(this::remove, SAY_MS);
        });
    }

    /** "Try again": the small bar of the Start state again, where the person left it. Any thread. */
    void waitAgain() {
        main.post(() -> {
            again = true;
            small();
        });
    }

    /** The window built anew as the small bar: the layer, its frame and the trail go, the phone below works again. Main thread. */
    private void small() {
        if (root == null) return;
        try {
            windows.removeView(root);
            build();
            windows.addView(root, params);
        } catch (RuntimeException refused) {
            root = null; // Android took the bar: the clock ends the recording
        }
    }

    private void remove() {
        saying = false;
        if (root == null) return;
        try { windows.removeView(root); } catch (RuntimeException ignored) { /* already gone */ }
        root = null;
    }

    private void build() {
        DisplayMetrics metrics = context.getResources().getDisplayMetrics();
        dp = metrics.density; // rounded per size below: 48 dp stays 48 dp at 2.25
        screenW = metrics.widthPixels;
        screenH = metrics.heightPixels;
        if (barY == 0) barY = Math.round(36 * dp); // below the status bar, above the keypad; later where the person put it
        root = new FrameLayout(context);
        bar = new DragBar(context);
        bar.setOrientation(LinearLayout.VERTICAL);
        bar.setPadding(Math.round(14 * dp), Math.round(10 * dp), Math.round(12 * dp), Math.round(12 * dp));
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(RED);
        shape.setCornerRadius(14 * dp);
        bar.setBackground(shape);
        bar.setClickable(true); // a touch on the bar is never recorded
        fillBar(false);
        root.addView(bar, new FrameLayout.LayoutParams(barWidth(), FrameLayout.LayoutParams.WRAP_CONTENT));

        // Waiting: a window as big as the bar and no bigger, so the phone below works as always. The accessibility layer shows
        // over the lock screen, and the flag keeps the screen on while the person gets the keypad in front of them.
        params = new WindowManager.LayoutParams(barWidth(), WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
                PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;
        params.x = margin();
        params.y = barY;
    }

    private int margin() { return Math.round(10 * dp); }

    private int barWidth() { return screenW - 2 * margin(); }

    /** The words and buttons of the look the recording is in. */
    private void fillBar(boolean recording) {
        bar.removeAllViews();
        // No "Try again" is the lock screen: a keypad that checks a PIN by itself shows no end of a wrong try (RecordSession.startsOver).
        addWords(recording ? "Enter your code or pattern, then tap Stop." + (listener.redoAllowed() ? "" : " Typed a wrong number? Tap ✕ and start again.")
                : again ? "Go back to the screen where you enter it, then tap Start. " + session.secondsLeftInAll(System.nanoTime()) + " s left in all."
                : "To record your unlock, lock the phone first. Tap Start when the screen where you enter it is open.");
        List<TextView> buttons = new ArrayList<>();
        String cancelWord = "Cancel";
        if (recording) {
            buttons.add(button("Stop", "Stop", true, listener::stop));
            if (listener.redoAllowed()) buttons.add(button("Try again", "Try again", false, listener::redo));
        } else {
            buttons.add(button("Start", "Start", true, this::start));
        }
        buttons.add(button("✕", cancelWord, false, listener::cancel));
        addButtons(buttons);
    }

    private void addWords(String line) {
        TextView words = new TextView(context);
        words.setText(line);
        words.setTextColor(Color.WHITE);
        words.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        words.setTypeface(Typeface.DEFAULT_BOLD);
        bar.addView(words, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
    }

    /** Side by side when the words, measured at the phone's own font size, fit the bar; else stacked at full width. */
    private void addButtons(List<TextView> buttons) {
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setTypeface(Typeface.DEFAULT_BOLD);
        paint.setTextSize(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 16, context.getResources().getDisplayMetrics()));
        float gap = 8 * dp, need = gap * (buttons.size() - 1);
        for (TextView button : buttons) need += Math.max(48 * dp, paint.measureText(button.getText().toString()) + button.getPaddingLeft() + button.getPaddingRight());
        float room = barWidth() - bar.getPaddingLeft() - bar.getPaddingRight();
        boolean row = need <= room;
        LinearLayout holder = new LinearLayout(context);
        holder.setOrientation(row ? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL);
        for (int i = 0; i < buttons.size(); i++) {
            TextView button = buttons.get(i);
            boolean lone = button.getText().length() == 1; // ✕: just its 48 dp
            LinearLayout.LayoutParams place = row
                    ? new LinearLayout.LayoutParams(lone ? Math.round(48 * dp) : 0, LinearLayout.LayoutParams.WRAP_CONTENT, lone ? 0 : 1)
                    : new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            if (i > 0) { if (row) place.leftMargin = Math.round(gap); else place.topMargin = Math.round(gap); }
            holder.addView(button, place);
        }
        LinearLayout.LayoutParams under = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        under.topMargin = Math.round(8 * dp);
        bar.addView(holder, under);
    }

    /** Start (main thread): read the screen the person set up, then switch to the full-screen recording layer. */
    private void start() {
        if (session.phase() != RecordSession.Phase.WAITING || root == null) return;
        if (!listener.starting()) return;
        if (!session.start()) return;
        try {
            trail = new Trail(context, Math.round(3 * dp));
            root.addView(trail, 0, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
            fillBar(true);
            GradientDrawable frame = new GradientDrawable();
            frame.setColor(Color.TRANSPARENT);
            frame.setStroke(Math.round(4 * dp), RED);
            root.setForeground(frame);
            FrameLayout.LayoutParams place = new FrameLayout.LayoutParams(barWidth(), FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.START);
            place.setMargins(margin(), barY, 0, 0); // the bar stays where the person put it
            bar.setLayoutParams(place);
            params.width = WindowManager.LayoutParams.MATCH_PARENT;
            params.height = WindowManager.LayoutParams.MATCH_PARENT;
            params.x = 0;
            params.y = 0;
            params.flags |= WindowManager.LayoutParams.FLAG_SECURE;
            windows.updateViewLayout(root, params);
        } catch (RuntimeException refused) {
            listener.lost(); // the layer did not come up: the recording ends instead of running without it
        }
    }

    /** A button with its word: the primary one white with dark text, the others outlined, all at least 48 dp high. */
    private TextView button(String label, String spoken, boolean primary, Runnable action) {
        TextView button = new TextView(context);
        button.setText(label);
        button.setContentDescription(spoken); // TalkBack: "Cancel", not "cross"
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        button.setTypeface(Typeface.DEFAULT_BOLD);
        button.setGravity(Gravity.CENTER);
        button.setSingleLine(true);
        button.setMinHeight(Math.round(48 * dp));
        button.setPadding(Math.round(14 * dp), 0, Math.round(14 * dp), 0);
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(24 * dp);
        if (primary) { shape.setColor(Color.WHITE); button.setTextColor(GREEN); }
        else { shape.setColor(Color.TRANSPARENT); shape.setStroke(Math.round(2 * dp), Color.WHITE); button.setTextColor(Color.WHITE); }
        button.setBackground(shape);
        button.setOnClickListener((view) -> action.run());
        return button;
    }

    /** The bar to a new top edge, kept whole on the screen (the one way to move it: a drag). */
    private void moveBar(int top) {
        if (root == null) return;
        int height = Math.max(bar.getHeight(), Math.round(60 * dp));
        barY = TodoPlace.movePanel(0, top, 0, 0, 1, height, screenW, screenH)[1];
        if (session.phase() == RecordSession.Phase.WAITING) {
            params.y = barY;
            try { windows.updateViewLayout(root, params); } catch (RuntimeException gone) { /* the bar is already gone */ }
        } else {
            FrameLayout.LayoutParams place = (FrameLayout.LayoutParams) bar.getLayoutParams();
            place.topMargin = barY;
            bar.setLayoutParams(place);
        }
    }

    /** The bar: a drag anywhere on it moves it up or down; a tap goes to the button under the finger. */
    private final class DragBar extends LinearLayout {
        private final int slop = ViewConfiguration.get(getContext()).getScaledTouchSlop();
        private float downY;
        private int startTop;
        private boolean dragging;

        DragBar(Context context) { super(context); }

        private void follow(MotionEvent event) {
            if (!dragging && Math.abs(event.getRawY() - downY) > slop) dragging = true;
            if (dragging) moveBar(Math.round(startTop + event.getRawY() - downY));
        }

        @Override public boolean onInterceptTouchEvent(MotionEvent event) {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN: downY = event.getRawY(); startTop = barY; dragging = false; return false;
                case MotionEvent.ACTION_MOVE: follow(event); return dragging;
                default: return false;
            }
        }

        @Override public boolean onTouchEvent(MotionEvent event) {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN: downY = event.getRawY(); startTop = barY; dragging = false; break;
                case MotionEvent.ACTION_MOVE: follow(event); break;
                default: dragging = false;
            }
            return true;
        }
    }

    /** The full-screen part: takes one finger's way and draws it faintly while it is down. */
    private final class Trail extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path path = new Path();
        private RecordRule.Track track;
        private int finger = -1;

        Trail(Context context, int width) {
            super(context);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(width);
            paint.setColor(0x66D32F2F);
            paint.setStrokeCap(Paint.Cap.ROUND);
        }

        @Override public boolean onTouchEvent(MotionEvent event) {
            // Screen pixels: the layer's offset from the screen's corner, added to the event's own points.
            float dx = event.getRawX() - event.getX(), dy = event.getRawY() - event.getY();
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN: {
                    // adb's `input tap` or another service's injected touch: neither recorded nor passed on (review 06.12.2026)
                    InputDevice device = event.getDevice();
                    boolean onBar = bar != null && event.getY() >= bar.getTop() && event.getY() <= bar.getBottom()
                            && event.getX() >= bar.getLeft() && event.getX() <= bar.getRight();
                    if (!session.takes(onBar) || !RecordRule.realFinger(device != null, device != null && device.isVirtual())) { track = null; path.reset(); break; }
                    finger = event.getPointerId(0);
                    track = new RecordRule.Track(event.getDownTime());
                    track.add(event.getX() + dx, event.getY() + dy, event.getEventTime());
                    path.reset();
                    path.moveTo(event.getX(), event.getY());
                    break;
                }
                case MotionEvent.ACTION_MOVE: {
                    int index = event.findPointerIndex(finger);
                    if (track == null || index < 0) break;
                    for (int h = 0; h < event.getHistorySize(); h++) {
                        track.add(event.getHistoricalX(index, h) + dx, event.getHistoricalY(index, h) + dy, event.getHistoricalEventTime(h));
                        path.lineTo(event.getHistoricalX(index, h), event.getHistoricalY(index, h));
                    }
                    track.add(event.getX(index) + dx, event.getY(index) + dy, event.getEventTime());
                    path.lineTo(event.getX(index), event.getY(index));
                    break;
                }
                case MotionEvent.ACTION_UP: {
                    if (track == null) break;
                    track.add(event.getX() + dx, event.getY() + dy, event.getEventTime());
                    RecordRule.Track ended = track;
                    track = null;
                    path.reset();
                    listener.stroke(ended.downAt, ended.end());
                    break;
                }
                case MotionEvent.ACTION_CANCEL: {
                    // never silent: the app below may have had part of this touch, the recording does not (review 06.12.2026)
                    boolean wasDown = track != null;
                    track = null;
                    path.reset();
                    if (wasDown) listener.lost();
                    break;
                }
                default: // a second finger: only the first one is recorded
            }
            invalidate();
            return true;
        }

        @Override protected void onDraw(Canvas canvas) {
            canvas.drawPath(path, paint);
        }
    }
}
