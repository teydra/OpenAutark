// Owns: the one native line above the PC's UI that says an update is there and carries it out: text, one button, a
// close mark and a thin progress line with the real download percent. A fixed cell: it appears once when an update is
// found; while it shows, a step only changes its text, the button's label and the progress – nothing moves, except that
// a sentence too long for the 52 dp row makes it taller: the sentence is never cut (S9 at density 640, 30.11.2026:
// "Confirm the update in" without "Android's dialog").
// Once a person pressed Update, the same steps stand on the app's own screen instead (UpdateScreen), and the line is away.
// Never: decides about updates (UpdateCheck), downloads (SelfUpdate) or covers the web UI for an update nobody pressed.
package com.teydralab.autark.android;

import android.app.Activity;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

final class UpdateBar {
    /** One step of an update as the bar shows it; SelfUpdate reports through this on the main thread. */
    interface Progress {
        /** percent: 0–100 shows the progress line, -1 hides it; action null hides the button (its cell stays). */
        void step(String text, int percent, String action, Runnable onAction);
    }

    final LinearLayout view;
    private final TextView line;
    private final Button button;
    private final ProgressBar progress;
    private Runnable onAction;
    private boolean closed;
    private final Activity activity;
    private UpdateScreen screen;

    UpdateBar(Activity activity) {
        this.activity = activity;
        float density = activity.getResources().getDisplayMetrics().density;
        boolean dark = (activity.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int background = dark ? Color.rgb(0x1E, 0x2A, 0x27) : Color.rgb(0xE6, 0xF0, 0xED);
        int foreground = dark ? Color.rgb(0xEE, 0xF4, 0xF2) : Color.rgb(0x10, 0x22, 0x1E);
        view = new LinearLayout(activity);
        view.setOrientation(LinearLayout.VERTICAL);
        view.setBackgroundColor(background);
        view.setVisibility(View.GONE);
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setBaselineAligned(false); // by baseline a three-line sentence would make the row taller than the sentence
        row.setMinimumHeight(px(density, 52));
        row.setPadding(px(density, 16), 0, px(density, 4), 0);
        line = new TextView(activity);
        line.setTextColor(foreground);
        line.setTextSize(14);
        row.addView(line, new LinearLayout.LayoutParams(0, -2, 1));
        button = new Button(activity, null, android.R.attr.borderlessButtonStyle);
        button.setAllCaps(false);
        button.setTypeface(Typeface.DEFAULT_BOLD);
        button.setTextColor(dark ? Color.rgb(0x8F, 0xD3, 0xC2) : Color.rgb(0x2C, 0x66, 0x5A));
        button.setMinWidth(px(density, 72)); // the sentence gets the room: 134 dp of a 270 dp screen beside "Install"
        button.setMinimumWidth(px(density, 72));
        button.setOnClickListener((clicked) -> { if (onAction != null) onAction.run(); });
        row.addView(button, new LinearLayout.LayoutParams(-2, -2));
        TextView close = new TextView(activity);
        close.setText("×");
        close.setTextSize(22);
        close.setTextColor(foreground);
        close.setGravity(Gravity.CENTER);
        close.setContentDescription("Hide until the next start");
        close.setOnClickListener((clicked) -> { closed = true; view.setVisibility(View.GONE); });
        row.addView(close, new LinearLayout.LayoutParams(px(density, 44), px(density, 48)));
        view.addView(row, new LinearLayout.LayoutParams(-1, -2));
        progress = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setVisibility(View.INVISIBLE);
        view.addView(progress, new LinearLayout.LayoutParams(-1, px(density, 4)));
    }

    /** The app's own update screen in `page`'s place; it goes into the same column right behind it. */
    View screen(View page) {
        screen = new UpdateScreen(activity, page);
        return screen.view;
    }

    /** Back: a person who would rather go on leaves the update to itself. */
    boolean back() {
        if (screen == null || !screen.shown()) return false;
        SelfUpdate.later();
        return true;
    }

    /** Shows a step (main thread). An update the person hid stays hidden until the next start, unless it is running. */
    void step(String text, int percent, String action, Runnable onAction) {
        if (screen != null && SelfUpdate.covers()) {
            closed = false;
            view.setVisibility(View.GONE);
            screen.step(text, percent, action, onAction);
            return;
        }
        if (screen != null) screen.hide();
        boolean running = percent >= 0 || action == null;
        if (closed && !running) return;
        if (running) closed = false;
        line.setText(text);
        this.onAction = onAction;
        button.setText(action == null ? "" : action);
        button.setVisibility(action == null ? View.INVISIBLE : View.VISIBLE);
        progress.setVisibility(percent >= 0 ? View.VISIBLE : View.INVISIBLE);
        if (percent >= 0) progress.setProgress(percent);
        view.setVisibility(View.VISIBLE);
    }

    /** Takes the line away until the next step (main thread). */
    void hide() { view.setVisibility(View.GONE); }

    boolean shown() { return view.getVisibility() == View.VISIBLE; }

    private static int px(float density, int dp) { return Math.round(dp * density); }
}
