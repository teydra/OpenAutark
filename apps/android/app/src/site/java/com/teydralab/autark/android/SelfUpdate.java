// Owns: the website APK's own update (flavor site, Android 0.3.6): started by UpdateCheck on its own (owner 10.11.2026)
// or by "Update", it gets Android's "Install unknown apps" for
// Autark once (Settings, then back), streams the announced APK straight into an Android install session while it
// shows the real percent, checks size and SHA-256 against the release before it commits, and hands the install to
// Android. It always asks Android (12+) for no dialog of its own, also after a press (owner 2.1.2027: the app's own screen
// with the Autark logo, not Android's circle); where Android still wants the person's yes, its dialog comes.
// From a person's press until the app closes the app's own screen stands (covers, UpdateScreen) with the percent. An update
// that loads by itself is silent: the line says "is available", nothing counts, and what goes wrong is not said. Autark that was in front opens again after the install (UpdateReceiver, reopenAt).
// The result comes back through UpdateReceiver. One update at a time; its last step survives a recreated activity.
// A connection that breaks goes on by itself where it stopped (UpdateFetch), at once when the person is back in the app;
// only what another try cannot change fails.
// An APK is loaded once: what loaded by itself waits checked in its session, "Install" commits that same session, and a
// restarted app takes it up again (held). One that was cut off goes on in its session behind the last byte remembered
// (Part), also in a later run of the app. UpdateJob loads it ahead while the app is closed, so a press only installs.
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
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Map;

final class SelfUpdate {
    static final boolean BUILT = true;
    static final String ACTION_STATUS = "com.teydralab.autark.android.UPDATE_STATUS";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final String FILE = "autark.apk";
    /** How often a running download is remembered: what a killed app loads again at most. */
    private static final long REMEMBER_BYTES = 4L * 1024 * 1024;

    private static volatile boolean running;
    private static volatile UpdateFetch fetch;
    // Main-thread state. A checked APK waits in its Android session, not in an extra file or a second download.
    private static Staged staged;
    private static long nextProbe;
    private static boolean waitingSilently;
    /** A person pressed and waits for the new version: the app's own screen stands and the install follows the download. */
    private static volatile boolean pressed;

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

    /** A download in its session: what an earlier run left there, or nothing yet. */
    private static final class Part {
        final PackageInstaller.Session session;
        final int id;
        final long read;
        Part(PackageInstaller.Session session, int id, long read) { this.session = session; this.id = id; this.read = read; }
    }
    /** The running download's own words and percent, for the moment a person presses; null without one. Main thread. */
    private static String loadText;
    private static int loadAt;
    private static Map<String, Object> loads;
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

    /** True while the app's own update screen stands over the page. */
    static boolean covers() { return pressed && (running || CONFIRM.pending() != null); }

    /** "Update" while it loads by itself: from here it is the person's, and the screen shows how far it is. */
    private static void press() {
        if (!running) { UpdateCheck.again(); return; } // it ended unseen meanwhile; what it loaded is kept
        pressed = true;
        if (loadText != null) step(loadText, loadAt, null, null);
        else repeat();
    }

    /** "Keep using Autark", or Back: the download goes on unseen, and the install waits as if it had begun by itself. */
    static void later() {
        pressed = false;
        if (loadText != null) offer(loads);
        else repeat();
    }

    /** The line of an update that loads by itself: it stands still, whatever the download does. */
    private static void offer(Map<String, Object> release) { step(name(release) + " is available", -1, "Update", SelfUpdate::press); }

