// Owns: the one way in to phone control, one step on the screen at a time (UseGuide has the order and the words): the prominent disclosure
// with "Agree and continue", then the control add-on (HandFetch gets it, Android asks), then its switch in Android's Accessibility settings
// and, where Android refuses it, how to allow it, then its second switch for calls, which can be skipped. Each time the person is back it looks again and goes on where they are; what is done is
// never asked again, and with everything on it closes. "Not now" changes nothing; not agreed and the switch already on by hand, it goes off again.
// Opened by a tapped moon (MOON; 29.12.2026) the first step says why Moonwalk needs it, also when it gives agents the phone back
// that the person had taken (AgentsHere).
// Never: opens a setting or fetches something without the person's tap, or reads anything.
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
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
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import com.teydralab.autark.android.AgentsHere;
import com.teydralab.autark.android.CallWatch;
import com.teydralab.autark.android.HandFetch;
import com.teydralab.autark.android.InstallHint;
import com.teydralab.autark.hand.HandCode;

public final class UseDisclosure extends Activity {
    /** A tapped moon opened it, and starts once everything is on (BubblePull.askMoon). */
    static final String MOON = "moon";
    private static final int HEAR = 1;
    /** `agreedNow`: the tap on the first step came; `setsUp`: control is being set up here, so the calls are asked for too; `skipped`: not them;
     *  the others: the person was sent there from here. */
    private boolean moon, agreedNow, setsUp, atAllow, atSwitch, atInfo, skipped, askedToHear, done;
    private UseGuide.Step shown;
    private TextView title, words, state;
    private ProgressBar bar;
    private Button go, second;
    private ScrollView scroll;

    @Override protected void onCreate(Bundle kept) {
        super.onCreate(kept);
        moon = getIntent().getBooleanExtra(MOON, false);
        if (kept != null) {
            agreedNow = kept.getBoolean("agreedNow"); atAllow = kept.getBoolean("atAllow"); atSwitch = kept.getBoolean("atSwitch");
            setsUp = kept.getBoolean("setsUp"); skipped = kept.getBoolean("skipped");
            atInfo = kept.getBoolean("atInfo"); askedToHear = kept.getBoolean("askedToHear");
        }
        build();
    }

    @Override protected void onSaveInstanceState(Bundle kept) {
        super.onSaveInstanceState(kept);
        kept.putBoolean("agreedNow", agreedNow); kept.putBoolean("atAllow", atAllow); kept.putBoolean("atSwitch", atSwitch);
        kept.putBoolean("setsUp", setsUp); kept.putBoolean("skipped", skipped);
        kept.putBoolean("atInfo", atInfo); kept.putBoolean("askedToHear", askedToHear);
    }

    private UseGuide.Step step() {
        boolean agreed = UseConsent.agreed(this) && (!moon || agreedNow || AgentsHere.screen(this));
        boolean there = HandKit.installed(this);
        return UseGuide.step(agreed, there, there || HandFetch.allowed(this), HandKit.handsOn(this), atSwitch && Build.VERSION.SDK_INT >= 33,
                !setsUp || skipped || HandKit.earsOn(this),
                moon || askedToHear || HandKit.hears(this) || checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED);
    }

    /** Shows the step the phone stands at now. */
    private void look() {
        UseGuide.Step step = step();
        if (step == UseGuide.Step.ALLOW || step == UseGuide.Step.GET || step == UseGuide.Step.SWITCH) setsUp = true;
        if (step == UseGuide.Step.SWITCH && HandKit.switchOn(this)) step = step();
        if (step == UseGuide.Step.DONE || !HandFetch.BUILT && !HandKit.installed(this) && step != UseGuide.Step.AGREE) { done = true; UseService.notifyChanged(); finish(); return; }
        String section = DisclosureText.section(Build.MANUFACTURER, Build.VERSION.SDK_INT);
        boolean fresh = step != shown, first = step == UseGuide.Step.AGREE;
        shown = step;
        title.setText(moon && first ? DisclosureText.moonTitle() : UseGuide.title(step));
        String text = first ? moon ? moonWords() : DisclosureText.body() : UseGuide.words(step, section);
        words.setText(step == UseGuide.Step.ALLOW ? InstallHint.withHint(text, Build.MANUFACTURER, Build.VERSION.SDK_INT) : text);
        boolean get = step == UseGuide.Step.GET, running = get && HandFetch.running();
        String how = get ? UseGuide.fetching(running, HandFetch.percent(), HandFetch.asks(), HandFetch.trouble()) : "";
        state.setText(how);
        state.setVisibility(how.isEmpty() ? View.GONE : View.VISIBLE);
        bar.setVisibility(running ? View.VISIBLE : View.GONE);
        bar.setProgress(Math.max(0, HandFetch.percent()));
        boolean unlocked = step == UseGuide.Step.UNLOCK && atInfo;
        go.setEnabled(!running);
        go.setText(first && UseConsent.agreed(this) ? DisclosureText.moonOn() : unlocked ? UseGuide.switchAgain() : UseGuide.button(step, get && HandFetch.trouble() != null));
        boolean calls = step == UseGuide.Step.NOTICE;
        second.setVisibility(step == UseGuide.Step.UNLOCK || calls ? View.VISIBLE : View.GONE);
        second.setText(calls ? UseGuide.skip() : unlocked ? UseGuide.button(step, false) : UseGuide.switchAgain());
        if (fresh) scroll.scrollTo(0, 0);
        HandFetch.ask(this);
    }

