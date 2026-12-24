// Owns: the page "Code from agents" on this phone: what the switch allows in plain words, and the switch itself. On needs the
// person's fingerprint, face or screen lock; off needs nothing and ends what runs.
// Never: on without that proof, by an attempt during which an agent touched the phone (CodeAttempt), or for another company than the one
// the app is linked to right now.
package com.teydralab.autark.android.code;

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
import android.os.SystemClock;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import com.teydralab.autark.android.phoneuse.UseLink;
import com.teydralab.autark.android.phoneuse.UseService;

public final class CodeSetup extends Activity {
    private static final int LOCK = 91;
    private static final String SAID = "said";
    private static final String TITLE = "Code from agents", NO_LOCK = "Set up a screen lock in Android's settings first.";
    private static final String WHAT = "Let this company's AI agents run small programs of their own inside the Autark app on this phone, for example to read the location or to sort photos.\n\n"
        + "Such a program can do what the Autark app may do here: read, change and delete files the app can reach, and use what you have allowed Autark in Android, like the microphone, the camera or the location. "
        + "For anything new, Android asks you first.\n\nYou can turn this off here at any time.";

    /** Of the app, not of this page: Android makes the page anew when the phone is turned while its lock is asked. */
    private static final CodeAttempt attempt = new CodeAttempt();

    private String device;
    private CancellationSignal auth;
    private TextView status;
    /** What the last try came to. Android 8 to 10 draw the page anew right after their answer, so the page alone would lose it. */
    private CharSequence said = "";

    static Intent intent(Context context, String device) { return new Intent(context, CodeSetup.class).putExtra("device", device); }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        device = getIntent().getStringExtra("device");
        if (!current()) { finish(); return; }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (saved != null) said = saved.getCharSequence(SAID, "");
        AgentCode.settled(this);
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putCharSequence(SAID, said);
    }

    private boolean current() {
        UseLink link = UseLink.linked();
        return device != null && link != null && device.equals(link.deviceId());
    }

    @Override protected void onResume() {
        super.onResume();
        if (!current()) { finish(); return; }
        render();
    }

    @Override protected void onPause() {
        // An answer to the lock's question comes after this, and a turned phone goes on with the same page; any other return finds a clean one.
        if (!isChangingConfigurations()) said = "";
        super.onPause();
    }

    private void render() {
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        int px = (int) (24 * getResources().getDisplayMetrics().density);
        form.setPadding(px, px * 2, px, px);
        TextView title = new TextView(this);
        title.setTextSize(24);
        title.setText(TITLE);
        form.addView(title);
        TextView what = new TextView(this);
        what.setText(CodeGate.possible() ? WHAT : CodeGate.NEEDS_64);
        what.setPadding(0, px / 2, 0, px / 2);
        form.addView(what);
        boolean on = CodeSwitch.on(this, device);
        Switch toggle = new Switch(this);
        toggle.setText(TITLE + (on ? " on" : " off"));
        toggle.setChecked(on);
        toggle.setEnabled(CodeGate.possible());
        toggle.setFilterTouchesWhenObscured(true);
        // The change, not the click: when its thumb is pulled, Android's switch changes without a click.
        toggle.setOnCheckedChangeListener((view, now) -> {
            if (now) { toggle.setChecked(false); approve(); return; }
            boolean saved = CodeSwitch.set(this, device, false);
            AgentCode.end(device);
            said = saved ? "" : "Could not save Off. Please try again.";
            render();
        });
        form.addView(toggle);
        if (!on && CodeGate.possible()) {
            Button allow = new Button(this);
            allow.setText("Allow code from agents");
            allow.setFilterTouchesWhenObscured(true);
            allow.setOnClickListener(view -> approve());
            form.addView(allow);
        }
        status = new TextView(this);
        status.setText(said);
        form.addView(status);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(form);
        setContentView(scroll);
    }

    private void approve() {
        if (!current() || auth != null && !auth.isCanceled()) return;
        KeyguardManager lock = getSystemService(KeyguardManager.class);
        if (lock == null || !lock.isDeviceSecure()) { failed(NO_LOCK); return; }
        if (!attempt.begin(SystemClock.elapsedRealtime(), UseService.acted())) { failed(CodeAttempt.AGENT); return; }
        try {
            if (Build.VERSION.SDK_INT < 30) { older(lock); return; }
            auth = new CancellationSignal();
            new BiometricPrompt.Builder(this).setTitle("Allow code from agents").setSubtitle("Confirm that this company's AI agents may run their own code on this phone")
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                .build().authenticate(auth, getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) { verified(); }
                    @Override public void onAuthenticationError(int code, CharSequence error) { failed(error); }
                });
        } catch (RuntimeException impossible) { failed(NO_LOCK); }
    }

    /** Android 8 to 10: the lock screen's own question takes the fingerprint too. */
    @SuppressWarnings("deprecation")
    private void older(KeyguardManager lock) {
        Intent question = lock.createConfirmDeviceCredentialIntent("Allow code from agents", "Confirm that this company's AI agents may run their own code on this phone");
        if (question == null) { failed(NO_LOCK); return; }
        try { startActivityForResult(question, LOCK); } catch (ActivityNotFoundException none) { failed(NO_LOCK); }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != LOCK) return;
        if (result == RESULT_OK) verified(); else attempt.end();
    }

    private void failed(CharSequence error) {
        auth = null;
        attempt.end();
        said = error;
        if (status != null) status.setText(error);
    }

    private void verified() {
        auth = null;
        if (!current() || isFinishing() || isDestroyed()) return;
        if (!attempt.person(UseService.acted())) { failed(CodeAttempt.AGENT); return; }
        boolean saved = CodeSwitch.set(this, device, true);
        said = saved ? "" : "Could not save On. Please try again.";
        render();
    }

    @Override protected void onDestroy() {
        if (auth != null) auth.cancel();
        super.onDestroy();
    }
}