    /** The same step again: the line and the screen change places. */
    private static void repeat() {
        UpdateBar.Progress progress = listener;
        if (progress != null && text != null) progress.step(text, percent, action, onAction);
    }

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
        pressed = !silent;
        Context context = activity.getApplicationContext();
        new Thread(() -> download(context, release), "autark-self-update").start();
    }

    /** UpdateJob, off the main thread: loads a newer release while nobody waits for it. `done` runs at its end, whatever came. */
    static void ahead(Context context, Runnable done) {
        Map<String, Object> release = null;
        try { release = UpdateCheck.find(context); } catch (IOException | RuntimeException offline) { /* the next round looks again */ }
        Map<String, Object> found = release;
        if (found == null || UpdateRelease.route(found) != UpdateRelease.Route.DOWNLOAD) { done.run(); return; }
        MAIN.post(() -> {
            if (busy() || kept(context, found)) { done.run(); return; }
            running = true;
            pressed = false;
            again = UpdateCheck::again;
            new Thread(() -> { try { download(context, found); } finally { done.run(); } }, "autark-self-update").start();
        });
    }

    /** Android ends the job (the Wi-Fi is gone): its download ends, unless a screen shows it by now. Main thread. */
    static void stopAhead() {
        UpdateFetch loading = fetch;
        if (loading != null && MainActivity.shown() == null) loading.stop();
    }

    /** Back from Android's settings: with the permission granted, the update goes on by itself. */
    static void resumed(Activity activity, UpdateBar.Progress progress) {
        listener = progress;
        UpdateJob.plan(activity);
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

    private static void download(Context context, Map<String, Object> release) {
        String name = name(release);
        long total = UpdateRelease.bytes(release);
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        PackageInstaller.Session session = null;
        try {
            loading(release, "Downloading " + name + "…", 0);
            Staged loaded = held(context, installer, release);
            if (loaded != null) {
                MAIN.post(() -> ready(loaded));
                return;
            }
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            Part part = begun(context, installer, release, digest);
            if (part == null) {
                digest.reset();
                part = begin(context, installer, release, total);
            }
            session = part.session;
            PackageInstaller.Session open = session;
            long from = part.read;
            int[] shown = { -1 };
            long[] remembered = { from };
            String sha256;
            try (OutputStream out = session.openWrite(FILE, from, total)) {
                fetch = new UpdateFetch(Json.str(release, "url"), total, Again.SEND, (read, waiting) -> {
                    int now = UpdateRelease.percent(read, total);
                    if (waiting) loading(release, "Download interrupted. It goes on by itself.", now);
                    else if (now != shown[0]) loading(release, "Downloading " + name + "… " + now + " %", now);
                    shown[0] = waiting ? -1 : now;
                    if (read - remembered[0] >= (waiting ? 1 : REMEMBER_BYTES) && remember(context, open, out, read)) remembered[0] = read;
                });
                sha256 = fetch.into(out, from, digest);
                session.fsync(out);
            }
            if (!UpdateRelease.verified(release, sha256, total)) {
                if (from == 0) throw new IOException("the download does not match the release (size or SHA-256)");
                session = null; // the part from before was damaged: once more from the start
                forgetPart(context);
                discard(open);
                download(context, release);
                return;
            }
            Staged update = new Staged(context, session, part.id, release);
            MAIN.post(() -> ready(update));
            session = null;
        } catch (IOException | NoSuchAlgorithmException | RuntimeException error) {
            UpdateFetch ended = fetch;
            if (session != null && ended != null && ended.stopped()) { // its part stays for the next try
                try { session.close(); } catch (RuntimeException ignored) { /* Android has the file */ }
                MAIN.post(() -> unseen(release));
                return;
            }
            if (session != null) {
                forgetPart(context);
                discard(session);
            }
            UpdateCheck.forget(context); // the remembered release may be stale: the next start and "Try again" read the feed anew
            String reason = error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
            MAIN.post(() -> { if (pressed) failed("Update failed: " + reason); else unseen(release); });
        } finally {
            fetch = null;
        }
    }

    /** A new session for this release, remembered from its start. */
    private static Part begin(Context context, PackageInstaller installer, Map<String, Object> release, long total) throws IOException {
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        params.setSize(total);
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = installer.createSession(params);
        memory(context).edit().putInt("partId", id).putString("partSha", UpdateRelease.sha256(release)).putLong("partRead", 0).commit();
        return new Part(installer.openSession(id), id, 0);
    }

    /** The cut-off download of this same release: its bytes go through `digest` from Android's file. Null: begin anew. */
    private static Part begun(Context context, PackageInstaller installer, Map<String, Object> release, MessageDigest digest) {
        SharedPreferences memory = memory(context);
        int id = memory.getInt("partId", -1);
        if (id < 0) return null;
        long read = memory.getLong("partRead", 0);
        boolean same = read > 0 && UpdateRelease.sha256(release).equals(memory.getString("partSha", null));
        PackageInstaller.Session session = null;
        try {
            if (installer.getSessionInfo(id) != null) {
                session = installer.openSession(id);
                if (same) {
                    try (InputStream in = session.openRead(FILE)) { digest(in, read, digest); }
                    return new Part(session, id, read);
                }
            }
        } catch (IOException | RuntimeException gone) { /* load it anew */ }
        if (session != null) discard(session); // another release's, or unreadable: it only takes space
        forgetPart(context);
        return null;
    }

    private static void digest(InputStream in, long bytes, MessageDigest digest) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        for (long left = bytes; left > 0; ) {
            int n = in.read(buffer, 0, (int) Math.min(buffer.length, left));
            if (n <= 0) throw new EOFException("the part is shorter than remembered");
            digest.update(buffer, 0, n);
            left -= n;
        }
    }

    /** True once the first `read` bytes are on the disk and remembered. */
    private static boolean remember(Context context, PackageInstaller.Session session, OutputStream out, long read) {
        try { session.fsync(out); } catch (IOException | RuntimeException error) { return false; }
        memory(context).edit().putLong("partRead", read).apply();
        return true;
    }

    private static void forgetPart(Context context) { memory(context).edit().remove("partId").remove("partSha").remove("partRead").commit(); }

    /** A download's step: on the update screen for who pressed, else the line stands still. */
    private static void loading(Map<String, Object> release, String value, int now) {
        MAIN.post(() -> {
            boolean first = loadText == null;
            loads = release; loadText = value; loadAt = now;
            if (pressed) step(value, now, null, null);
            else if (first) offer(release);
        });
    }

    /** A download nobody pressed for ended without the file: nothing is said, and "Update" looks again. */
    private static void unseen(Map<String, Object> release) {
        running = false;
        loadText = null;
        if (pressed) { UpdateCheck.again(); return; } // pressed while it ended
        if (MainActivity.shown() != null) offer(release);
        else text = null;
    }

    /** The checked APK is there. Who pressed gets it now; with no screen at all it waits in its session for the next
     * opening; else it installs when the person leaves Autark. */
    private static void ready(Staged update) {
        loadText = null;
        if (MainActivity.shown() == null) {
            keep(update);
            try { update.session.close(); } catch (RuntimeException ignored) { /* Android has the file */ }
            running = false;
            text = null;
            return;
        }
        stage(update);
        if (pressed) install(update);
    }

    private static void keep(Staged update) {
        memory(update.context).edit().putInt("heldId", update.id).putString("heldSha", UpdateRelease.sha256(update.release))
                .remove("partId").remove("partSha").remove("partRead").apply();
    }

    /** True when this release waits loaded and checked in Android's session. An install handed over no longer counts. */
    static boolean kept(Context context, Map<String, Object> release) {
        SharedPreferences memory = memory(context);
        String sha256 = memory.getString("heldSha", null);
        try { return sha256 != null && sha256.equals(UpdateRelease.sha256(release)) && context.getPackageManager().getPackageInstaller().getSessionInfo(memory.getInt("heldId", -1)) != null; }
        catch (RuntimeException unknown) { return false; }
    }

    private static void stage(Staged update) {
        staged = update;
        keep(update);
        // Android 8–11 asks at every install: its question comes only to who taps Install.
        boolean byItself = Build.VERSION.SDK_INT >= 31;
        step(name(update.release) + (byItself ? " is ready – it installs when you leave Autark" : " is ready to install"), -1, "Install", () -> install(update));
        if (byItself) probe(update);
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
        pressed = UpdatePhoneGate.beginInstall();
        if (pressed) handOver(update);
        else step(name(update.release) + " is ready – the AI is using this phone. Tap Install when it is done", -1, "Install", () -> install(update));
    }

    /** The loaded session goes to Android as it is. The caller holds the phone-use lease. */
    private static void handOver(Staged update) {
        staged = null;
        MainActivity activity = MainActivity.shown();
        SharedPreferences.Editor memory = memory(update.context).edit().remove("heldId").remove("heldSha").remove("reopenAt");
        if (activity != null && activity.inFront()) memory.putLong("reopenAt", System.currentTimeMillis());
        memory.commit(); // on the disk now: Android ends this process for the install
        try { commit(update); }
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

    /** The person left Autark before the install ended it: then it does not come back over what they do now. Android's own
     * question on top of Autark is no leaving. */
    static void left(Context context) {
        if (CONFIRM.pending() == null && memory(context).contains("reopenAt")) memory(context).edit().remove("reopenAt").apply();
    }

    private static void commit(Staged update) {
        if (UpdateCheck.wanted(update.context, update.release) == null) { // the switch went off while it loaded or waited
            discard(update.session);
            UpdateCheck.forget(update.context);
            MAIN.post(() -> failed("Beta versions are off, so " + name(update.release) + " was not installed."));
            return;
        }
        String name = name(update.release);
        step("Installing " + name + " – Autark closes for a moment", 100, null, null);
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
        pressed = false;
        loadText = null;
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
