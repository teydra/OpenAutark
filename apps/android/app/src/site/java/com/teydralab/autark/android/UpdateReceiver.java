// Owns: Android's answers to the website APK's own update (flavor site): the install session's status (confirm dialog,
// cancelled, refused) goes to SelfUpdate's line, the control add-on's to HandFetch; once the new version replaced this one (MY_PACKAGE_REPLACED – Android
// closes the old app for that), Autark opens again when it was in front for the install (owner 2.1.2027) and Android lets
// an app do that (the right to show over other apps, which the bubble has); otherwise, or when nothing opened, one
// notification "Autark <version> is installed · Tap to open" brings the person back.
// Never: starts an install of its own or shows anything for another app's update.
package com.teydralab.autark.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.service.notification.StatusBarNotification;
import com.teydralab.autark.android.phoneuse.UseConsent;

public final class UpdateReceiver extends BroadcastReceiver {
    private static final String CHANNEL = "update-installed";
    private static final String OLD_CHANNEL = "updates";
    /** Longer ago than this the person is elsewhere (Google's check of an app can take a minute). */
    private static final long REOPEN_MS = 3 * 60_000L;
    private static final long OPENED_MS = 4_000L;
    /** Android clears up after the old version at the same moment and can take the new one's notice along (measured 2.1.2027
     * on a slow phone: neither app nor notice was left), so it is looked at once more. */
    private static final long STANDS_MS = 2_000L;
    private static final int INSTALLED_ID = 7;

    @Override public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) {
            boolean opens = reopens(context);
            PendingResult result = goAsync();
            Handler main = new Handler(Looper.getMainLooper());
            main.postDelayed(() -> {
                try { if (MainActivity.shown() == null) installed(context); }
                finally {
                    main.postDelayed(() -> {
                        try { if (MainActivity.shown() == null && !stands(context)) installed(context); } finally { result.finish(); }
                    }, STANDS_MS);
                }
            }, opens ? OPENED_MS : 0);
            return;
        }
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (HandFetch.ACTION.equals(intent.getAction())) { HandFetch.heard(status, dialogOf(intent), intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)); return; }
        if (!SelfUpdate.ACTION_STATUS.equals(intent.getAction())) return;
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent dialog = dialogOf(intent);
            if (dialog != null) SelfUpdate.needsConfirmation(dialog);
            else SelfUpdate.failed("Android did not show its install dialog.");
        } else if (status == PackageInstaller.STATUS_FAILURE_ABORTED) {
            SelfUpdate.failed("Update cancelled.");
        } else if (status == PackageInstaller.STATUS_SUCCESS) {
            UpdatePhoneGate.finishInstall();
        } else {
            String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            // 5I1: Samsung's Auto Blocker refuses an install from outside a store (STATUS_FAILURE_BLOCKED and others): the line says where it is off
            SelfUpdate.failed(InstallHint.withHint("Android did not install the update" + (message == null || message.isEmpty() ? " (status " + status + ")." : ": " + message),
                    Build.MANUFACTURER, Build.VERSION.SDK_INT));
        }
    }

    @SuppressWarnings("deprecation")
    private static Intent dialogOf(Intent intent) {
        return Build.VERSION.SDK_INT >= 33 ? intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class) : intent.getParcelableExtra(Intent.EXTRA_INTENT);
    }

    /** True when Autark was asked to open again; whether it did, MainActivity.shown() tells. */
    private static boolean reopens(Context context) {
        SharedPreferences memory = context.getSharedPreferences("update", Context.MODE_PRIVATE);
        long ago = System.currentTimeMillis() - memory.getLong("reopenAt", 0);
        memory.edit().remove("reopenAt").apply();
        PowerManager power = context.getSystemService(PowerManager.class);
        if (ago < 0 || ago > REOPEN_MS || power == null || !power.isInteractive() || !Settings.canDrawOverlays(context)) return false;
        try { context.startActivity(new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true; }
        catch (RuntimeException refused) { return false; }
    }

    private static boolean stands(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return true;
        for (StatusBarNotification shown : manager.getActiveNotifications()) if (shown.getId() == INSTALLED_ID) return true;
        return false;
    }

    private static void installed(Context context) {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        String version;
        try { version = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName; }
        catch (PackageManager.NameNotFoundException error) { version = null; }
        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= 26) {
            // Android is closing the app: a banner with the way back. Installs up to 0.3.28 already have the quiet
            // "updates" channel and an app cannot raise it, so a new one replaces it – unless the person turned that one down.
            NotificationChannel old = manager.getNotificationChannel(OLD_CHANNEL);
            String channel = old != null && old.getImportance() < NotificationManager.IMPORTANCE_DEFAULT ? OLD_CHANNEL : CHANNEL;
            if (channel.equals(CHANNEL)) {
                manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Updates", NotificationManager.IMPORTANCE_HIGH));
                if (old != null) manager.deleteNotificationChannel(OLD_CHANNEL);
            }
            builder = new Notification.Builder(context, channel);
        } else {
            builder = legacyBuilder(context);
        }
        Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        manager.notify(INSTALLED_ID, AppNotices.branded(builder)
                .setContentTitle("Autark" + (version == null ? "" : " " + version) + " is installed")
                .setContentText(UseConsent.agreed(context) && !UseConsent.available(context) ? "One step is left for phone use. Tap to open." : "Tap to open.").setContentIntent(tap).setAutoCancel(true).build());
    }

    @SuppressWarnings("deprecation")
    private static Notification.Builder legacyBuilder(Context context) { return new Notification.Builder(context); }
}
