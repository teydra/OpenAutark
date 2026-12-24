// Owns: what the phone shows while the person records an input secret (owner 06.12.2026: "irgendwas zeichnen oder so, was ich
// nicht will, dass die KI das sieht"; 09.12.2026: the red bar sat on the buttons he wanted to tap, and everything from the
// moment it opened was recorded, "man klickt selbstständig auf Start und dann auf Stopp"; 21.12.2026, task 2.1.74: after Start
// nothing on the screen reacted – "die Buttons müssen klickbar bleiben, scrollen muss gehen" –, a Pause that records nothing
// until Resume, the end button named Save, every word English; and the same day: the big red field still hid the buttons
// behind it and swallowed the taps meant for them, so the controls must be small and block nothing, and nothing is dragged).
// Three kinds of window, and none takes a touch meant for the phone:
//  1. the controls – one small pill (WRAP_CONTENT, buttons 36 dp, words capped at 1.3× font so a large font cannot grow it
//     into a field again): before Start Start and ✕; after Start Save, Pause or Resume, "Try again" (not on the lock screen,
//     RecordSession.startsOver) and ✕. It sits in the status bar's band, whose icons hold no buttons, beside the camera
//     cutout and never over it, else just below the status bar (RecordPlace): the lock screen's pattern dots in the lower
//     half stay in full view. Only its buttons take touches; beside it every touch goes to the phone (NOT_TOUCH_MODAL).
//  2. the text – a small window under the pill that no touch can hit (FLAG_NOT_TOUCHABLE): what to do, why a take cannot be
//     replayed (notice), "Saved.", each for a few seconds that grow with its length (RecordPlace.showMs), then it goes. What
//     lasts shows in the pill's and the frame's colour and the Pause/Resume button, not in a standing text over the app.
//  3. after Start the frame – four 3 dp strips along the screen's edges, red while recording, grey while paused, that no touch
//     can hit (FLAG_NOT_TOUCHABLE). Every touch reaches the app or the lock screen live, and the recording reads what the app
//     reports of it (RecordWatch). No trail and no layer over the app: one window over the whole screen marks every touch
//     "obscured", and an app that guards itself drops it.
// All are accessibility windows: they show over the lock screen, where a pattern can only be drawn, and keep the screen on, so
// the recording does not end when it would time out. The person can take screenshots; while a recording is open
// the AI gets no screenshot or screen read at all (UseService). "Try again" goes back to the first look; at the end the pill
// goes at once and the last line ("Saved.") stays a moment. Never: shows the agent anything, reads a touch, moves by a drag,
// or keeps anything after close.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.DisplayCutout;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.WindowMetrics;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

final class RecordOverlay {
    /** What the person does on the controls (main thread). */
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
    /** The pill before Start (nothing records yet), and while paused; red only while a recording runs. */
    private static final int DARK = 0xF0303030, PAUSED_PILL = 0xF0616161;
    /** The text window's ground. */
    private static final int INK = 0xE6212121;
    /** Words stop growing with the phone's font size here: at 1.3× and more the old bar became a field over the app. */
    private static final float MAX_FONT = 1.3f;
    private static final int SHARED = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
            | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
    /** The controls: touches beside the pill go to the phone below (NOT_TOUCH_MODAL). */
    static final int BAR_FLAGS = SHARED | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL;
    /** The frame's strips: no touch ever lands on them. */
    static final int FRAME_FLAGS = SHARED | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
    /** The text under the pill: shown, never touched. */
    static final int TEXT_FLAGS = SHARED | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;

    private final Context context;
    private final WindowManager windows;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final RecordSession session;
    private final Listener listener;
    private final Runnable textGone = this::hideText;
    // main thread
    private Pill bar;
    private GradientDrawable barShape;
    private WindowManager.LayoutParams barParams;
    private TextView text;
    private final List<View> frame = new ArrayList<>();
    private boolean saying, again;
    /** Why the take cannot be replayed (RecordRule), said when it comes and with each state's hint until a new try clears it; null: none. */
    private String notice;
    private float dp;
    /** The pill's height and the screen's width when it was last placed, in pixels. */
    private int barH, screenW;
    /** The widest the pill has been at this screen width: it finds room for that, so it does not jump back and forth. */
    private int widest, widestFor;

    RecordOverlay(Context context, RecordSession session, Listener listener) {
        this.context = context;
        this.windows = context.getSystemService(WindowManager.class);
        this.session = session;
        this.listener = listener;
    }

    /** Puts the controls up, with what to do in the text below them; false when Android refused them (nothing is recorded then). Any thread. */
    boolean show() throws InterruptedException {
        CountDownLatch up = new CountDownLatch(1);
        boolean[] shown = { false };
        main.post(() -> {
            ScreenShare.privateWindow(this, true);
            try { build(); windows.addView(bar, barParams); shown[0] = true; }
            catch (RuntimeException refused) { ScreenShare.privateWindow(this, false); bar = null; }
            finally { up.countDown(); }
            if (shown[0]) showText(hint());
        });
        up.await(3, TimeUnit.SECONDS);
        return shown[0];
    }

