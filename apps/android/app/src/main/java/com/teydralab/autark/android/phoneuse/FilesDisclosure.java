// Native owner approval, separate from the accessibility remote-control permission: one switch for files that agents copy, one for synced folders.
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.hardware.fingerprint.FingerprintManager;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.widget.*;
import android.view.WindowManager;

public final class FilesDisclosure extends Activity {
    private String device;
    private CancellationSignal auth;
    private TextView status;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        device = getIntent().getStringExtra("device");
        if (!SharedFiles.available(this) || !current()) { finish(); return; }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        SharedFiles.cancel(this);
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

    private void render() {
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        int px = (int) (24 * getResources().getDisplayMetrics().density);
        form.setPadding(px, px * 2, px, px);
        TextView title = new TextView(this);
        title.setTextSize(24); title.setText("Shared files"); form.addView(title);
        status = new TextView(this);
        gate(form, SharedFiles.FILES, "Shared files", "Let this company's AI agents on linked PCs list, copy and add files in shared storage, like photos, downloads and documents. They cannot delete or replace files, or read private data inside other apps, like WhatsApp chats. Turn this off here at any time.");
        gate(form, SharedFiles.FOLDERS, "Synced folders", "Let this company's linked PCs keep folders on this phone the same as on your other devices. In a folder chosen for that, they add, replace and delete files. What they replace or delete stays in its hidden folder .autark-sync for 30 days. A file changed on two devices is never overwritten: you are asked which one to keep.");
        form.addView(status);
        TextView log = new TextView(this);
        log.setText("Recent file requests\n" + SharedFiles.activity(this, device)); form.addView(log);
        ScrollView scroll = new ScrollView(this); scroll.addView(form); setContentView(scroll);
    }

    /** What one approval covers, its switch and its button. */
    private void gate(LinearLayout form, String what, String name, String text) {
        TextView details = new TextView(this);
        details.setText(text); form.addView(details);
        boolean on = SharedFiles.approved(this, what, device), allowed = SharedFiles.permission(this);
        Switch toggle = new Switch(this);
        toggle.setText(name + " " + (on && allowed ? "on" : "off")); toggle.setChecked(on);
        // The change, not the click: when its thumb is pulled, Android's switch changes without a click.
        toggle.setOnCheckedChangeListener((view, now) -> {
            if (now) { toggle.setChecked(false); approve(what); return; }
            boolean saved = SharedFiles.set(this, what, device, false);
            render();
            if (!saved) status.setText("Could not save Off. Turn off All files access in Android Settings.");
        });
        form.addView(toggle);
        if (!on || !allowed) {
            Button allow = new Button(this); allow.setText("Allow " + name.toLowerCase(java.util.Locale.ROOT));
            allow.setFilterTouchesWhenObscured(true); allow.setOnClickListener(v -> approve(what)); form.addView(allow);
        }
        if (on && !allowed) status.setText("Android file permission is off.");
    }

    private void approve(String what) {
        boolean folders = what.equals(SharedFiles.FOLDERS);
        if (!current()) return;
        if (auth != null && !auth.isCanceled()) return;
        auth = new CancellationSignal();
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                new BiometricPrompt.Builder(this).setTitle(folders ? "Allow synced folders" : "Allow access to shared files")
                    .setSubtitle(folders ? "Confirm that your linked PCs may change and delete files in synced folders" : "Confirm that your linked PCs may copy and add files")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .setNegativeButton("Cancel", getMainExecutor(), (dialog, button) -> auth = null)
                    .build().authenticate(auth, getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                        @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) { verified(what); }
                        @Override public void onAuthenticationError(int code, CharSequence error) { failed(error); }
                    });
            } else {
                FingerprintManager fingerprint = getSystemService(FingerprintManager.class);
                if (fingerprint == null || !fingerprint.hasEnrolledFingerprints()) { failed("Set up a fingerprint in Android Settings first."); return; }
                status.setText("Touch the fingerprint sensor to confirm access.");
                fingerprint.authenticate(null, auth, 0, new FingerprintManager.AuthenticationCallback() {
                    @Override public void onAuthenticationSucceeded(FingerprintManager.AuthenticationResult result) { verified(what); }
                    @Override public void onAuthenticationError(int code, CharSequence error) { failed(error); }
                }, null);
            }
        } catch (RuntimeException error) { failed("Set up a fingerprint or another strong biometric in Android Settings first."); }
    }

    private void failed(CharSequence error) {
        auth = null;
        if (status != null) status.setText(error);
    }

    private void verified(String what) {
        auth = null;
        if (!current() || isFinishing() || isDestroyed()) return;
        if (!SharedFiles.set(this, what, device, true)) { failed("Could not save approval. Please try again."); return; }
        if (SharedFiles.permission(this)) { render(); return; }
        if (Build.VERSION.SDK_INT >= 30) {
            try { startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.fromParts("package", getPackageName(), null))); }
            catch (android.content.ActivityNotFoundException missing) {
                try { startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)); }
                catch (android.content.ActivityNotFoundException absent) { failed("Open Android Settings and find All files access."); }
            }
        } else requestPermissions(new String[]{Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE}, 1);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (current()) render();
    }

    @Override protected void onDestroy() {
        if (auth != null) auth.cancel();
        super.onDestroy();
    }
}