    /** The big button of the step on the screen. */
    private void go() {
        switch (shown) {
            case AGREE:
                agreedNow = true;
                if (moon) AgentsHere.allowMoon(this);
                UseConsent.agree(this);
                UseService.notifyChanged();
                // the tap was the yes to all of it: what needs no other answer goes on by itself
                if (step() == UseGuide.Step.GET) HandFetch.start(this);
                look();
                return;
            case ALLOW: atAllow = true; HandFetch.openAllow(this); return;
            case GET: HandFetch.start(this); return;
            case UNLOCK: if (atInfo) openSettings(); else openInfo(); return;
            case NOTICE: CallWatch.openAccess(this); return;
            case HEAR: askToHear(); return;
            default: openSettings();
        }
    }

    /** Why, what comes back with it; and the whole disclosure for someone who never agreed. */
    private String moonWords() {
        String why = DisclosureText.moonWhy();
        if (!AgentsHere.screen(this)) why += "\n\n" + DisclosureText.moonAgents();
        return UseConsent.agreed(this) ? why : why + "\n\n" + DisclosureText.body();
    }

    /** Closed before everything was on: the moon waits no more. */
    @Override protected void onDestroy() {
        if (moon && isFinishing() && !done) BubblePull.moonStays();
        super.onDestroy();
    }

    // task_244tjyzf (S9, 270 dp: the text ran 3.6 screens with the buttons only at its end): the text scrolls with its bar always
    // shown, the buttons stay fixed below it
    private void build() {
        float density = getResources().getDisplayMetrics().density;
        int pad = (int) (20 * density);
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(pad, pad, pad, pad);
        title = text(column, 22, Color.BLACK, 0);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        words = text(column, 16, Color.rgb(0x22, 0x22, 0x22), pad / 2);
        state = text(column, 16, Color.BLACK, pad / 2);
        bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        column.addView(bar, new LinearLayout.LayoutParams(-1, -2));
        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.VERTICAL);
        buttons.setPadding(pad, pad / 2, pad, pad / 2);
        go = button(buttons, true, this::go);
        second = button(buttons, false, () -> {
            if (shown == UseGuide.Step.NOTICE) { skipped = true; look(); }
            else if (atInfo) openInfo();
            else openSettings();
        });
        button(buttons, false, () -> { if (!UseConsent.agreed(this)) UseService.turnOff(); finish(); }).setText(DisclosureText.decline());
        scroll = new ScrollView(this);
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

    private TextView text(LinearLayout into, int size, int color, int above) {
        TextView text = new TextView(this);
        text.setTextSize(size);
        text.setTextColor(color);
        text.setLineSpacing(0, 1.15f);
        text.setPadding(0, above, 0, above);
        into.addView(text);
        return text;
    }

    /** One filled button for the step, the others plain, as on the app's first screens (FirstRights). The screen stays white at night, so the letters' colours are said here. */
    private Button button(LinearLayout into, boolean main, Runnable tapped) {
        Button button = new Button(this, null, 0, main ? android.R.style.Widget_Material_Button_Colored : android.R.style.Widget_Material_Button_Borderless);
        button.setTextColor(main ? new ColorStateList(new int[][] { { android.R.attr.state_enabled }, {} }, new int[] { Color.WHITE, Color.rgb(0x55, 0x55, 0x55) }) : ColorStateList.valueOf(Color.BLACK));
        button.setTextSize(16);
        button.setAllCaps(false);
        button.setOnClickListener(view -> tapped.run());
        into.addView(button, new LinearLayout.LayoutParams(-1, (int) (52 * getResources().getDisplayMetrics().density)));
        return button;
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
    @Override protected void onResume() {
        super.onResume();
        overIt = getWindowManager().getDefaultDisplay().getDisplayId() == Display.DEFAULT_DISPLAY;
        if (overIt) UseService.appFront(true);
        HandFetch.watch(this::look);
        if (atAllow && step() == UseGuide.Step.GET) { atAllow = false; HandFetch.start(this); }
        look();
    }

    @Override protected void onPause() {
        HandFetch.watch(null);
        if (overIt) UseService.appFront(false);
        overIt = false;
        super.onPause();
    }

    /** Accessibility settings, asked to scroll to and mark the add-on's row (the keys Android's Settings app reads for a
     *  search hit; one that does not know them just opens the list), with one line of what to switch there. */
    private void openSettings() {
        atSwitch = true;
        String section = DisclosureText.section(Build.MANUFACTURER, Build.VERSION.SDK_INT);
        Toast.makeText(getApplicationContext(), moon ? DisclosureText.moonSwitch(section) : DisclosureText.turnOn(section), Toast.LENGTH_LONG).show();
        String row = HandKit.hands(this).flattenToString();
        Bundle args = new Bundle();
        args.putString(":settings:fragment_args_key", row);
        Intent settings = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
                .putExtra(":settings:fragment_args_key", row)
                .putExtra(":settings:show_fragment_args", args);
        try { startActivity(settings); } catch (RuntimeException error) { /* no settings screen */ }
    }

    /** Android's page about the add-on, where its ⋮ has "Allow restricted settings". */
    private void openInfo() {
        atInfo = true;
        try { startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", HandKit.name(this), null))); }
        catch (RuntimeException error) { look(); }
    }

    @SuppressWarnings("deprecation")
    private void askToHear() {
        askedToHear = true;
        try { startActivityForResult(new Intent().setClassName(HandKit.name(this), HandCode.ASK).putExtra(HandCode.RIGHTS, new String[] { Manifest.permission.RECORD_AUDIO }), HEAR); }
        catch (RuntimeException error) { look(); }
    }
}
