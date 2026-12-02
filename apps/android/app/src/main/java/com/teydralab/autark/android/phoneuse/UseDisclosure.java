// Owns: the prominent disclosure screen for phone use – shown inside the app before Android's Accessibility settings are
// opened (the enable notification and a service the person switched on by hand both lead here first). "Agree and continue"
// stores the agreement (UseConsent) and opens Accessibility settings unless the service is already on; "Not now" stores nothing, and if the service is
// already on it is switched off again. Someone who agreed before (the service off again, e.g. the app's pull) goes
// straight on to the settings with a toast that says what to switch there (S9 check 27.11.2026: no silent jump).
// Wording: DisclosureText. Never: opens settings without the tap, or reads anything.
package com.teydralab.autark.android.phoneuse;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.provider.Settings;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.util.Locale;

public final class UseDisclosure extends Activity {
    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        boolean german = UiLang.german(this);
        if (UseConsent.agreed(this)) { // agreed before, the service is off: settings with one line of what to do there
            String section = DisclosureText.section(german, android.os.Build.MANUFACTURER, android.os.Build.VERSION.SDK_INT);
            Toast.makeText(getApplicationContext(), DisclosureText.turnOn(german, section), Toast.LENGTH_LONG).show();
            openSettings();
            finish();
            return;
        }
        float density = getResources().getDisplayMetrics().density;
        int pad = (int) (20 * density);
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(pad, pad, pad, pad);
        TextView title = new TextView(this);
        title.setText(DisclosureText.title(german));
        title.setTextSize(22);
        title.setTextColor(Color.BLACK);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        column.addView(title);
        TextView body = new TextView(this);
        body.setText(DisclosureText.body(german));
        body.setTextSize(15);
        body.setTextColor(Color.rgb(0x22, 0x22, 0x22));
        body.setLineSpacing(0, 1.15f);
        body.setPadding(0, pad / 2, 0, pad / 2);
        column.addView(body);
        if (android.os.Build.VERSION.SDK_INT >= 33) { // Android 13+ greys the switch out for an app from outside the store
            TextView restricted = new TextView(this);
            restricted.setText(DisclosureText.restricted(german));
            restricted.setTextSize(14);
            restricted.setTextColor(Color.rgb(0x44, 0x44, 0x44));
            restricted.setLineSpacing(0, 1.15f);
            restricted.setPadding(0, 0, 0, pad / 2);
            column.addView(restricted);
        }
        // task_244tjyzf (S9, 270 dp: the text ran 3.6 screens with the buttons only at its end): the text scrolls with its
        // bar always shown, the two buttons stay fixed below it
        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.VERTICAL);
        buttons.setPadding(pad, pad / 2, pad, pad / 2);
        buttons.setBackgroundColor(Color.rgb(0xF4, 0xF4, 0xF4));
        Button agree = new Button(this);
        agree.setText(DisclosureText.agree(german));
        agree.setAllCaps(false);
        // the service already on (switched on by hand, then here): agreeing is all – no settings jump
        agree.setOnClickListener(view -> { UseConsent.agree(this); UseService.notifyChanged(); if (UseService.current() == null) openSettings(); finish(); });
        buttons.addView(agree, new LinearLayout.LayoutParams(-1, (int) (52 * density)));
        Button decline = new Button(this);
        decline.setText(DisclosureText.decline(german));
        decline.setAllCaps(false);
        decline.setOnClickListener(view -> { UseService.turnOff(); finish(); });
        buttons.addView(decline, new LinearLayout.LayoutParams(-1, (int) (52 * density)));
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.WHITE);
        scroll.setFillViewport(true);
        scroll.setVerticalScrollBarEnabled(true);
        scroll.setScrollbarFadingEnabled(false);
        scroll.addView(column);
        LinearLayout screen = new LinearLayout(this);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setBackgroundColor(Color.WHITE);
        screen.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1f));
        screen.addView(buttons, new LinearLayout.LayoutParams(-1, -2));
        setContentView(screen);
    }

    // task_244tjyzf: the resting to-do dot steps aside while this screen is in front, as in the app (DotDodge), so it
    // covers none of the words
    @Override protected void onResume() { super.onResume(); UseService.appFront(true); }
    @Override protected void onPause() { UseService.appFront(false); super.onPause(); }

    /** Accessibility settings, asked to scroll to and mark Autark's row (the keys Android's Settings app reads for a
     *  search hit; one that does not know them just opens the list). */
    private void openSettings() {
        String row = new ComponentName(this, UseService.class).flattenToString();
        Bundle args = new Bundle();
        args.putString(":settings:fragment_args_key", row);
        Intent settings = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
                .putExtra(":settings:fragment_args_key", row)
                .putExtra(":settings:show_fragment_args", args);
        try { startActivity(settings); } catch (RuntimeException error) { /* no settings screen */ }
    }
}
