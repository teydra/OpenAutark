// Owns: the app's own screen while an update a person pressed runs (owner 2.1.2027: the Autark logo, no strange circle): the
// logo that draws itself (AutarkLoader), what happens now, the download's real percent, and "Keep using Autark". It stands in
// the page's place below an incoming call, in the pairing screens' tones, until Android closes the app for the install or the
// update ends. UpdateBar feeds it the same steps as its line.
// Never: appears for an update that loads by itself, decides anything about it (SelfUpdate), or shows a made-up progress.
package com.teydralab.autark.android;

import android.app.Activity;
import android.content.Context;
import android.content.res.ColorStateList;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import com.teydralab.autark.android.pair.PairLook;

final class UpdateScreen {
    final LinearLayout view;
    private final Activity activity;
    private final View page;
    private final PairLook look;
    private final TextView line, action, later;
    private final ProgressBar progress;
    private Runnable onAction;

    UpdateScreen(Activity activity, View page) {
        this.activity = activity;
        this.page = page;
        look = new PairLook(activity);
        view = look.column(look.bg);
        view.setGravity(Gravity.CENTER_HORIZONTAL);
        view.setVisibility(View.GONE);
        view.addView(new View(activity), PairLook.fill());
        view.addView(new AutarkLoader(activity, look.ink), new LinearLayout.LayoutParams(look.dp(112), look.dp(112)));
        view.addView(look.text("Updating Autark", 22, look.ink, true), look.spaced(32, 0));
        line = look.text("", 15, look.muted, false);
        line.setMinLines(2); // a longer sentence moves nothing
        view.addView(line, look.spaced(8, 0));
        progress = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setProgressTintList(ColorStateList.valueOf(look.link));
        LinearLayout.LayoutParams bar = new LinearLayout.LayoutParams(look.dp(240), look.dp(4));
        bar.topMargin = look.dp(16);
        view.addView(progress, bar);
        view.addView(new View(activity), PairLook.fill());
        action = look.primary("", () -> { if (onAction != null) onAction.run(); });
        view.addView(action, look.spaced(8, 56));
        later = look.quiet("Keep using Autark", look.link, SelfUpdate::later);
        view.addView(later, look.spaced(8, 48));
    }

    /** One step, as UpdateBar.Progress has it. While Android installs there is nothing to press. */
    void step(String text, int percent, String label, Runnable run) {
        line.setText(text);
        onAction = run;
        progress.setVisibility(percent >= 0 && percent < 100 ? View.VISIBLE : View.INVISIBLE);
        if (percent >= 0) progress.setProgress(percent);
        action.setText(label == null ? "" : label);
        action.setVisibility(label == null ? View.INVISIBLE : View.VISIBLE);
        later.setVisibility(percent == 100 && label == null ? View.INVISIBLE : View.VISIBLE);
        if (shown()) return;
        InputMethodManager keyboard = (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
        if (keyboard != null) keyboard.hideSoftInputFromWindow(page.getWindowToken(), 0);
        page.setVisibility(View.GONE);
        view.setVisibility(View.VISIBLE);
        SystemBars.cover(look.bg);
    }

    void hide() {
        if (!shown()) return;
        view.setVisibility(View.GONE);
        page.setVisibility(View.VISIBLE);
        SystemBars.cover(null);
    }

    boolean shown() { return view.getVisibility() == View.VISIBLE; }
}
