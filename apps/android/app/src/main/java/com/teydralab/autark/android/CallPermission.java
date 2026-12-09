// Special Android 14+ permission for waking the lock screen for an incoming AI call. Offered once after pairing.
package com.teydralab.autark.android;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.teydralab.autark.android.phoneuse.UiLang;

final class CallPermission {
    private static final String ASKED = "askedFullScreenCalls";

    private CallPermission() {}

    static boolean allowed(NotificationManager manager) {
        return Build.VERSION.SDK_INT < 34 || (manager != null && manager.canUseFullScreenIntent());
    }

    static void offer(Activity activity, SharedPreferences prefs) {
        if (Build.VERSION.SDK_INT < 34 || prefs.getBoolean(ASKED, false)
                || activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                || allowed(activity.getSystemService(NotificationManager.class))) return;
        Intent settings = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                Uri.parse("package:" + activity.getPackageName()));
        if (settings.resolveActivity(activity.getPackageManager()) == null) return;
        prefs.edit().putBoolean(ASKED, true).apply();
        boolean de = UiLang.german(activity);
        new AlertDialog.Builder(activity)
                .setTitle(de ? "KI-Anrufe auf dem Sperrbildschirm" : "AI calls on the lock screen")
                .setMessage(de ? "Erlaube Vollbildbenachrichtigungen, damit ein KI-Anruf den gesperrten Bildschirm einschalten kann."
                        : "Allow full-screen notifications so an incoming AI call can wake your locked screen.")
                .setNegativeButton(de ? "Nicht jetzt" : "Not now", null)
                .setPositiveButton(de ? "Einstellungen öffnen" : "Open settings", (dialog, button) -> activity.startActivity(settings))
                .show();
    }
}
