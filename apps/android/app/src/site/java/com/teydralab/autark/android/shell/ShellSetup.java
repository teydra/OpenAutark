package com.teydralab.autark.android.shell;

// The page "Full access": the person's switch for it, the one set-up on the phone step by step, how it stands, and the way off.
// Owns: the approval with a strong biometric (per company), the jumps to Android's own pages, and the words for what failed.
// Never: switches anything on without that approval, lets an agent see the page (FLAG_SECURE), or pairs and starts itself
// (ShellPairing, ShellReturn).

import android.annotation.TargetApi;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.format.DateUtils;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import com.teydralab.autark.android.AgentsHere;
import com.teydralab.autark.android.phoneuse.UseConsent;
import com.teydralab.autark.android.phoneuse.UseDisclosure;
import com.teydralab.autark.android.phoneuse.UseLink;
import com.teydralab.autark.android.phoneuse.UseService;
import java.io.IOException;

@TargetApi(31) // opened() sends everybody else away
public final class ShellSetup extends Activity {
    private static final String DEVICE = "device";
    private static final String AWAY = "Autark is not connected with this company right now. Open Autark, wait until it is, and tap Turn on again.";
    private static final boolean SAMSUNG = "samsung".equalsIgnoreCase(Build.MANUFACTURER);
    /** The person's own Connect: it runs on when the page is closed or turned. */
    private static volatile boolean connecting;
    private static volatile String failed;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable watch = this::watch;
    private String device, shown;
    /** Why "Turn on" did not go through; it stands under that button. */
    private String refusal;
    private CancellationSignal auth;
    private LinearLayout form;

    static Intent intent(Context context, String device) { return new Intent(context, ShellSetup.class).putExtra(DEVICE, device); }