    /** Takes every window down – at once, unless the last line is still showing (say, saved). Any thread. */
    void close() {
        main.post(() -> { if (!saying) remove(); });
    }

    /**
     * A timeout or a refusal ends the recording: the controls go, one short line stays a moment, so the person is not left
     * wondering where it went. Any thread.
     */
    void say(boolean timeUp) { last(timeUp ? "Time is up. Nothing was saved." : "Nothing was saved."); }

    /** Save kept a take: the text says so before it goes. Any thread. */
    void saved() { last("Saved."); }

    /** A short line in the text window for a few seconds (longer for more words); nothing while the last line shows or after close. Any thread. */
    void tell(String words) {
        main.post(() -> { if (!saying && bar != null) showText(words); });
    }

    private void last(String line) {
        main.post(() -> {
            frame(false);
            if (bar == null) return;
            saying = true;
            dropBar(); // nothing is left to tap: the recording has ended
            showText(line);
            main.postDelayed(this::remove, RecordPlace.showMs(line));
        });
    }

    /** "Try again": the controls of the Start state again, the hint, and no frame. Any thread. */
    void waitAgain() {
        main.post(() -> {
            again = true;
            notice = null;
            frame(false);
            refill();
            if (bar != null) showText(hint());
        });
    }

    /** Why the take cannot be replayed (a RecordRule text), or null once a new try cleared it. Any thread. */
    void notice(String why) {
        main.post(() -> {
            notice = why;
            if (why != null && !saying && bar != null) showText(hint());
        });
    }

    private void remove() {
        saying = false;
        hideText();
        frame(false);
        dropBar();
        ScreenShare.privateWindow(this, false);
    }

    private void dropBar() {
        if (bar == null) return;
        try { windows.removeView(bar); } catch (RuntimeException ignored) { /* already gone */ }
        bar = null;
    }

    private int px(float dips) { return Math.round(dips * dp); }

    /** A text size in pixels at the phone's font scale, but never above MAX_FONT. */
    private float fontPx(float sp) {
        float scale = context.getResources().getConfiguration().fontScale;
        if (!(scale > 0)) scale = 1f;
        return sp * Math.min(scale, MAX_FONT) * dp;
    }

    private void build() {
        DisplayMetrics metrics = context.getResources().getDisplayMetrics();
        dp = metrics.density;
        bar = new Pill(context);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(px(2), px(2), px(2), px(2));
        barShape = new GradientDrawable();
        barShape.setColor(DARK);
        barShape.setCornerRadius(px(20));
        bar.setBackground(barShape);
        // A window as big as the pill and no bigger, in every state: the phone around it works as always.
        barParams = new WindowManager.LayoutParams(WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY, BAR_FLAGS, PixelFormat.TRANSLUCENT);
        barParams.gravity = Gravity.TOP | Gravity.LEFT;
        inScreen(barParams);
        refill();
    }

