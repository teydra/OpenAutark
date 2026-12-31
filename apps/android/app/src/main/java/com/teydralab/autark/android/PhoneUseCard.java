// Owns: the large in-app card of the request "Let the AI use this phone" while Autark is open in front (owner/Konrad
// 24.11.2026, #821): a native dialog – it works with an empty web page and an unreachable PC – with the title, one line of
// what is missing and one primary button, which opens the guided screen (UseDisclosure). "Not now" (or Back) closes the
// card and keeps the notification. The same card, without a request, for whoever agreed and has no Autark Control yet
// (moved): until "Not now", at most three times. One card at a time; it closes with its activity.
// Never: starts a download or opens settings without the tap, or turns phone use on.
package com.teydralab.autark.android;

import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import com.teydralab.autark.android.phoneuse.UseConsent;
import com.teydralab.autark.android.phoneuse.UseDisclosure;
import java.util.function.Consumer;

final class PhoneUseCard {
    private static AlertDialog open;
    private static long notNowAt;

    private PhoneUseCard() {}

    /** Shows the card on `activity` unless one is up or the person just said "Not now" (main thread). */
    static void show(MainActivity activity) { show(activity, declined -> {}); }

    /** `answered`: what the person did with it, true for "Not now"; not called when the card goes with its activity (a phone being unfolded). */
    private static void show(MainActivity activity, Consumer<Boolean> answered) {
        if (!PhoneUseAskRule.cardDue(activity.inFront(), open != null && open.isShowing(), System.currentTimeMillis(), notNowAt)) return;
        boolean agreed = UseConsent.agreed(activity), there = UseConsent.available(activity);
        boolean dark = (activity.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int background = dark ? Color.rgb(0x1E, 0x2A, 0x27) : Color.WHITE;
        int foreground = dark ? Color.rgb(0xEE, 0xF4, 0xF2) : Color.rgb(0x10, 0x22, 0x1E);
        float density = activity.getResources().getDisplayMetrics().density;
        int pad = (int) (24 * density);
        LinearLayout column = new LinearLayout(activity);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(pad, pad, pad, pad / 2);
        TextView title = new TextView(activity);
        title.setText(PhoneUseAskRule.TITLE);
        title.setTextSize(24);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setTextColor(foreground);
        column.addView(title);
        TextView body = new TextView(activity);
        body.setText(PhoneUseAskRule.line(agreed, there));
        body.setTextSize(17);
        body.setTextColor(foreground);
        body.setLineSpacing(0, 1.15f);
        body.setPadding(0, pad / 2, 0, pad / 2);
        column.addView(body);
        Button go = new Button(activity);
        go.setText(PhoneUseAskRule.button(agreed, there));
        go.setAllCaps(false);
        go.setTextSize(18);
        go.setTextColor(Color.WHITE);
        GradientDrawable fill = new GradientDrawable();
        fill.setColor(0xFFFF4F00);
        fill.setCornerRadius(14 * density);
        go.setBackground(fill);
        column.addView(go, new LinearLayout.LayoutParams(-1, (int) (60 * density)));
        Button later = new Button(activity);
        later.setText(PhoneUseAskRule.NOT_NOW);
        later.setAllCaps(false);
        later.setTextColor(foreground);
        later.setBackgroundColor(Color.TRANSPARENT);
        column.addView(later, new LinearLayout.LayoutParams(-1, (int) (52 * density)));
        ScrollView scroll = new ScrollView(activity);
        scroll.addView(column);
        AlertDialog dialog = new AlertDialog.Builder(activity).setView(scroll).create();
        GradientDrawable card = new GradientDrawable();
        card.setColor(background);
        card.setCornerRadius(20 * density);
        Window window = dialog.getWindow();
        if (window != null) window.setBackgroundDrawable(card);
        dialog.setOnCancelListener(view -> { notNowAt = System.currentTimeMillis(); answered.accept(false); }); // Back or a tap outside: away for now
        later.setOnClickListener(view -> { notNowAt = System.currentTimeMillis(); answered.accept(true); dialog.dismiss(); });
        go.setOnClickListener(view -> { answered.accept(false); dialog.dismiss(); guide(activity); });
        open = dialog;
        try {
            dialog.show();
            if (window != null) window.setLayout((int) (activity.getResources().getDisplayMetrics().widthPixels * 0.94f), ViewGroup.LayoutParams.WRAP_CONTENT);
            if (window != null) window.setGravity(Gravity.CENTER);
        } catch (RuntimeException error) { open = null; /* the activity is going: the notification stays */ }
    }

    /** The app came to the front: whoever agreed to phone use while it was part of the app hears that Autark Control is still to come. */
    static void moved(MainActivity activity) {
        if (!HandFetch.BUILT || !UseConsent.agreed(activity) || UseConsent.available(activity)) return;
        SharedPreferences said = activity.getSharedPreferences("phone-use-disclosure", Context.MODE_PRIVATE);
        int before = said.getInt("moved-answered", said.getBoolean("moved", false) ? 1 : 0); // 0.3.78 kept only that it had been on the screen
        if (!PhoneUseAskRule.movedDue(said.getBoolean("moved-declined", false), before)) return;
        activity.getWindow().getDecorView().post(() -> { // a dialog wants the window to be in front
            if (!activity.inFront()) return;
            show(activity, declined -> said.edit().putBoolean("moved-declined", declined).putInt("moved-answered", before + 1).apply());
        });
    }

    /** The guided screen, at the step that is missing. */
    static void guide(MainActivity activity) {
        PhoneUseAsk.cancel(activity); // the tap is the answer to the notification, too
        try { activity.startActivity(new Intent(activity, UseDisclosure.class)); } catch (RuntimeException error) { /* the notification posts again with the next request */ }
    }

    /** The activity goes: its card goes with it. */
    static void close() {
        AlertDialog dialog = open;
        open = null;
        if (dialog != null) { try { dialog.dismiss(); } catch (RuntimeException error) { /* already gone */ } }
    }
}
