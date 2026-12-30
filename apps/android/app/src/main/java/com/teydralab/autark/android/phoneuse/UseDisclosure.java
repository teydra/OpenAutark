// Owns: the prominent disclosure screen for phone use – shown inside the app before Android's Accessibility settings are
// opened (the enable notification and a service the person switched on by hand both lead here first). "Agree and continue"
// stores the agreement (UseConsent) and opens Accessibility settings unless the service is already on; "Not now" stores nothing, and if the service is
// already on it is switched off again. Someone who agreed before (the service off again, e.g. the app's pull) goes
// straight on to the settings with a toast that says what to switch there (S9 check 27.11.2026: no silent jump).
// Opened by a tapped moon (MOON; 29.12.2026) it always stands, short for someone who agreed before: why Moonwalk needs it, what to
// switch, one button – which also gives agents the phone back where the person had taken it (AgentsHere), as it says. "Not now" there changes nothing.
// Wording: DisclosureText. Never: opens settings without the tap, or reads anything.
package com.teydralab.autark.android.phoneuse;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Display;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import com.teydralab.autark.android.AgentsHere;
import java.util.Locale;

public final class UseDisclosure extends Activity {
    /** A tapped moon opened it, and starts once everything is on (BubblePull.askMoon). */
    static final String MOON = "moon";
    private boolean moon, turnsOn;

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        moon = getIntent().getBooleanExtra(MOON, false);
        boolean agreed = UseConsent.agreed(this), off = UseService.current() == null;
        String section = DisclosureText.section(android.os.Build.MANUFACTURER, android.os.Build.VERSION.SDK_INT);
        if (agreed && !moon) { // agreed before, the service is off: settings with one line of what to do there
            Toast.makeText(getApplicationContext(), DisclosureText.turnOn(section), Toast.LENGTH_LONG).show();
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
        title.setText(moon ? DisclosureText.moonTitle() : DisclosureText.title());
        title.setTextSize(22);
        title.setTextColor(Color.BLACK);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        column.addView(title);
        TextView body = new TextView(this);
        body.setText(moon ? moonWords(section, agreed, off) : DisclosureText.body());
        body.setTextSize(15);
        body.setTextColor(Color.rgb(0x22, 0x22, 0x22));
        body.setLineSpacing(0, 1.15f);
        body.setPadding(0, pad / 2, 0, pad / 2);
        column.addView(body);
        if (android.os.Build.VERSION.SDK_INT >= 33 && (off || !moon)) { // Android 13+ greys the switch out for an app from outside the store
            TextView restricted = new TextView(this);
            restricted.setText(DisclosureText.restricted());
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
        agree.setText(agreed ? DisclosureText.moonOn() : DisclosureText.agree());
        agree.setAllCaps(false);
        // the service already on (switched on by hand, then here): agreeing is all – no settings jump
        agree.setOnClickListener(view -> {
            turnsOn = true;
            if (moon) AgentsHere.allowMoon(this);
            UseConsent.agree(this);
            UseService.notifyChanged();
            if (UseService.current() == null) {
                if (moon) Toast.makeText(getApplicationContext(), DisclosureText.moonSwitch(section), Toast.LENGTH_LONG).show();
                openSettings();
            }
            finish();
        });
        buttons.addView(agree, new LinearLayout.LayoutParams(-1, (int) (52 * density)));
        Button decline = new Button(this);
        decline.setText(DisclosureText.decline());
        decline.setAllCaps(false);
        decline.setOnClickListener(view -> { if (!agreed) UseService.turnOff(); finish(); });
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
        clearOfBars(screen);
    }

    /** Why, what comes back with it, what to switch; and the whole disclosure for someone who never agreed. */
    private String moonWords(String section, boolean agreed, boolean off) {
        String words = DisclosureText.moonWhy();
        if (!AgentsHere.screen(this)) words += "\n\n" + DisclosureText.moonAgents();
        if (off) words += "\n\n" + DisclosureText.moonSwitch(section);
        return agreed ? words : words + "\n\n" + DisclosureText.body();
    }

    /** Closed without "Turn on": the moon waits no more. */
    @Override protected void onDestroy() {
        if (moon && isFinishing() && !turnsOn) BubblePull.moonStays();
        super.onDestroy();
    }

    /** Its heading and its buttons beside the clock, the cutout and the gesture pill, not under them: from Android 15 a
     *  screen lies under the bars unless it makes room itself (2.1.101, seen on Android 16). */
    @SuppressWarnings("deprecation")
    private void clearOfBars(View screen) {
        if (Build.VERSION.SDK_INT < 30) return; // Android fits the screen between the bars by itself
        Window window = getWindow();
        window.setDecorFitsSystemWindows(false);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        screen.setOnApplyWindowInsetsListener((view, insets) -> {
            android.graphics.Insets edge = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            view.setPadding(edge.left, edge.top, edge.right, edge.bottom);
            return WindowInsets.CONSUMED;
        });
        WindowInsetsController bars = window.getDecorView().getWindowInsetsController();
        int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
        if (bars != null) bars.setSystemBarsAppearance(light, light); // dark clock on this white screen
    }

    // task_244tjyzf: the resting to-do button is hidden while this screen is in front, as in the app (DotDodge), so it
    // covers none of the words. On an agents' screen it changes nothing: the button is on the person's.
    private boolean overIt;
    @SuppressWarnings("deprecation") // getDisplay needs Android 11
    @Override protected void onResume() { super.onResume(); overIt = getWindowManager().getDefaultDisplay().getDisplayId() == Display.DEFAULT_DISPLAY; if (overIt) UseService.appFront(true); }
    @Override protected void onPause() { if (overIt) UseService.appFront(false); overIt = false; super.onPause(); }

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
