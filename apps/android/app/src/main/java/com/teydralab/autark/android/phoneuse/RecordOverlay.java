// Owns: what the phone shows while the person records an input secret (owner 06.12.2026: "irgendwas zeichnen oder so, was ich
// nicht will, dass die KI das sieht"; 09.12.2026: the red bar sat on the buttons he wanted to tap, and everything from the
// moment it opened was recorded, "man klickt selbstständig auf Start und dann auf Stopp"; 21.12.2026, task 2.1.74: after Start
// nothing on the screen reacted – "die Buttons müssen klickbar bleiben, scrollen muss gehen" –, a Pause that records nothing
// until Resume, the end button named Save, every word English). Two kinds of window, and none takes a touch meant for the phone:
//  1. the bar – its own small window (WRAP_CONTENT), always: before Start what to do, with Start and ✕; after Start Save,
//     Pause or Resume, "Try again" (not on the lock screen, RecordSession.startsOver) and ✕, and why the take cannot be
//     replayed once something spoiled it (notice). Only the bar takes touches; a drag on it moves it up or down.
//  2. after Start the red frame – four thin strips along the screen's edges, grey while paused, that no touch can hit
//     (FLAG_NOT_TOUCHABLE). Every touch reaches the app or the lock screen live, and the recording reads what the app reports
//     of it (RecordWatch). No trail and no layer over the app: one window over the whole screen marks every touch "obscured",
//     and an app that guards itself drops it.
// All are accessibility windows: they show over the lock screen, where a pattern can only be drawn, and keep the screen on, so
// the recording does not end when it would time out; FLAG_SECURE keeps them out of screen captures (while a recording is open
// the AI gets no screenshot or screen read at all, UseService). "Try again" goes back to the first look, Save leaves "Saved."
// in it for a moment. The bar starts at the top (keypads and pattern grids lie in the lower half). Buttons sit side by side when
// their words, measured at the phone's real font size, fit the bar's width, else stacked ("✓ Fertig" broke in two at 1.3× font,
// Sara 09.12.2026). Never: shows the agent anything, reads a touch, or keeps anything after close.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

final class RecordOverlay {
    /** What the person does on the bar (main thread). */
    interface Listener {
        /** Start was tapped: read the screen the person set up and begin reading the app's events. False: no recording can start (the call has its reason). */
        boolean starting();
        /** Save. */
        void stop();
        /** "Try again": what was recorded since Start goes, the recording goes back to Start (then waitAgain). */
        void redo();
        /** Whether "Try again" is offered: not on the lock screen, where the first try already reached the real lock (a PIN field keeps the digits, a wrong pattern counts). */
        boolean redoAllowed();
        void cancel();
    }

    private static final int RED = 0xFFD32F2F, GREY = 0xFF9E9E9E, GREEN = 0xFF1B5E20;
    /** How long the last line (saved, timed out, refused) stays. */
    private static final long SAY_MS = 2500;
    private static final int SHARED = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
            | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_SECURE;
    /** The bar: touches beside it go to the phone below (NOT_TOUCH_MODAL). */
    static final int BAR_FLAGS = SHARED | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL;
    /** The frame's strips: no touch ever lands on them. */
    static final int FRAME_FLAGS = SHARED | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;

    private final Context context;
    private final WindowManager windows;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final RecordSession session;
    private final Listener listener;
    // main thread
    private DragBar bar;
    private WindowManager.LayoutParams barParams;
    private final List<View> frame = new ArrayList<>();
    private boolean saying, again;
    /** Why the take cannot be replayed (RecordRule), shown until a new try clears it; null: the normal line. */
    private String notice;
    /** The bar's top edge on the screen, in pixels: where the person left it; -1 until it is first placed (0 is the top). */
    private int barY = -1;
    private float dp;
    private int screenW, screenH;

    RecordOverlay(Context context, RecordSession session, Listener listener) {
        this.context = context;
        this.windows = context.getSystemService(WindowManager.class);
        this.session = session;
        this.listener = listener;
    }

