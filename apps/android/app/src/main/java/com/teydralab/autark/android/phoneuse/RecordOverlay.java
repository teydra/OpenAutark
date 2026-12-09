// Owns: the phone's recording state for an input secret (owner 06.12.2026: "irgendwas zeichnen oder so, was ich nicht
// will, dass die KI das sieht"): a full-screen layer with a red frame and a red bar that says what to do and why it is safe
// ("Enter your code or pattern, then tap ✓ Done. The AI sees none of it.") over two buttons with words, "✓ Done" (white, the one to
// tap) and "✕ Cancel" (Stanislaus's first try, 08.12.2026: "Aufnahme für Sara" and bare ✓/✕ – he tapped ✕), stacked at full width,
// ✓ Done on top: side by side they did not fit a 270 dp screen or a large font, and "✓ Fertig" broke in two (Sara,
// 09.12.2026). A tap on the bar's words moves it to
// the other edge, so it never covers what the person needs. Its words are in the profile language (UiLang), held here only.
// It takes the person's own touches – one finger, a faint trail while it is down – and hands each finished stroke to
// UseService, which reads the element under it and passes the stroke on to the app below while this layer lets touches
// through (passThrough). FLAG_SECURE keeps the layer and its trail out of every screenshot and screen recording. A finger
// Android cancels part-way is reported (Listener.lost), never dropped in silence; a touch from a virtual device (adb's
// `input tap`, another service) is neither recorded nor passed on.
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
import android.util.TypedValue;
import android.view.Gravity;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

final class RecordOverlay {
    /** What the person does on the layer (main thread). */
    interface Listener {
        /** One finger down to up: its kept points (x, y in screen pixels, ms since down) and when it came down (uptime ms). */
        void stroke(long downAt, List<float[]> points);
        /** A finger the layer lost part-way (Android cancelled it, e.g. while the layer switched): the recording is incomplete. */
        void lost();
        void done();
        void cancel();
    }

    private static final int RED = 0xFFD32F2F, GREEN = 0xFF1B5E20;
    private final Context context;
    private final WindowManager windows;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final String line, doneLabel, cancelLabel;
    private final Listener listener;
    private FrameLayout root;
    private WindowManager.LayoutParams params;
    private LinearLayout bar;
    private boolean atTop = true;

    RecordOverlay(Context context, Listener listener) {
        this.context = context;
        this.windows = context.getSystemService(WindowManager.class);
        this.listener = listener;
        boolean german = UiLang.german(context);
        this.line = german ? "Gib deinen Code oder dein Muster ein, dann tippe ✓ Fertig. Die KI sieht nichts davon." : "Enter your code or pattern, then tap ✓ Done. The AI sees none of it.";
        this.doneLabel = german ? "✓ Fertig" : "✓ Done";
        this.cancelLabel = german ? "✕ Abbrechen" : "✕ Cancel";
    }

    /** Puts the layer up; false when Android refused it (nothing is recorded then). Any thread. */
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

    /** Takes the layer down. Any thread. */
    void close() {
        main.post(() -> {
            if (root == null) return;
            try { windows.removeView(root); } catch (RuntimeException ignored) { /* already gone */ }
            root = null;
        });
    }

    private void build() {
        float dp = context.getResources().getDisplayMetrics().density; // rounded per size below: 48 dp stays 48 dp at 2.25
        root = new FrameLayout(context);
        Trail trail = new Trail(context, Math.round(3 * dp));
        root.addView(trail, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        bar = new LinearLayout(context);
        bar.setOrientation(LinearLayout.VERTICAL);
        bar.setPadding(Math.round(14 * dp), Math.round(12 * dp), Math.round(12 * dp), Math.round(12 * dp));
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(RED);
        shape.setCornerRadius(14 * dp);
        bar.setBackground(shape);
        bar.setClickable(true); // a touch on the bar is never recorded
        TextView words = new TextView(context);
        words.setText(line);
        words.setTextColor(Color.WHITE);
        words.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        words.setTypeface(Typeface.DEFAULT_BOLD);
        words.setOnClickListener((view) -> moveBar());
        bar.addView(words, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams first = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        first.topMargin = Math.round(10 * dp);
        bar.addView(button(doneLabel, true, dp, listener::done), first);
        LinearLayout.LayoutParams second = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        second.topMargin = Math.round(8 * dp);
        bar.addView(button(cancelLabel, false, dp, listener::cancel), second);
        FrameLayout.LayoutParams place = new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP);
        place.setMargins(Math.round(10 * dp), Math.round(36 * dp), Math.round(10 * dp), Math.round(36 * dp));
        root.addView(bar, place);

        GradientDrawable frame = new GradientDrawable();
        frame.setColor(Color.TRANSPARENT);
        frame.setStroke(Math.round(4 * dp), RED);
        root.setForeground(frame);

        params = new WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                        | WindowManager.LayoutParams.FLAG_SECURE,
                PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;
    }

    /** A button with its word: the primary one (✓) white with dark text, the other outlined, both at least 48 dp high. */
    private TextView button(String label, boolean primary, float dp, Runnable action) {
        TextView button = new TextView(context);
        button.setText(label);
        button.setContentDescription(label.replaceFirst("^[✓✕]\\s*", "")); // TalkBack: "Fertig", not "Häkchen Fertig"
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        button.setTypeface(Typeface.DEFAULT_BOLD);
        button.setGravity(Gravity.CENTER);
        button.setMinHeight(Math.round(48 * dp));
        button.setPadding(Math.round(18 * dp), 0, Math.round(18 * dp), 0);
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(24 * dp);
        if (primary) { shape.setColor(Color.WHITE); button.setTextColor(GREEN); }
        else { shape.setColor(Color.TRANSPARENT); shape.setStroke(Math.round(2 * dp), Color.WHITE); button.setTextColor(Color.WHITE); }
        button.setBackground(shape);
        button.setOnClickListener((view) -> action.run());
        return button;
    }

    private void moveBar() {
        atTop = !atTop;
        FrameLayout.LayoutParams place = (FrameLayout.LayoutParams) bar.getLayoutParams();
        place.gravity = atTop ? Gravity.TOP : Gravity.BOTTOM;
        bar.setLayoutParams(place);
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
                    if (!RecordRule.realFinger(device != null, device != null && device.isVirtual())) { track = null; path.reset(); break; }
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