    /** Developer options, at the row "Wireless debugging": Android has no way to open its page directly. */
    static Intent debuggingPage() {
        Bundle row = new Bundle();
        row.putString(":settings:fragment_args_key", "toggle_adb_wireless");
        return new Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS).putExtras(row).putExtra(":settings:show_fragment_args", row);
    }

    /** Back over Android's settings; the accessibility service may start a page from behind. */
    static void front(Context context, String device) {
        UseService service = UseService.current();
        (service != null ? service : context).startActivity(intent(context, device)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
    }

    static String words(Throwable broken) {
        if (broken instanceof AdbFailure) switch (((AdbFailure) broken).kind) {
            case TOO_OLD: return "This needs Android 12 or newer.";
            case NOT_THERE: return broken.getCause() instanceof SecurityException ? "Wireless debugging is still off." : "Wireless debugging did not come on. Connect the phone to Wi-Fi and try again.";
            case NOT_PAIRED: return "Android does not know Autark any more. Please pair it again.";
            case KEY: return "The phone's key store did not answer. Restart the phone and try again.";
            default: break;
        }
        return "The phone's debugging did not answer. Please try again.";
    }

    // ---------------------------------------------------------------- the page

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        setTitle("Full access");
        opened(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); opened(intent); }

    private void opened(Intent intent) {
        device = intent.getStringExtra(DEVICE);
        shown = refusal = null;
        if (!FullAccess.available(this) || device == null || !ShellState.granted(this, device) && !current()) finish();
    }

    /** The company the phone is linked with now is the only one that can be switched on. */
    private boolean current() {
        UseLink link = UseLink.linked();
        return device != null && link != null && device.equals(link.deviceId());
    }

    @Override protected void onResume() { super.onResume(); UseService.appFront(true); watch(); }

    @Override protected void onPause() { main.removeCallbacks(watch); UseService.appFront(false); super.onPause(); }

    @Override protected void onDestroy() { if (auth != null) auth.cancel(); super.onDestroy(); }

    /** Drawn again only when something it shows changed, so a button never goes from under a finger. While it is off only "Turn on"
     *  stands there: a helper that came back in that second took the tap with it (run 51270176509, Android 16 and 17). */
    private void watch() {
        main.removeCallbacks(watch);
        String now = !ShellState.granted(this, device) ? "off" : phoneUse() + " " + AgentsHere.screen(this) + " " + ShellState.paired(this) + " " + ShellDoor.here() + " " + ShellReturn.why()
            + " " + ShellPairing.doing() + " " + ShellPairing.failed() + " " + connecting + " " + failed + " " + developer() + " " + ShellState.byHand(this);
        if (!now.equals(shown)) { shown = now; render(); }
        main.postDelayed(watch, 1_000);
    }

    private boolean phoneUse() { return UseService.current() != null && UseConsent.agreed(this) && AgentsHere.screen(this); }

    /** From Android 17 on an app always reads 0 here; the step then only stands there without need. */
    private boolean developer() { return Settings.Global.getInt(getContentResolver(), Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1; }

    private void render() {
        form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        int px = (int) (24 * getResources().getDisplayMetrics().density);
        form.setPadding(px, px * 2, px, px);
        text("Full access", 24);
        text("Lets this company's AI agents on linked PCs work on this phone with the rights Android gives its own debugging: open apps on a second screen while you use yours, run commands, install apps and copy files. "
            + "It works wherever the phone is, over Autark's own connection, and only while phone use is on. Turn it off here at any time: what agents still run then ends, what they installed or changed stays.");
        if (!ShellState.granted(this, device)) {
            button("Turn on", this::approve);
            if (refusal != null) text(refusal);
        } else {
            granted();
            button("Turn off", () -> { FullAccess.off(this, device); failed = null; watch(); });
        }
        ScrollView scroll = new ScrollView(this);
        scroll.addView(form);
        setContentView(scroll);
    }

    private void granted() {
        ShellWhy why = ShellReturn.why();
        String doing = connecting ? "Connecting…" : ShellPairing.doing(), wrong = failed != null && why != ShellWhy.PAIR ? failed : ShellPairing.failed();
        if (!AgentsHere.screen(this)) {
            text("Agents may not use this phone's screen and apps.", 18);
            text("Full access needs that. Turn it on under Settings, Devices, Agents on this phone.");
            button("Back", this::finish);
        } else if (!phoneUse()) {
            text("Phone use is off. Full access needs it.", 18);
            button("Turn on phone use", () -> startActivity(new Intent(this, UseDisclosure.class)));
        } else if (ShellDoor.here()) {
            text("It is on.", 18);
            text(Build.VERSION.SDK_INT < 33 ? "After a restart Android asks you once: come back here on Wi-Fi and tap Connect."
                : ShellState.byHand(this) ? "After a restart this version of Android needs you once: on Wi-Fi, switch on Wireless debugging, come back here and tap Connect."
                : "After a restart it comes back by itself, as soon as the phone is on this Wi-Fi.");
            long used = ShellState.usedBy(this).equals(device) ? ShellState.used(this) : 0;
            if (used != 0) text("Last used " + DateUtils.getRelativeTimeSpanString(used, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS));
        } else if (doing != null) {
            text(doing, 18);
            if (ShellPairing.waiting()) steps();
        } else if (ShellState.paired(this) == 0 || why == ShellWhy.PAIR) {
            text(why == ShellWhy.PAIR ? "Please pair it again" : "Once, on Wi-Fi:", 18);
            if (why == ShellWhy.PAIR) text("Android forgets Autark when the phone was away from its Wi-Fi for more than a week and then restarted.");
            if (wrong != null) text(wrong);
            steps();
        } else if (why == ShellWhy.HAND || ShellState.byHand(this)) {
            text("It is not running.", 18);
            if (wrong != null) text(wrong);
            text("Android lets only you switch on Wireless debugging. On Wi-Fi: open it, switch it on, come back here and tap Connect.");
            button("Open Wireless debugging", this::open);
            button("Connect", this::connect);
        } else {
            text("It is not running.", 18);
            if (wrong != null) text(wrong);
            text(Build.VERSION.SDK_INT < 33 ? "It ended with the restart. On Wi-Fi, tap Connect, then Allow."
                : why == ShellWhy.SETUP ? "Debugging is off on this phone. On Wi-Fi, tap Connect to switch it on again."
                : "It ended with the restart. It comes back by itself on a Wi-Fi where you used it before. On another one, tap Connect.");
            if (SAMSUNG) text("If it keeps ending when a cable goes in or out: Developer options, Default USB configuration, No data transfer.");
            button("Connect", this::connect);
            if (wrong != null) button("Open Wireless debugging", this::pair); // a new pairing also helps where the old key does not answer
        }
    }

    private void steps() {
        if (!developer()) {
            text("1. Developer options", 18);
            text("If they are not on yet: tap Build number seven times" + (SAMSUNG ? " (under Software information)" : "") + ", then come back here.");
            button("Open About phone", () -> go(new Intent(Settings.ACTION_DEVICE_INFO_SETTINGS)));
        }
        text(developer() ? "Wireless debugging" : "2. Wireless debugging", 18);
        text("Tap the words Wireless debugging, switch it on and allow this Wi-Fi. Then tap Pair device with pairing code. Autark reads the code and brings you back here.");
        if (SAMSUNG) text("If a switch stays grey, turn off Auto Blocker first: Settings, Security and privacy.");
        if (Protected.on(this)) text("Advanced Protection is on. Android allows no debugging while it is.");
        button("Open Wireless debugging", this::pair);
    }

    private void text(String line) { text(line, 15); }

    private void text(String line, int size) {
        TextView view = new TextView(this);
        view.setTextSize(size);
        view.setText(line);
        view.setPadding(0, 0, 0, form.getPaddingLeft() / 2);
        form.addView(view);
    }

    private void button(String name, Runnable tap) {
        Button view = new Button(this);
        view.setText(name);
        view.setAllCaps(false);
        view.setFilterTouchesWhenObscured(true);
        view.setOnClickListener(v -> tap.run());
        form.addView(view);
    }

    // ---------------------------------------------------------------- the taps

    private void pair() {
        failed = null;
        ShellPairing.begin(this, device);
        go(debuggingPage());
    }

    /** Paired already, only the switch is the person's: no pairing begins, so Connect stands here when they are back. */
    private void open() {
        failed = null;
        Context app = getApplicationContext();
        new Thread(() -> ShellReturn.pairing(app), "full-access-before").start();
        go(debuggingPage());
    }

    private void go(Intent page) {
        try { startActivity(page); } catch (ActivityNotFoundException missing) { failed = "Open Android's Settings and search for it there."; watch(); }
    }

    private void connect() {
        if (connecting) return;
        connecting = true;
        failed = null;
        Context app = getApplicationContext();
        new Thread(() -> {
            try { ShellReturn.connect(app); } catch (IOException broken) { failed = words(broken); } finally { connecting = false; }
        }, "full-access-connect").start();
        watch();
    }

    private void approve() {
        if (auth != null && !auth.isCanceled()) return;
        refusal = null;
        if (!current()) { refused(AWAY); return; }
        auth = new CancellationSignal();
        try {
            new BiometricPrompt.Builder(this).setTitle("Turn on full access")
                .setSubtitle("Confirm that this company's agents may work on this phone with debugging rights")
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                .setNegativeButton("Cancel", getMainExecutor(), (dialog, button) -> auth = null)
                .build().authenticate(auth, getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) { approved(); }
                    @Override public void onAuthenticationError(int code, CharSequence error) { auth = null; refused(String.valueOf(error)); }
                });
        } catch (RuntimeException none) { auth = null; refused("Set up a fingerprint in Android's Settings first."); }
    }

    private void approved() {
        auth = null;
        if (!current()) { refused(AWAY); return; } // the link went while the finger was asked for
        if (isFinishing() || isDestroyed()) return;
        ShellState.grant(this, device);
        ShellReturn.start(this);
        watch();
    }

    private void refused(String line) {
        refusal = line;
        if (!isFinishing() && !isDestroyed()) render();
    }

    /** Android 16's strictest mode, which forbids debugging. */
    private static final class Protected {
        static boolean on(Context context) {
            if (Build.VERSION.SDK_INT < 36) return false;
            android.security.advancedprotection.AdvancedProtectionManager mode = context.getSystemService(android.security.advancedprotection.AdvancedProtectionManager.class);
            try { return mode != null && mode.isAdvancedProtectionEnabled(); } catch (RuntimeException refused) { return false; }
        }
    }
}