    /** Puts the bar up; false when Android refused it (nothing is recorded then). Any thread. */
    boolean show() throws InterruptedException {
        CountDownLatch up = new CountDownLatch(1);
        boolean[] shown = { false };
        main.post(() -> {
            try { build(); windows.addView(bar, barParams); shown[0] = true; }
            catch (RuntimeException refused) { bar = null; }
            finally { up.countDown(); }
        });
        up.await(3, TimeUnit.SECONDS);
        return shown[0];
    }

    /** Takes the bar and the frame down – at once, unless the bar is still saying its last line (say, saved). Any thread. */
    void close() {
        main.post(() -> { if (!saying) remove(); });
    }

    /**
     * A timeout or a refusal ends the recording: one short line in the bar, then it goes after SAY_MS, so the person is not left
     * wondering where it went. Any thread.
     */
    void say(boolean timeUp) { last(timeUp ? "Time is up. Nothing was saved." : "Nothing was saved."); }

    /** Save kept a take: the bar says so before it goes. Any thread. */
    void saved() { last("Saved."); }

    private void last(String line) {
        main.post(() -> {
            frame(false);
            if (bar == null) return;
            saying = true;
            bar.removeAllViews();
            addWords(line);
            main.postDelayed(this::remove, SAY_MS);
        });
    }

    /** "Try again": the bar of the Start state again, where the person left it, and no frame. Any thread. */
    void waitAgain() {
        main.post(() -> {
            again = true;
            notice = null;
            frame(false);
            refill();
        });
    }

    /** Why the take cannot be replayed (a RecordRule text), or null once a new try cleared it. Any thread. */
    void notice(String why) {
        main.post(() -> {
            notice = why;
            if (!saying) refill();
        });
    }

    private void remove() {
        saying = false;
        frame(false);
        if (bar == null) return;
        try { windows.removeView(bar); } catch (RuntimeException ignored) { /* already gone */ }
        bar = null;
    }

    private void build() {
        DisplayMetrics metrics = context.getResources().getDisplayMetrics();
        dp = metrics.density; // rounded per size below: 48 dp stays 48 dp at 2.25
        measure();
        if (barY < 0) barY = Math.round(36 * dp); // below the status bar, above the keypad; later where the person put it
        bar = new DragBar(context);
        bar.setOrientation(LinearLayout.VERTICAL);
        bar.setPadding(Math.round(14 * dp), Math.round(10 * dp), Math.round(12 * dp), Math.round(12 * dp));
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(RED);
        shape.setCornerRadius(14 * dp);
        bar.setBackground(shape);
        bar.setClickable(true);
        // A window as big as the bar and no bigger, in every state: the phone around it works as always.
        barParams = new WindowManager.LayoutParams(barWidth(), WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY, BAR_FLAGS, PixelFormat.TRANSLUCENT);
        barParams.gravity = Gravity.TOP | Gravity.LEFT;
        barParams.x = margin();
        barParams.y = barY;
        refill();
    }

    /** The screen's size now: the phone may turn while the bar is up (review of PR 894, M6). */
    private void measure() {
        DisplayMetrics metrics = context.getResources().getDisplayMetrics();
        screenW = metrics.widthPixels;
        screenH = metrics.heightPixels;
    }

    private int margin() { return Math.round(10 * dp); }

    private int barWidth() { return screenW - 2 * margin(); }

    /** The words and buttons of the state the recording is in. */
    private void refill() {
        if (bar == null) return;
        bar.removeAllViews();
        RecordSession.Phase phase = session.phase();
        boolean live = phase == RecordSession.Phase.RECORDING || phase == RecordSession.Phase.PAUSED;
        // No "Try again" on the lock screen: a keypad that checks a PIN by itself shows no end of a wrong try (RecordSession.startsOver).
        boolean redo = live && listener.redoAllowed();
        addWords(live ? words(phase == RecordSession.Phase.PAUSED, redo)
                : again ? "Open the unlock screen again, then tap Start. " + session.secondsLeftInAll(System.nanoTime()) + " seconds left."
                : "Lock the phone, open the unlock screen, then tap Start.");
        List<TextView> buttons = new ArrayList<>();
        if (live) {
            buttons.add(button("Save", "Save", true, listener::stop));
            buttons.add(phase == RecordSession.Phase.PAUSED ? button("Resume", "Resume", false, this::resume) : button("Pause", "Pause", false, this::pause));
            if (redo) buttons.add(button("Try again", "Try again", false, listener::redo));
        } else {
            buttons.add(button("Start", "Start", true, this::start));
        }
        buttons.add(button("✕", "Cancel", false, listener::cancel));
        addButtons(buttons);
    }

