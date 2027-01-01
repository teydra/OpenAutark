// Owns: getting the control add-on (module hand) onto the phone: the one fixed file, whose address, size and SHA-256 are built into this
// app (hand/release.json), goes straight into an install session of Android's, and Android asks the person. The guide (UseDisclosure)
// shows how far it is and carries Android's question. Apart from the app's own update (SelfUpdate), whose line stands in the update bar.
// Never: starts without the person's tap, or hands Android a file with another checksum.
package com.teydralab.autark.android;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import com.teydralab.autark.android.phoneuse.Again;
import com.teydralab.autark.android.phoneuse.HandKit;
import java.io.IOException;
import java.io.OutputStream;
import java.security.NoSuchAlgorithmException;

public final class HandFetch {
    public static final boolean BUILT = true;
    static final String ACTION = "com.teydralab.autark.HAND_INSTALL";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static Runnable screen;
    private static boolean running, unseen;
    private static int percent;
    private static String trouble;
    /** Android's install question, until it is answered. */
    private static Intent question;
    private static volatile UpdateFetch fetch;

    private HandFetch() { }

    /** `changed` runs at every step from now on; null: nobody looks. Main thread, as everything here. */
    public static void watch(Runnable changed) {
        screen = changed;
        UpdateFetch waiting = fetch;
        if (changed != null && waiting != null) waiting.now();
    }

    public static boolean running() { return running; }
    public static int percent() { return percent; }
    public static boolean asks() { return question != null; }
    /** What went wrong last, for the person; null: nothing. */
    public static String trouble() { return trouble; }

    /** Android's switch "install unknown apps" for this app. */
    public static boolean allowed(Activity activity) { return UpdateCheck.canInstall(activity); }

    public static void openAllow(Activity activity) {
        try { activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName()))); }
        catch (RuntimeException none) { start(activity); } // no such screen: Android's installer asks by itself
    }

    /** The person's tap: fetches the file, or shows Android's question again. */
    public static void start(Activity activity) {
        if (question != null) { unseen = true; ask(activity); return; }
        if (running) return;
        running = true; percent = 0; trouble = null;
        told();
        Context app = activity.getApplicationContext();
        new Thread(() -> download(app), "autark-hand-fetch").start();
    }

    /** Puts Android's question over `activity`, once by itself: a new one only shows over a screen that is in front. */
    public static void ask(Activity activity) {
        if (question == null || !unseen) return;
        unseen = false;
        try { activity.startActivity(question); } catch (RuntimeException none) { heard(PackageInstaller.STATUS_FAILURE, null, null); }
    }

    private static void download(Context app) {
        long total = BuildConfig.HAND_BYTES;
        PackageInstaller installer = app.getPackageManager().getPackageInstaller();
        int id = -1;
        try {
            if (total <= 0) throw new IOException("This Autark was built without the add-on's address.");
            for (PackageInstaller.SessionInfo left : installer.getMySessions())
                if (HandKit.name(app).equals(left.getAppPackageName())) installer.abandonSession(left.getSessionId());
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(HandKit.name(app));
            params.setSize(total);
            if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
            id = installer.createSession(params);
            fetch = new UpdateFetch(BuildConfig.HAND_URL, total, Again.SEND, (read, waiting) -> {
                int now = waiting ? -1 : UpdateRelease.percent(read, total);
                MAIN.post(() -> { if (running && percent != now) { percent = now; told(); } });
            });
            try (PackageInstaller.Session session = installer.openSession(id)) {
                String sha256;
                try (OutputStream out = session.openWrite("hand.apk", 0, total)) {
                    sha256 = fetch.into(out);
                    session.fsync(out);
                }
                if (!BuildConfig.HAND_SHA256.equalsIgnoreCase(sha256)) throw new IOException("The file that arrived is not the right one, so nothing was installed.");
                session.commit(PendingIntent.getBroadcast(app, id, new Intent(ACTION).setClass(app, UpdateReceiver.class),
                        PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0)).getIntentSender());
            }
        } catch (IOException | NoSuchAlgorithmException | RuntimeException error) {
            if (id >= 0) try { installer.abandonSession(id); } catch (RuntimeException gone) { /* nothing left to give up */ }
            String why = error.getMessage();
            MAIN.post(() -> heard(PackageInstaller.STATUS_FAILURE, null, why));
        } finally { fetch = null; }
    }

    /** Android's word on the session (UpdateReceiver): its question for the person, or how it ended. */
    static void heard(int status, Intent ask, String message) {
        running = false;
        question = status == PackageInstaller.STATUS_PENDING_USER_ACTION ? ask : null;
        unseen = question != null;
        if (question != null || status == PackageInstaller.STATUS_SUCCESS) trouble = null;
        else if (status == PackageInstaller.STATUS_FAILURE_ABORTED) trouble = "It was not installed.";
        else trouble = InstallHint.withHint("That did not work." + (message == null || message.isEmpty() ? "" : " " + message), Build.MANUFACTURER, Build.VERSION.SDK_INT);
        told();
    }

    private static void told() { if (screen != null) screen.run(); }
}