    /** x and y are screen pixels: the status bar and the cutout move nothing (the pill places itself beside the cutout). */
    private static void inScreen(WindowManager.LayoutParams at) {
        if (Build.VERSION.SDK_INT >= 30) {
            at.setFitInsetsTypes(0);
            at.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        } else if (Build.VERSION.SDK_INT >= 28) {
            at.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
    }

    /** The buttons of the state the recording is in, the pill's colour, and its place. */
    private void refill() {
        if (bar == null) return;
        bar.removeAllViews();
        RecordSession.Phase phase = session.phase();
        boolean live = phase == RecordSession.Phase.RECORDING || phase == RecordSession.Phase.PAUSED;
        boolean paused = phase == RecordSession.Phase.PAUSED;
        // No "Try again" on the lock screen: a keypad that checks a PIN by itself shows no end of a wrong try (RecordSession.startsOver).
        boolean redo = live && listener.redoAllowed();
        barShape.setColor(!live ? DARK : paused ? PAUSED_PILL : RED);
        List<TextView> buttons = new ArrayList<>();
        if (live) {
            buttons.add(button("Save", "Save", true, listener::stop));
            buttons.add(paused ? button("Resume", "Resume", false, this::resume) : button("Pause", "Pause", false, this::pause));
            if (redo) buttons.add(button("Try again", "Try again", false, listener::redo));
        } else {
            buttons.add(button("Start", "Start", true, this::start));
        }
        buttons.add(button("✕", "Cancel", false, listener::cancel));
        for (int i = 0; i < buttons.size(); i++) {
            TextView button = buttons.get(i);
            boolean lone = button.getText().length() == 1; // ✕: a 36 dp square
            LinearLayout.LayoutParams place = new LinearLayout.LayoutParams(lone ? px(36) : LinearLayout.LayoutParams.WRAP_CONTENT, px(36));
            if (i > 0) place.leftMargin = px(4);
            bar.addView(button, place);
        }
        place();
    }

    /** The pill measured and put beside the cutout in the status bar's band, else just below the status bar (RecordPlace). */
    private void place() {
        if (bar == null) return;
        int[] screen = screen();
        screenW = screen[0];
        bar.measure(View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
        int width = bar.getMeasuredWidth();
        barH = bar.getMeasuredHeight();
        if (widestFor != screenW) { widestFor = screenW; widest = 0; } // the phone turned: the room is new
        widest = Math.max(widest, width);
        int[] at = RecordPlace.place(screenW, screen[1], screen[2], screen[3], width, barH, px(6), widest);
        barParams.x = at[0];
        barParams.y = at[1];
        if (!bar.isAttachedToWindow()) return; // show() adds it with these
        try { windows.updateViewLayout(bar, barParams); } catch (RuntimeException gone) { /* the pill is already gone */ }
    }

    /**
     * {screen width, status bar height, cutout left, cutout right} in screen pixels now. The cutout counts where it lies in the
     * status bar's band (a punch hole, a notch); Android 9 and older cannot say where it is (RecordPlace.UNKNOWN).
     */
    @SuppressWarnings("deprecation") // getDefaultDisplay and getRealMetrics: the only way below Android 11, and still there
    private int[] screen() {
        int width = 0, status = 0;
        DisplayCutout cutout = null;
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                WindowMetrics metrics = windows.getCurrentWindowMetrics();
                width = metrics.getBounds().width();
                WindowInsets insets = metrics.getWindowInsets();
                status = insets.getInsetsIgnoringVisibility(WindowInsets.Type.statusBars()).top;
                cutout = insets.getDisplayCutout();
            } catch (RuntimeException unreadable) { /* the display's own facts below */ }
        }
        if (Build.VERSION.SDK_INT >= 29 && cutout == null) {
            try { cutout = windows.getDefaultDisplay().getCutout(); } catch (RuntimeException unreadable) { /* none known */ }
        }
        if (width <= 0) {
            DisplayMetrics real = new DisplayMetrics();
            try { windows.getDefaultDisplay().getRealMetrics(real); width = real.widthPixels; } catch (RuntimeException unreadable) { /* below */ }
            if (width <= 0) width = context.getResources().getDisplayMetrics().widthPixels;
        }
        if (status <= 0) {
            int id = context.getResources().getIdentifier("status_bar_height", "dimen", "android");
            status = id != 0 ? context.getResources().getDimensionPixelSize(id) : px(24);
        }
        int left = Build.VERSION.SDK_INT >= 29 ? RecordPlace.NO_CUTOUT : RecordPlace.UNKNOWN, right = 0;
        if (Build.VERSION.SDK_INT >= 28 && cutout != null) { // the check only tells lint: a cutout is read on 29+ alone
            int from = Integer.MAX_VALUE, to = -1;
            for (Rect hole : cutout.getBoundingRects()) {
                if (hole.isEmpty() || hole.top >= Math.max(status, 1)) continue; // a cutout at the side or bottom leaves the band free
                from = Math.min(from, hole.left);
                to = Math.max(to, hole.right);
            }
            if (to > from) { left = from; right = to; }
        }
        return new int[] { width, status, left, right };
    }

    /** What to do now, or why the take cannot be replayed: the line the text window says when the state changes. */
    private String hint() {
        RecordSession.Phase phase = session.phase();
        boolean live = phase == RecordSession.Phase.RECORDING || phase == RecordSession.Phase.PAUSED;
        boolean redo = live && listener.redoAllowed();
        return live ? words(phase == RecordSession.Phase.PAUSED, redo)
                : again ? "Open the unlock screen again, then tap Start. " + session.secondsLeftInAll(System.nanoTime()) + " seconds left."
                : "Lock the phone, open the unlock screen, then tap Start.";
    }

    /** The line between Start and the end: why the take cannot be replayed and what to do, else what to do now. */
    private String words(boolean paused, boolean redo) {
        if (notice != null) {
            if (RecordRule.NO_DOTS.equals(notice)) return notice + (redo ? " Tap Try again and draw slowly, dot by dot." : " Lock the phone and draw the pattern again, slowly.");
            return notice + (redo ? " Tap Try again." : " Tap ✕ and start again.");
        }
        if (paused) return "Paused – nothing is recorded. Tap Resume to go on.";
        return "Enter your code or pattern, then tap Save." + (redo ? "" : " Typed a wrong number? Tap ✕ and start again.");
    }

