// Owns: the one question for Android's battery exemption (25.11.2026): with phone use on, or with agents that run on this phone
// (phonepc/PhonePc), Android and Samsung may put the app to sleep behind a dark screen, and the AI cannot reach the phone or work on it.
// Asked once as Android's own dialog (one tap "Allow"): right after the person turned agents here on or started without a PC, what they
// wanted already under way behind it, else when the app is opened. Only the website APK declares the permission; the Play builds never ask.
// Never: asks without one of the two, or a second time – whichever of them asked first.
package com.teydralab.autark.android;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;
import com.teydralab.autark.android.phonepc.PhonePc;
import com.teydralab.autark.android.phoneuse.UseConsent;
import com.teydralab.autark.android.phoneuse.UseService;

final class BatteryExempt {
    private static final String ASKED = "batteryExemptionAsked";

    private BatteryExempt() {}

    @SuppressLint("BatteryLife") // the app reaches the phone, or works on it, on the person's own order
    static void ask(Activity activity, SharedPreferences preferences) {
        boolean reached = UseService.current() != null && UseConsent.agreed(activity);
        if (!(reached || PhonePc.lives(activity)) || preferences.getBoolean(ASKED, false)) return;
        if (activity.checkSelfPermission(Manifest.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS) != PackageManager.PERMISSION_GRANTED) return;
        PowerManager power = activity.getSystemService(PowerManager.class);
        if (power == null || power.isIgnoringBatteryOptimizations(activity.getPackageName())) return;
        preferences.edit().putBoolean(ASKED, true).apply();
        activity.startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + activity.getPackageName())));
    }
}
