// Owns: the website APK's own update (flavor site, Android 0.3.6): started by UpdateCheck on its own (owner 10.11.2026)
// or by "Update", it gets Android's "Install unknown apps" for
// Autark once (Settings, then back), streams the announced APK straight into an Android install session while it
// shows the real percent, checks size and SHA-256 against the release before it commits, and hands the install to
// Android, which asks the person to confirm (or, where Android allows it for an app updating itself, installs at once).
// The result comes back through UpdateReceiver. One update at a time; its last step survives a recreated activity.
// A connection that breaks goes on by itself where it stopped (UpdateFetch), at once when the person is back in the app;
// only what another try cannot change fails.
// An APK is loaded once: what loaded by itself waits checked in its session, "Install" commits that same session, and a
// restarted app takes it up again (held).
// "Try again" runs the caller's own retry, which reads the release's feed anew – after a later release or in an upload
// window the remembered SHA-256 is stale, and repeating it would fail the same way; a failed download also makes
// UpdateCheck forget the remembered release.
// Never: installs a file whose bytes differ from the release, keeps the APK on disk, or exists in the Play build.
package com.teydralab.autark.android;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import com.teydralab.autark.android.phoneuse.Again;
import com.teydralab.autark.android.phoneuse.UseService;
import com.teydralab.autark.android.relay.Json;
import java.io.IOException;
import java.io.OutputStream;
import java.security.NoSuchAlgorithmException;
import java.util.Map;

final class SelfUpdate {
    static final boolean BUILT = true;
    static final String ACTION_STATUS = "com.teydralab.autark.android.UPDATE_STATUS";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private static volatile boolean running;
    private static volatile UpdateFetch fetch;
    // Main-thread state. A checked APK waits in its Android session, not in an extra file or a second download.
    private static Staged staged;
    private static long nextProbe;
    private static boolean waitingSilently;

    private static final class Staged {
        final Context context;
        final PackageInstaller.Session session;
        final int id;
        final Map<String, Object> release;
        final UpdateIdle idle = new UpdateIdle();
        Staged(Context context, PackageInstaller.Session session, int id, Map<String, Object> release) {
            this.context = context; this.session = session; this.id = id; this.release = release;
        }
    }
    private static volatile UpdateBar.Progress listener;
    private static Map<String, Object> waitingForPermission;
    private static Runnable again;
    private static final UpdateConfirmation<Intent> CONFIRM = new UpdateConfirmation<>();
    private static volatile String text;
    private static volatile int percent = -1;
    private static String action;
    private static Runnable onAction;

    private SelfUpdate() {}

    static boolean busy() { return running || waitingForPermission != null || CONFIRM.pending() != null; }

    /** A screen (new, or back in front) takes over the update's line and sees its last step at once; a download that waits
     * for its next try tries now. */
    static void attach(Activity activity, UpdateBar.Progress progress) {
        listener = progress;
        UpdateFetch waiting = fetch;
        if (waiting != null) waiting.now();
        if (text != null) progress.step(text, percent, action, onAction);
    }

    /** "Update": the permission first, then the download in the background; `retry` reads the release's feed anew and
     * starts again ("Try again" after a failure). */
    static void start(Activity activity, Map<String, Object> release, UpdateBar.Progress progress, Runnable retry) {
        start(activity, release, progress, retry, false);
    }

    /** Automatic downloads may request silent installation, but only after the final idle check. */
    static void startAutomatically(Activity activity, Map<String, Object> release, UpdateBar.Progress progress, Runnable retry) {
        start(activity, release, progress, retry, true);
    }

    private static void start(Activity activity, Map<String, Object> release, UpdateBar.Progress progress, Runnable retry, boolean silent) {
        listener = progress;
        if (busy()) return;
        waitingSilently = silent;
        again = retry;
        if (!UpdateCheck.canInstall(activity)) {
            waitingForPermission = release;
            offerPermission(activity);
            openPermission(activity);
            return;
        }
        running = true;
        Context context = activity.getApplicationContext();
        new Thread(() -> download(context, release, silent && Build.VERSION.SDK_INT >= 31), "autark-self-update").start();
    }

    /** Back from Android's settings: with the permission granted, the update goes on by itself. */
    static void resumed(Activity activity, UpdateBar.Progress progress) {
        listener = progress;
        Map<String, Object> release = waitingForPermission;
        if (release != null) {
            // Settings returns no result. A decline leaves the ordinary Update offer; do not keep an old release pinned.
            waitingForPermission = null;
            if (UpdateCheck.canInstall(activity)) start(activity, release, progress, again, waitingSilently);
        } else if (busy() && text != null) attach(activity, progress);
    }

