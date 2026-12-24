package com.teydralab.autark.android.shell;

// The page "Full access": the person's switch for it, the one set-up on the phone step by step, how it stands, and the way off.
// Owns: the approval (per company) – a strong biometric, or without one the screen lock and then a hand on the phone (ShellTwoSteps) – and
// the jumps to Android's own pages; which sentence is true when: ShellWords.
// Never: switches anything on without that approval, takes a touch or key that no hand made for one, lets an agent see the page
// (FLAG_SECURE), or pairs and starts itself (ShellPairing, ShellReturn).

import android.annotation.TargetApi;
import android.app.Activity;
import android.app.KeyguardManager;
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
import android.os.SystemClock;
import android.provider.Settings;
import android.text.format.DateUtils;
import android.view.HapticFeedbackConstants;
import android.view.InputDevice;
import android.view.InputEvent;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityManager;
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
    private static final String DEVICE = "device", ASKED = "asked";
    private static final long AGENT_MS = 10_000;
    private static final boolean SAMSUNG = "samsung".equalsIgnoreCase(Build.MANUFACTURER);
    /** The person's own Connect: it runs on when the page is closed or turned. */
    private static volatile boolean connecting;
    private static volatile String failed;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable watch = this::watch;
    private String device, shown;
    /** Why "Turn on" did not go through; it stands under that button. */
    private String refusal;
    private TextView under;
    private CancellationSignal auth;
    /** The way without a fingerprint; its button; and that one was asked for here and did not come, so this way stands there too. */
    private final ShellTwoSteps two = new ShellTwoSteps();
    private final Runnable held = this::held;
    private Button hold;
    private boolean noFinger, volumeDown, front;
    private LinearLayout form;
    /** Every line and button of `form`, as page() built it last. */
    private final StringBuilder words = new StringBuilder();

    static Intent intent(Context context, String device) { return new Intent(context, ShellSetup.class).putExtra(DEVICE, device); }

    /** The notification's: its tap stands for the one on Connect (tapped). */
    static Intent asked(Context context, String device) { return intent(context, device).putExtra(ASKED, true); }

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

    // ---------------------------------------------------------------- the page

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (Build.VERSION.SDK_INT >= 31) getWindow().setHideOverlayWindows(true); // a held key knows nothing of another app's window over this one
        setTitle("Full access");
        opened(getIntent());
        if (saved == null) tapped(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); opened(intent); tapped(intent); }

    private void opened(Intent intent) {
        device = intent.getStringExtra(DEVICE);
        shown = refusal = null;
        two.end();
        if (!FullAccess.available(this) || device == null) finish(); // off and without a link it stays and says what to do
    }

    /** The person's tap on the notification connects, where one tap is all it takes. An agent can touch a notification, but not this page:
     *  right after its touch the page only opens, with Connect on it. */
    private void tapped(Intent intent) {
        if (isFinishing() || !intent.getBooleanExtra(ASKED, false) || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        FullAccess.settled(this); // the tap takes one of its two away, the other would stay
        if (UseService.touched(AGENT_MS)) return;
        ShellWhy why = ShellReturn.why();
        boolean more = ShellState.paired(this) == 0 || why == ShellWhy.PAIR || why == ShellWhy.HAND || ShellState.byHand(this);
        if (!more && ShellPairing.doing() == null && ShellState.granted(this, device) && phoneUse() && !ShellDoor.here()) connect();
    }

    /** The company the phone is linked with now is the only one that can be switched on. */
    private boolean current() { return away() == null; }

    /** Why it cannot be switched on now: no link, or one of another company, which waiting would not change. null: it can. */
    private String away() {
        UseLink link = UseLink.linked();
        return link == null ? ShellWords.AWAY : link.deviceId().equals(device) ? null : ShellWords.OTHER;
    }

    @Override protected void onResume() { super.onResume(); front = true; UseService.appFront(true); watch(); }

    /** Whoever leaves the page between the two steps begins again. */
    @Override protected void onPause() { front = volumeDown = false; two.end(); main.removeCallbacks(watch); main.removeCallbacks(held); UseService.appFront(false); super.onPause(); }

    @Override protected void onDestroy() { if (auth != null) auth.cancel(); super.onDestroy(); }

    /** Built every second, put up only when a word or a button of it changed: new views under a finger lose its tap, and what the page
     *  does not show (a helper that came back, run 51270176509) changes in any second. */
    private void watch() {
        main.removeCallbacks(watch);
        String over = two.agent(UseService.acted()) ? ShellWords.AGENT : two.late(SystemClock.elapsedRealtime()) ? ShellWords.LATE : null;
        if (over != null) { two.end(); refusal = over; }
        if (ShellWords.READER.equals(refusal) && !reader()) refusal = null; // it was turned off, as the line asked
        if (!current()) two.end();
        TextView stands = under;
        Button holds = hold;
        ScrollView page = page();
        String now = words.toString();
        if (now.equals(shown)) { under = stands; hold = holds; } else { shown = now; setContentView(page); }
        under();
        if (front) main.postDelayed(watch, 1_000);
    }

    /** The line under "Turn on" changes in place, so the button above it stays where it is. */
    private void under() {
        if (under == null) return;
        String line = ShellWords.off(refusal, away(), ShellReturn.owed(this));
        if (!line.contentEquals(under.getText())) under.setText(line);
    }

    private boolean phoneUse() { return UseService.current() != null && UseConsent.agreed(this) && AgentsHere.screen(this); }

    /** From Android 17 on an app always reads 0 here; the step then only stands there without need. */
    private boolean developer() { return Settings.Global.getInt(getContentResolver(), Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1; }

    private ScrollView page() {
        under = null;
        hold = null;
        words.setLength(0);
        form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        int px = (int) (24 * getResources().getDisplayMetrics().density);
        form.setPadding(px, px * 2, px, px);
        text("Full access", 24);
        text("Lets this company's AI agents on linked PCs work on this phone with the rights Android gives its own debugging: open apps on a second screen while you use yours, run commands, install apps and copy files. "
            + "It works wherever the phone is, over Autark's own connection, and only while phone use is on. Turn it off here at any time: what agents still run then ends, what they installed or changed stays.");
        if (!ShellState.granted(this, device)) {
            if (two.step() != ShellTwoSteps.Step.NONE) twoSteps();
            else {
                button("Turn on", this::approve);
                under = text("", 15);
                if (noFinger) button(ShellWords.WITHOUT, this::lock);
            }
        } else {
            granted();
            button("Turn off", () -> { FullAccess.off(this, device); failed = null; watch(); });
        }
        ScrollView scroll = new ScrollView(this);
        scroll.addView(form);
        return scroll;
    }

    /** What is left of the way without a fingerprint, once Android has asked for the screen lock or cannot. */
    private void twoSteps() {
        boolean last = two.step() == ShellTwoSteps.Step.HOLD;
        text(last ? "Step 2 of 2" : "Step 1 of 2", 18);
        text(!last ? ShellWords.FIRST : reader() ? ShellWords.READER : ShellWords.SECOND);
        if (last) {
            hold = button(ShellWords.HOLD, () -> refused(reader() ? ShellWords.READER : ShellWords.EARLY)); // a click no finger made
            hold.setOnTouchListener(this::touched);
            hold.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        } else button("Yes, go on", () -> { two.first(SystemClock.elapsedRealtime()); refused(null); watch(); });
        under = text("", 15);
        under.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        button("Cancel", () -> { two.end(); refused(null); watch(); });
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
            text(ShellWords.on(Build.VERSION.SDK_INT, ShellState.byHand(this)));
            long used = ShellState.usedBy(this).equals(device) ? ShellState.used(this) : 0;
            if (used != 0) text("Last used ").append(DateUtils.getRelativeTimeSpanString(used, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS)); // the minute alone draws nothing anew
        } else if (doing != null) {
            text(doing, 18);
            if (ShellPairing.waiting()) steps();
        } else if (ShellState.paired(this) == 0 || why == ShellWhy.PAIR) {
            text(why == ShellWhy.PAIR ? "Please pair it again" : "Once, on Wi-Fi:", 18);
            if (why == ShellWhy.PAIR) text("Android forgets Autark when the phone is away from its Wi-Fi for about a week after a restart.");
            if (wrong != null) text(wrong);
            steps();
        } else if (why == ShellWhy.HAND || ShellState.byHand(this)) {
            text("It is not running.", 18);
            if (wrong != null) text(wrong);
            text(ShellWords.hand(ShellState.byHand(this)));
            if (ShellPairing.switching()) text("Waiting until Wireless debugging is on…");
            button("Open Wireless debugging", this::open);
            button("Connect", this::connect);
        } else {
            text("It is not running.", 18);
            if (wrong != null) text(wrong);
            text(ShellWords.idle(Build.VERSION.SDK_INT, why));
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

    private TextView text(String line) { return text(line, 15); }

    private TextView text(String line, int size) {
        TextView view = new TextView(this);
        view.setTextSize(size);
        view.setText(line);
        view.setPadding(0, 0, 0, form.getPaddingLeft() / 2);
        form.addView(view);
        words.append(line).append('\n');
        return view;
    }

    private Button button(String name, Runnable tap) {
        Button view = new Button(this);
        view.setText(name);
        view.setAllCaps(false);
        view.setFilterTouchesWhenObscured(true);
        view.setOnClickListener(v -> tap.run());
        form.addView(view);
        words.append(name).append('\n');
        return view;
    }

    // ---------------------------------------------------------------- the taps

    private void pair() {
        failed = null;
        ShellPairing.begin(this, device);
        go(debuggingPage());
    }

    /** Paired already, only the switch is the person's: no new pairing. Autark connects once it is on; until then Connect stands here too. */
    private void open() {
        failed = null;
        ShellPairing.connects(this, device);
        go(debuggingPage());
    }

    private void go(Intent page) {
        try { startActivity(page); } catch (ActivityNotFoundException missing) { failed = "Open Android's Settings and search for it there."; watch(); }
    }

    private void connect() {
        if (connecting) return;
        connecting = true;
        failed = null;
        ShellPairing.stop();
        Context app = getApplicationContext();
        new Thread(() -> {
            try { ShellReturn.connect(app); } catch (IOException broken) { failed = ShellWords.failed(broken, ShellReturn.leftOn(app)); } finally { connecting = false; }
        }, "full-access-connect").start();
        watch();
    }

    private void approve() {
        if (auth != null && !auth.isCanceled()) return;
        refused(null); // what the last tap ended with does not stand beside this one
        if (!current()) return; // the line under the button says so
        if (getSystemService(BiometricManager.class).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) != BiometricManager.BIOMETRIC_SUCCESS) { lock(); return; }
        auth = new CancellationSignal();
        try {
            new BiometricPrompt.Builder(this).setTitle("Turn on full access")
                .setSubtitle("Confirm that this company's agents may work on this phone with debugging rights")
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                .setNegativeButton("Cancel", getMainExecutor(), (dialog, button) -> noFinger(null))
                .build().authenticate(auth, getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) { approved(); }
                    @Override public void onAuthenticationError(int code, CharSequence error) { noFinger(String.valueOf(error)); }
                });
        } catch (RuntimeException none) { noFinger("Android could not ask for a fingerprint."); }
    }

    /** A sensor that is dead says nothing, it only runs out or is cancelled: after any end without a finger the other way stands there. */
    private void noFinger(String line) {
        auth = null;
        noFinger = true;
        refused(line);
        if (front) watch();
    }

    /** The first of two steps where no fingerprint helps: Android asks for the screen lock. That keeps a stranger out, not an agent, which may
     *  know the lock from unlocking the phone; so nothing is on yet. */
    private void lock() {
        if (auth != null && !auth.isCanceled()) return;
        refused(null);
        if (!current()) return;
        if (!two.begin(SystemClock.elapsedRealtime(), UseService.acted())) { refused(ShellWords.AGENT); return; }
        String asked = device;
        if (!getSystemService(KeyguardManager.class).isDeviceSecure()) { two.ask(SystemClock.elapsedRealtime()); watch(); return; }
        auth = new CancellationSignal();
        try {
            new BiometricPrompt.Builder(this).setTitle("Step 1 of 2: your screen lock")
                .setSubtitle("Confirm that this company's agents may work on this phone with debugging rights")
                .setAllowedAuthenticators(BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                .build().authenticate(auth, getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        auth = null;
                        if (!asked.equals(device)) return; // the page is another company's by now
                        // Not asked: whether the page was away in between. Some phones' own lock question takes it from the front, and there
                        // nobody could ever finish. The hold still needs a hand, and what an agent does ends the attempt.
                        two.first(SystemClock.elapsedRealtime());
                        if (front) watch();
                    }
                    @Override public void onAuthenticationError(int code, CharSequence error) { auth = null; refused(String.valueOf(error)); }
                });
        } catch (RuntimeException none) { auth = null; refused("Android could not ask for your screen lock. Please try again."); }
    }

    // ---------------------------------------------------------------- the second step: a hand on the phone

    /** Android names the device a touch or key came from. Only the phone's own hardware has one here: what an accessibility service – so every
     *  agent –, another app or debugging's `input` sends comes from the virtual device -1 (InputDispatcher.injectInputEvent,
     *  MotionEventInjector; the same since Android 12). What is plugged in or paired does not count. Whoever already has debugging rights on
     *  the phone stands outside this. */
    private static boolean byHand(InputEvent event) {
        InputDevice from = InputDevice.getDevice(event.getDeviceId());
        return from != null && !from.isVirtual() && !from.isExternal();
    }

    private boolean reader() { return getSystemService(AccessibilityManager.class).isTouchExplorationEnabled(); }

    private boolean touched(View view, MotionEvent event) {
        String what = "touch " + event.getDeviceId();
        boolean hand = byHand(event) && event.isFromSource(InputDevice.SOURCE_TOUCHSCREEN);
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                view.getParent().requestDisallowInterceptTouchEvent(true); // a finger that trembles does not scroll the page
                down(what, hand);
                break;
            case MotionEvent.ACTION_UP: case MotionEvent.ACTION_CANCEL: up(); break;
            default: two.still(what, hand);
        }
        return true;
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        int key = event.getKeyCode();
        boolean volume = key == KeyEvent.KEYCODE_VOLUME_UP || key == KeyEvent.KEYCODE_VOLUME_DOWN;
        if (!volume || !volumeDown && two.step() != ShellTwoSteps.Step.HOLD) return super.dispatchKeyEvent(event);
        volumeDown = event.getAction() == KeyEvent.ACTION_DOWN; // held on after the end, it does not change the volume
        String what = "key " + key + " of " + event.getDeviceId();
        boolean hand = byHand(event) && (event.getFlags() & KeyEvent.FLAG_FROM_SYSTEM) != 0; // a keyboard app may name any device, but Android takes this flag from it
        if (!volumeDown) up(); else if (event.getRepeatCount() == 0) down(what, hand); else two.still(what, hand);
        return true;
    }

    private void down(String what, boolean hand) {
        boolean begins = two.down(what, hand, SystemClock.elapsedRealtime());
        if (two.step() == ShellTwoSteps.Step.HOLD) refused(begins ? null : hand ? ShellWords.EARLY : reader() ? ShellWords.READER : ShellWords.NO_HAND);
        held();
    }

    private void up() {
        if (two.up()) refused(ShellWords.EARLY);
        held();
    }

    /** Ten times a second while something is held: the seconds on the button, and the end. */
    private void held() {
        main.removeCallbacks(held);
        if (!front || !hasWindowFocus()) two.up();
        if (two.agent(UseService.acted())) { watch(); return; } // it ends the attempt and says why
        long now = SystemClock.elapsedRealtime();
        if (two.done(now)) {
            getWindow().getDecorView().performHapticFeedback(HapticFeedbackConstants.CONFIRM);
            approved();
            return;
        }
        String name = two.holding() ? ShellWords.holding(two.left(now)) : ShellWords.HOLD;
        if (hold != null && !name.contentEquals(hold.getText())) hold.setText(name);
        if (two.holding()) main.postDelayed(held, 100);
    }

    private void approved() {
        auth = null;
        if (!current()) { under(); return; } // the link went while the finger was asked for: the line under the button says so
        if (isFinishing() || isDestroyed()) return;
        ShellState.grant(this, device);
        ShellReturn.wanted(this);
        watch();
    }

    private void refused(String line) {
        refusal = line;
        under();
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