    /** One line in the small text window under the pill (a new one replaces it), gone after RecordPlace.showMs. */
    private void showText(String line) {
        hideText();
        if (line == null || line.isEmpty()) return;
        TextView view = new TextView(context);
        view.setText(line);
        view.setTextColor(Color.WHITE);
        view.setTextSize(TypedValue.COMPLEX_UNIT_PX, fontPx(13));
        view.setMaxLines(4);
        view.setEllipsize(TextUtils.TruncateAt.END);
        view.setMaxWidth(Math.max(px(120), Math.min(screenW - px(24), px(340))));
        view.setPadding(px(10), px(6), px(10), px(6));
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(INK);
        shape.setCornerRadius(px(10));
        view.setBackground(shape);
        WindowManager.LayoutParams at = new WindowManager.LayoutParams(WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY, TEXT_FLAGS, PixelFormat.TRANSLUCENT);
        at.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        at.y = RecordPlace.textY(barParams == null ? 0 : barParams.y, barH, px(6));
        inScreen(at);
        try { windows.addView(view, at); text = view; } catch (RuntimeException refused) { return; /* the pill and the frame still show the state */ }
        main.postDelayed(textGone, RecordPlace.showMs(line));
    }

    private void hideText() {
        main.removeCallbacks(textGone);
        if (text == null) return;
        try { windows.removeView(text); } catch (RuntimeException gone) { /* already gone */ }
        text = null;
    }

    /** Start (main thread): read the screen the person set up, then record – the frame comes up, the pill turns red and shows Save. */
    private void start() {
        if (session.phase() != RecordSession.Phase.WAITING || bar == null) return;
        if (!listener.starting()) return;
        if (!session.start(System.nanoTime())) return;
        notice = null;
        frame(true);
        refill();
        showText(hint());
    }

    /** Pause: nothing done from now on is recorded; the frame turns grey. */
    private void pause() {
        if (!session.pause(System.nanoTime())) return;
        tint(GREY);
        refill();
        showText(hint());
    }

    /** Resume: the same take goes on; the frame is red again. */
    private void resume() {
        if (!session.resume(System.nanoTime())) return;
        tint(RED);
        refill();
        showText(hint());
    }

    /** The frame on (four 3 dp strips no touch can hit) or off. A strip Android refuses is left out: the frame is only a sign. */
    private void frame(boolean on) {
        for (View strip : frame) {
            try { windows.removeView(strip); } catch (RuntimeException gone) { /* already gone */ }
        }
        frame.clear();
        if (!on) return;
        int thick = Math.max(1, px(3)), all = WindowManager.LayoutParams.MATCH_PARENT;
        int[][] sides = { { all, thick, Gravity.TOP | Gravity.LEFT }, { all, thick, Gravity.BOTTOM | Gravity.LEFT },
                { thick, all, Gravity.TOP | Gravity.LEFT }, { thick, all, Gravity.TOP | Gravity.RIGHT } };
        for (int[] side : sides) {
            View strip = new View(context);
            strip.setBackgroundColor(RED);
            WindowManager.LayoutParams place = new WindowManager.LayoutParams(side[0], side[1],
                    WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY, FRAME_FLAGS, PixelFormat.TRANSLUCENT);
            place.gravity = side[2];
            try { windows.addView(strip, place); frame.add(strip); } catch (RuntimeException refused) { /* the pill still says it records */ }
        }
    }

    private void tint(int color) {
        for (View strip : frame) strip.setBackgroundColor(color);
    }

    /** A compact button with its word, 36 dp high: the primary one white with dark text, the others outlined. */
    private TextView button(String label, String spoken, boolean primary, Runnable action) {
        TextView button = new TextView(context);
        button.setText(label);
        button.setContentDescription(spoken); // TalkBack: "Cancel", not "cross"
        button.setTextSize(TypedValue.COMPLEX_UNIT_PX, fontPx(14));
        button.setTypeface(Typeface.DEFAULT_BOLD);
        button.setGravity(Gravity.CENTER);
        button.setSingleLine(true);
        button.setIncludeFontPadding(false);
        int side = label.length() == 1 ? 0 : px(10);
        button.setPadding(side, 0, side, 0);
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(px(18));
        if (primary) { shape.setColor(Color.WHITE); button.setTextColor(GREEN); }
        else { shape.setColor(Color.TRANSPARENT); shape.setStroke(Math.max(1, Math.round(1.5f * dp)), Color.WHITE); button.setTextColor(Color.WHITE); }
        button.setBackground(shape);
        button.setOnClickListener((view) -> action.run());
        return button;
    }

    /** The pill: when the phone turns it is placed anew for the new width (refill measures and places it). */
    private final class Pill extends LinearLayout {
        Pill(Context context) { super(context); }

        @Override protected void onConfigurationChanged(Configuration config) {
            super.onConfigurationChanged(config);
            post(() -> { if (!saying) refill(); });
        }
    }
}