    private static void offerPermission(Activity activity) {
        step(InstallHint.withHint("Allow Autark to install updates (Install unknown apps), then come back.", android.os.Build.MANUFACTURER, android.os.Build.VERSION.SDK_INT), -1, "Settings", () -> openPermission(activity));
    }

    private static void openPermission(Activity activity) {
        try { activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName()))); }
        catch (ActivityNotFoundException error) {
            try { activity.startActivity(new Intent(Settings.ACTION_SETTINGS)); } catch (ActivityNotFoundException none) { /* the line still says what to allow */ }
        }
    }

    private static void download(Context context, Map<String, Object> release, boolean silent) {
        String name = name(release);
        long total = UpdateRelease.bytes(release);
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        PackageInstaller.Session session = null;
        try {
            Staged loaded = held(context, installer, release);
            if (loaded != null) {
                MAIN.post(() -> { stage(loaded); if (!silent) install(loaded); });
                return;
            }
            step("Downloading " + name + "…", 0, null, null);
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(context.getPackageName());
            params.setSize(total);
            if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(silent
                    ? PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED : PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
            int id = installer.createSession(params);
            session = installer.openSession(id);
            int[] shown = { 0 };
            fetch = new UpdateFetch(Json.str(release, "url"), total, Again.SEND, (read, waiting) -> {
                int now = UpdateRelease.percent(read, total);
                if (waiting) step("Download interrupted. It goes on by itself.", now, null, null);
                else if (now != shown[0]) step("Downloading " + name + "… " + now + " %", now, null, null);
                shown[0] = waiting ? -1 : now;
            });
            String sha256;
            try (OutputStream out = session.openWrite("autark.apk", 0, total)) {
                sha256 = fetch.into(out);
                session.fsync(out);
            }
            if (!UpdateRelease.verified(release, sha256, total)) throw new IOException("the download does not match the release (size or SHA-256)");
            Staged update = new Staged(context, session, id, release);
            if (silent) MAIN.post(() -> stage(update));
            else commit(update, false);
            session = null;
        } catch (IOException | NoSuchAlgorithmException | RuntimeException error) {
            if (session != null) discard(session);
            UpdateCheck.forget(context); // the remembered release may be stale: the next start and "Try again" read the feed anew
            String reason = error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
            MAIN.post(() -> failed("Update failed: " + reason));
        } finally {
            fetch = null;
        }
    }

    private static void stage(Staged update) {
        staged = update;
        memory(update.context).edit().putInt("heldId", update.id).putString("heldSha", UpdateRelease.sha256(update.release)).apply();
        step(name(update.release) + " is downloaded – it installs when you leave Autark", 100, "Install", () -> install(update));
        probe(update);
    }

    /** The APK an earlier run of the app loaded and checked, when it is this release's and Android still has its session. */
    private static Staged held(Context context, PackageInstaller installer, Map<String, Object> release) {
        SharedPreferences memory = memory(context);
        int id = memory.getInt("heldId", -1);
        if (id < 0) return null;
        String sha256 = memory.getString("heldSha", null);
        memory.edit().remove("heldId").remove("heldSha").apply(); // stage() remembers it again
        try {
            if (installer.getSessionInfo(id) == null) return null;
            if (sha256 != null && sha256.equals(UpdateRelease.sha256(release))) return new Staged(context, installer.openSession(id), id, release);
            installer.abandonSession(id); // another release's: its file only takes space
        } catch (IOException | RuntimeException gone) { /* load it anew */ }
        return null;
    }

    private static SharedPreferences memory(Context context) {
        return context.getSharedPreferences("update", Context.MODE_PRIVATE);
    }

    private static void probe(Staged update) {
        if (staged != update) return;
        MainActivity activity = MainActivity.shown();
        long now = SystemClock.elapsedRealtime();
        if (idleNow(activity, update, now)) {
            long id = update.idle.ask(++nextProbe, now);
            if (activity.updateNeedsPage()) activity.askUpdateIdle(id);
            else pageIdle(activity, id, true); // the known-empty native pairing start has no WebView draft
        }
        // Only a staged update has a timer. Finishing the activity or getting no valid reply never defaults to install.
        if (staged == update) MAIN.postDelayed(() -> probe(update), UpdateIdle.QUIET_MS);
    }

    /** From the current page's authenticated port. Re-check native state on Main and take the phone-use lease. */
    static void pageIdle(MainActivity activity, long id, boolean ready) {
        Staged update = staged;
        if (update == null || activity != MainActivity.shown()) return;
        long now = SystemClock.elapsedRealtime();
        if (!update.idle.allow(id, now, ready, idleNow(activity, update, now)) || !UpdatePhoneGate.beginInstall()) return;
        // A phone step could have finished between the first check and the lease; its run may still be active.
        if (!idleNow(activity, update, SystemClock.elapsedRealtime())) {
            UpdatePhoneGate.finishInstall();
            return;
        }
        handOver(update);
    }

    /** "Install": the person's word replaces the wait for an idle moment; only a running phone step still goes first. */
    private static void install(Staged update) {
        if (staged != update) return;
        if (UpdatePhoneGate.beginInstall()) handOver(update);
        else step(name(update.release) + " is downloaded – the AI is using this phone. Tap Install when it is done", 100, "Install", () -> install(update));
    }

    /** The loaded session goes to Android as it is. The caller holds the phone-use lease. */
    private static void handOver(Staged update) {
        staged = null;
        memory(update.context).edit().remove("heldId").remove("heldSha").apply();
        try { commit(update, true); }
        catch (RuntimeException error) {
            discard(update.session);
            UpdateCheck.forget(update.context);
            failed("Update failed: " + error.getClass().getSimpleName());
        }
    }

    private static boolean idleNow(MainActivity activity, Staged update, long now) {
        try {
            return activity != null && activity.updateIdleNow(now) && !UseService.updateBusy() && !CallNotice.ringing(update.context);
        } catch (RuntimeException unknown) { return false; }
    }

    private static void commit(Staged update, boolean silent) {
        if (UpdateCheck.wanted(update.context, update.release) == null) { // the switch went off while it loaded or waited
            discard(update.session);
            UpdateCheck.forget(update.context);
            MAIN.post(() -> failed("Beta versions are off, so " + name(update.release) + " was not installed."));
            return;
        }
        String name = name(update.release);
        step(silent ? "Installing " + name + " – Autark closes for a moment" : "Installing " + name + "…", 100, null, null);
        Intent status = new Intent(update.context, UpdateReceiver.class).setAction(ACTION_STATUS);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        update.session.commit(PendingIntent.getBroadcast(update.context, update.id, status, flags).getIntentSender());
        // Android has the sealed session; closing our handle is not part of the install result.
        try { update.session.close(); } catch (RuntimeException ignored) { /* handed off */ }
    }

    private static void discard(PackageInstaller.Session session) {
        try { session.abandon(); } catch (RuntimeException ignored) { /* already gone */ }
        try { session.close(); } catch (RuntimeException ignored) { /* already closed */ }
    }

    /** Android still owns the install question and the scan. Show its dialog once the app really has focus. */
    static void needsConfirmation(Intent dialog) {
        UpdatePhoneGate.finishInstall();
        CONFIRM.await(dialog);
        running = false;
        step("Confirm the update in Android's dialog", -1, "Install", SelfUpdate::confirmFromBar);
        maybeShowConfirm(MainActivity.shown());
    }

    static void maybeShowConfirm(MainActivity activity) {
        Intent dialog = CONFIRM.takeWhenFocused(activity != null && activity.inFront() && activity.hasWindowFocus());
        if (dialog != null) showConfirm(activity, dialog, false);
    }

    private static void confirmFromBar() {
        MainActivity activity = MainActivity.shown();
        Intent dialog = CONFIRM.pending();
        if (activity != null && activity.inFront() && dialog != null) showConfirm(activity, dialog, true);
    }

    private static void showConfirm(MainActivity activity, Intent dialog, boolean fromBar) {
        try { activity.startActivity(new Intent(dialog).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
        catch (RuntimeException error) {
            // OEM background launch rules may still reject an automatic attempt; keep Install available.
            if (fromBar) failed("Android could not open its install dialog.");
        }
    }

    /** The update ended without this app being replaced (download failed, cancelled or refused). */
    static void failed(String message) {
        UpdatePhoneGate.finishInstall();
        running = false;
        CONFIRM.clear();
        Runnable retry = again;
        step(message, -1, retry == null ? null : "Try again", retry);
    }

    private static void step(String value, int now, String label, Runnable run) {
        text = value; percent = now; action = label; onAction = run;
        MAIN.post(() -> { UpdateBar.Progress progress = listener; if (progress != null) progress.step(value, now, label, run); });
    }

    private static String name(Map<String, Object> release) {
        String version = Json.str(release, "versionName");
        return "Autark" + (version == null ? "" : " " + version);
    }
}