    /** The bar's line between Start and the end: why the take cannot be replayed and what to do, else what to do now. */
    private String words(boolean paused, boolean redo) {
        if (notice != null) {
            if (RecordRule.NO_DOTS.equals(notice)) return notice + (redo ? " Tap Try again and draw slowly, dot by dot." : " Lock the phone and draw the pattern again, slowly.");
            return notice + (redo ? " Tap Try again." : " Tap ✕ and start again.");
        }
        if (paused) return "Paused – nothing is recorded. Tap Resume to go on.";
        return "Enter your code or pattern, then tap Save." + (redo ? "" : " Typed a wrong number? Tap ✕ and start again.");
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

    /** Start (main thread): read the screen the person set up, then record – the frame comes up, the bar shows Save. */
    private void start() {
        if (session.phase() != RecordSession.Phase.WAITING || bar == null) return;
        if (!listener.starting()) return;
        if (!session.start(System.nanoTime())) return;
        notice = null;
        frame(true);
        refill();
    }

    /** Pause: nothing done from now on is recorded; the frame turns grey. */
    private void pause() {
        if (!session.pause(System.nanoTime())) return;
        tint(GREY);
        refill();
    }

    /** Resume: the same take goes on; the frame is red again. */
    private void resume() {
        if (!session.resume(System.nanoTime())) return;
        tint(RED);
        refill();
    }

    /** The red frame on (four strips no touch can hit) or off. A strip Android refuses is left out: the frame is only a sign. */
    private void frame(boolean on) {
        for (View strip : frame) {
            try { windows.removeView(strip); } catch (RuntimeException gone) { /* already gone */ }
        }
        frame.clear();
        if (!on) return;
        int thick = Math.max(1, Math.round(4 * dp)), all = WindowManager.LayoutParams.MATCH_PARENT;
        int[][] sides = { { all, thick, Gravity.TOP | Gravity.LEFT }, { all, thick, Gravity.BOTTOM | Gravity.LEFT },
                { thick, all, Gravity.TOP | Gravity.LEFT }, { thick, all, Gravity.TOP | Gravity.RIGHT } };
        for (int[] side : sides) {
            View strip = new View(context);
            strip.setBackgroundColor(RED);
            WindowManager.LayoutParams place = new WindowManager.LayoutParams(side[0], side[1],
                    WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY, FRAME_FLAGS, PixelFormat.TRANSLUCENT);
            place.gravity = side[2];
            try { windows.addView(strip, place); frame.add(strip); } catch (RuntimeException refused) { /* the bar still says it records */ }
        }
    }

    private void tint(int color) {
        for (View strip : frame) strip.setBackgroundColor(color);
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

    /** The bar to a new top edge, kept whole on the screen as it is now (a drag; a turn of the phone keeps the edge). */
    private void moveBar(int top) {
        if (bar == null) return;
        measure();
        int height = Math.max(bar.getHeight(), Math.round(60 * dp));
        barY = TodoPlace.movePanel(0, top, 0, 0, 1, height, screenW, screenH)[1];
        barParams.y = barY;
        barParams.width = barWidth();
        try { windows.updateViewLayout(bar, barParams); } catch (RuntimeException gone) { /* the bar is already gone */ }
    }

    /** The bar: a drag anywhere on it moves it up or down; a tap goes to the button under the finger. */
    private final class DragBar extends LinearLayout {
        private final int slop = ViewConfiguration.get(getContext()).getScaledTouchSlop();
        private float downY;
        private int startTop;
        private boolean dragging;

        DragBar(Context context) { super(context); }

        /** The phone turned: the bar takes the new width and stays on the screen, its buttons laid out anew (unless it says its last line). */
        @Override protected void onConfigurationChanged(Configuration config) {
            super.onConfigurationChanged(config);
            post(() -> { moveBar(barY); if (!saying) refill(); });
        }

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
}
