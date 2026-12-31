// Owns: the few basic rights on a new phone (30.12.2026): right after the terms and before any company, one screen each with one
// sentence why – notifications, the microphone, the bubble over other apps. Only what is still missing, and only once.
// "Not now" and Back go on; what was left out is asked again where it is first used, as before.
// Never: a right that is used later or by few (camera, contacts, files, phone control), or a screen on a phone that has a company.
package com.teydralab.autark.android;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;
import com.teydralab.autark.android.phoneuse.FloatBubble;

public final class FirstRights extends Activity {
    private static final String ASKED = "askedFirstRights", STEP = "step", SENT = "sent";
    private static final int NOTICES = 0, MICROPHONE = 1, BUBBLE = 2, END = 3;

    private int step;
    /** Android's list for the bubble was opened: back without the switch on, the screen says how to free it. */
    private boolean sent;

    /** The terms were just accepted. */
    static void offer(Activity activity) {
        if (prefs(activity).getBoolean(ASKED, false) || next(activity, NOTICES) == END) return;
        activity.startActivity(new Intent(activity, FirstRights.class));
    }

    private static SharedPreferences prefs(Activity activity) { return activity.getSharedPreferences("pairing", MODE_PRIVATE); }

    private static int next(Activity activity, int from) {
        for (int step = from; step < END; step++) if (missing(activity, step)) return step;
        return END;
    }

    private static boolean missing(Activity activity, int step) {
        if (step == NOTICES) return Build.VERSION.SDK_INT >= 33 && lacks(activity, Manifest.permission.POST_NOTIFICATIONS);
        if (step == MICROPHONE) return lacks(activity, Manifest.permission.RECORD_AUDIO);
        return FloatBubble.missing(activity);
    }

    private static boolean lacks(Activity activity, String right) { return activity.checkSelfPermission(right) != PackageManager.PERMISSION_GRANTED; }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, () -> go(step + 1));
        step = state == null ? NOTICES : state.getInt(STEP);
        sent = state != null && state.getBoolean(SENT);
        go(step);
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putInt(STEP, step);
        state.putBoolean(SENT, sent);
    }

    /** Back from Android's settings. */
    @Override protected void onRestart() {
        super.onRestart();
        if (step == BUBBLE) go(BUBBLE); // from the list: done, or how to free the switch; from app info: the list again
    }

    @Override public void onRequestPermissionsResult(int code, String[] rights, int[] results) {
        super.onRequestPermissionsResult(code, rights, results);
        if (results.length > 0 && code == step) go(step + 1); // none: Android broke its question off, the screen stays
    }

    @SuppressLint("GestureBackNavigation") @SuppressWarnings("deprecation") // Android 8 to 12; from 13 on the callback in onCreate
    @Override public void onBackPressed() { go(step + 1); }

    private void go(int from) {
        step = next(this, from);
        if (step == END) {
            prefs(this).edit().putBoolean(ASKED, true).putBoolean("askedNotifications", true).apply();
            finish();
            return;
        }
        if (step == NOTICES) show("Hear when something happens", "Autark tells you when someone writes to you, calls you or needs your answer.",
            "Allow notifications", () -> requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, NOTICES));
        else if (step == MICROPHONE) show("Talk instead of typing", "Autark needs the microphone to hear you when you dictate, call or talk to it.",
            "Allow the microphone", () -> requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, MICROPHONE));
        else if (sent && Build.VERSION.SDK_INT >= 35) show("Did Android block the switch?",
            "\"App was denied access\" is Android's protection for apps from the web. Open Autark's app info, tap \u22ee at the top, then \"Allow restricted settings\", and come back here.",
            "Open app info", () -> { sent = false; open(Settings.ACTION_APPLICATION_DETAILS_SETTINGS); });
        else show("Autark in every app", "A small bubble stays on top of your other apps, so you can write or talk to Autark at once.\n\nAndroid opens a list: choose Autark and switch it on.",
            "Open the list", () -> { sent = true; open(Settings.ACTION_MANAGE_OVERLAY_PERMISSION); });
    }

    private void open(String screen) {
        try { startActivity(new Intent(screen, Uri.parse("package:" + getPackageName()))); }
        catch (RuntimeException none) { go(step + 1); } // a phone without that screen
    }

    private void show(String title, String why, String yes, Runnable act) {
        int pad = dp(28);
        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        words.setGravity(Gravity.CENTER_VERTICAL);
        words.setPadding(pad, pad, pad, pad);
        TextView head = new TextView(this, null, 0, android.R.style.TextAppearance_Material_Headline);
        head.setText(title);
        if (Build.VERSION.SDK_INT >= 28) head.setAccessibilityHeading(true);
        words.addView(head);
        TextView body = new TextView(this, null, 0, android.R.style.TextAppearance_Material_Subhead);
        body.setText(why);
        body.setLineSpacing(0, 1.2f);
        body.setPadding(0, dp(14), 0, 0);
        words.addView(body);
        ScrollView scroll = new ScrollView(this); // large letters on a small phone
        scroll.setFillViewport(true);
        scroll.addView(words);

        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.VERTICAL);
        buttons.setPadding(pad, 0, pad, dp(20));
        buttons.addView(button(android.R.style.Widget_Material_Button_Colored, yes, act));
        buttons.addView(button(android.R.style.Widget_Material_Button_Borderless, "Not now", () -> go(step + 1)));

        LinearLayout screen = new LinearLayout(this);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1f));
        screen.addView(buttons, new LinearLayout.LayoutParams(-1, -2));
        clearOfBars(screen);
        setContentView(screen);
    }

    private Button button(int style, String text, Runnable act) {
        Button made = new Button(this, null, 0, style);
        made.setText(text);
        made.setAllCaps(false);
        made.setTextSize(16);
        made.setMinHeight(dp(52));
        made.setOnClickListener(view -> act.run());
        made.setLayoutParams(new LinearLayout.LayoutParams(-1, -2));
        return made;
    }

    /** From Android 15 a screen lies under the clock and the gesture pill unless it makes room itself. */
    private static void clearOfBars(View screen) {
        if (Build.VERSION.SDK_INT < 35) return;
        screen.setOnApplyWindowInsetsListener((view, insets) -> {
            android.graphics.Insets edge = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            view.setPadding(edge.left, edge.top, edge.right, edge.bottom);
            return WindowInsets.CONSUMED;
        });
    }

    private int dp(int size) { return Math.round(size * getResources().getDisplayMetrics().density); }
}
