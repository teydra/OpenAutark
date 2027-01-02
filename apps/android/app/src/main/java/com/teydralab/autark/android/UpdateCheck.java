// Owns: the website APK's update check (B-078, D18; Android 0.3.6) – in the release build, at start and on return at most
// once a minute (UpdateRelease.INTERVAL_MS, owner 19.11.2026: every opening; at once when the clock went back), it reads latest-android.json
// of the newest public release (github.com/teydra/OpenAutark: {versionCode, versionName, url, sha256, bytes, signer}); a
// newer versionCode shows the update line at the top (UpdateBar) of the screen on display when the answer arrives, until
// it is installed. Owner 10.11.2026 ("automatisch downloaden … kein Aufwand"): once the person allowed Autark to install
// updates, a newer release downloads and installs by itself (UpdateRelease.automatic – SelfUpdate; Android installs at once
// where it lets an app update itself, else its one confirm dialog); otherwise the line's "Update" does it. The
// found release is remembered, so the line is there at once on the next start, even offline; after a failed download it
// is forgotten, and "Try again" reads the feed anew before it downloads – by itself until the feed answers. While the app
// is closed the website build looks too (find, UpdateJob), so the update is loaded before anyone waits for it.
// The person's "Beta versions" switch (Settings › About, settings.preferences.betaVersions; the page says it as
// {t:'beta', on}) is kept here for the looks without a page: on, the feed is the newest beta's while one is newer than the
// official version; off, a beta is neither looked for nor offered nor installed, and the app on the phone stays.
// An install from Google Play and the Play build read no feed: Play updates them itself, and a GitHub release says nothing
// about what Play offers (UpdateRelease.source). Their line, as often as a feed check, is the neutral "Check in Google
// Play", which opens Autark's Play page – no version, no "available".
// Never: installs anything but through SelfUpdate's checked session, or tells a Play install or the Play build about a
// GitHub release.
package com.teydralab.autark.android;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import com.teydralab.autark.android.phoneuse.Again;
import com.teydralab.autark.android.relay.Json;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;

final class UpdateCheck {
    private static final int MAX_BYTES = 256 * 1024; // the list of releases carries their notes
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static volatile boolean fetching;
    /** "Try again" waits for the next answer: a release found downloads at once. Main thread only. */
    private static boolean retry;
    /** How often the feed did not answer "Try again" in a row. Main thread only. */
    private static int unanswered;
    private static final Runnable LOOK_AGAIN = UpdateCheck::lookAgain;

    private UpdateCheck() {}

    /** At start and on return: shows a remembered newer release at once and looks for a new one when it is time. */
    static void start(Activity activity, UpdateBar bar) {
        if ((activity.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) return; // the preview build updates by hand
        SharedPreferences preferences = preferences(activity);
        if (UpdateRelease.source(installer(activity), SelfUpdate.BUILT) == UpdateRelease.Source.PLAY) {
            if (preferences.contains("release")) preferences.edit().remove("release").apply(); // from the feed before: no news from Play
            long now = System.currentTimeMillis();
            if (UpdateRelease.due(preferences.getLong("playShownAt", 0), now)) { // as often as a feed check, no version claimed
                preferences.edit().putLong("playShownAt", now).apply();
                bar.step(UpdateRelease.PLAY_LINE, -1, UpdateRelease.PLAY_ACTION, () -> OutsideLink.openPlay(activity));
            }
            return;
        }
        if (SelfUpdate.busy()) { SelfUpdate.attach(activity, bar::step); return; }
        long installed = installedCode(activity);
        Map<String, Object> known = wanted(activity, UpdateRelease.newer(preferences.getString("release", ""), installed));
        if (known != null) present(activity, bar, known);
        else if (preferences.contains("release")) preferences.edit().remove("release").apply(); // installed now
        if (!fetching && UpdateRelease.due(preferences.getLong("checkedAt", 0), System.currentTimeMillis())) look(activity, installed);
    }

    /** True with the person's "Beta versions" switch on, as a page last said it. */
    static boolean beta(Context context) { return preferences(context).getBoolean("beta", false); }

    /** A page says the person's switch (main thread). Changed, what was found before goes and the feed is read at once. */
    static void beta(Context context, boolean on) {
        if (beta(context) == on) return;
        preferences(context).edit().putBoolean("beta", on).apply();
        forget(context);
        MainActivity shown = MainActivity.shown();
        if (shown == null || shown.isDestroyed()) return;
        if (!SelfUpdate.busy()) shown.updates().hide(); // a line that offers the other channel's version
        start(shown, shown.updates());
    }

    /** The release unless it is a beta and the switch is off. */
    static Map<String, Object> wanted(Context context, Map<String, Object> release) { return UpdateRelease.wanted(release, beta(context)); }

    /** The feed this person's updates come from (off the main thread). */
    private static String feed(Context context) throws IOException {
        return UpdateRelease.read(releaseTag(context), UpdateRelease.FEED, UpdateCheck::fetch);
    }

    /** The beta this person's updates come from, or null for the official release (off the main thread). */
    static String releaseTag(Context context) { return UpdateRelease.tag(beta(context), UpdateCheck::fetch); }

    /** Floor hint 0.3.29: a PC said this app is too old for it – the feed is read now, not after its minute (start's rules otherwise). */
    static void now(Activity activity, UpdateBar bar) {
        preferences(activity).edit().remove("checkedAt").apply();
        start(activity, bar);
    }

    /** "Try again" after a failed update: the release may have moved on, so the feed is read anew, and a release found
     * downloads at once on the screen shown then. */
    static void again() {
        MainActivity shown = MainActivity.shown();
        if (shown == null || shown.isDestroyed()) return;
        forget(shown);
        retry = true;
        shown.updates().step("Looking for the update…", -1, null, null);
        lookAgain();
    }

    /** Reads the feed for a "Try again" that still waits; with no screen shown the next start does it. */
    private static void lookAgain() {
        MainActivity shown = MainActivity.shown();
        if (retry && !fetching && shown != null && !shown.isDestroyed()) look(shown, installedCode(shown));
    }

    /** Forgets the remembered release and when the feed was read, so the next start reads it anew (a download failed). */
    static void forget(Context context) {
        preferences(context).edit().remove("release").remove("checkedAt").apply();
    }

    /** For UpdateJob, off the main thread and without a screen: the newer release this person's app may load by itself, or
     * null. It is remembered as a look's is. */
    static Map<String, Object> find(Context context) throws IOException {
        if ((context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0 || !canInstall(context)
                || UpdateRelease.source(installer(context), SelfUpdate.BUILT) == UpdateRelease.Source.PLAY) return null;
        String json = feed(context);
        Map<String, Object> release = UpdateRelease.newer(json, installedCode(context));
        SharedPreferences.Editor memory = preferences(context).edit().putLong("checkedAt", System.currentTimeMillis());
        if (release != null) memory.putString("release", json);
        memory.apply();
        return wanted(context, release);
    }

    private static void look(Context context, long installed) {
        if (!SelfUpdate.BUILT) return; // the Play build has no feed, whoever asks
        SharedPreferences preferences = preferences(context);
        fetching = true;
        new Thread(() -> {
            Map<String, Object> release = null;
            boolean answered = true;
            try {
                String json = feed(context);
                preferences.edit().putLong("checkedAt", System.currentTimeMillis()).apply();
                release = UpdateRelease.newer(json, installed);
                if (release != null) preferences.edit().putString("release", json).apply();
            } catch (IOException | RuntimeException error) {
                answered = false; // offline or no feed yet: the next start looks again
            } finally {
                fetching = false;
            }
            Map<String, Object> found = release;
            boolean read = answered;
            MAIN.post(() -> deliver(found, read));
        }, "autark-update").start();
    }

    /** The answer goes to the screen shown now – a recreated activity's, never the destroyed one that asked. */
    private static void deliver(Map<String, Object> release, boolean answered) {
        boolean wanted = retry;
        retry = wanted && !answered; // "Try again" was pressed once and holds until the feed answers
        unanswered = retry ? unanswered + 1 : 0;
        MAIN.removeCallbacks(LOOK_AGAIN); // one wait at a time, also after a look of start's in between
        if (retry) MAIN.postDelayed(LOOK_AGAIN, Again.againIn(unanswered, Again.SEND));
        MainActivity shown = MainActivity.shown();
        if (shown == null || shown.isFinishing() || shown.isDestroyed() || SelfUpdate.busy()) return; // the next start shows what is remembered
        release = wanted(shown, release); // the switch may have gone off meanwhile
        if (release != null && wanted && UpdateRelease.route(release) == UpdateRelease.Route.DOWNLOAD) SelfUpdate.start(shown, release, shown.updates()::step, UpdateCheck::again);
        else if (release != null) present(shown, shown.updates(), release);
        else if (retry) shown.updates().step("The update could not be loaded. It goes on by itself.", -1, null, null);
        else if (wanted) shown.updates().step("No newer Autark is out.", -1, "Try again", UpdateCheck::again);
    }

    /** A newer release on screen: it downloads and installs by itself when it may (UpdateRelease.automatic; the try is
     * remembered per version) or waits loaded from an earlier run of the app, else the update line offers it. */
    private static void present(Activity activity, UpdateBar bar, Map<String, Object> release) {
        SharedPreferences preferences = preferences(activity);
        long now = System.currentTimeMillis();
        boolean loaded = canInstall(activity) && SelfUpdate.kept(activity, release); // nothing to load again, so no wait between two tries
        if (!loaded && !UpdateRelease.automatic(release, canInstall(activity), preferences.getLong("autoCode", -1), preferences.getLong("autoAt", 0), now)) {
            offer(activity, bar, release);
            return;
        }
        if (!loaded) preferences.edit().putLong("autoCode", Json.num(release, "versionCode", -1)).putLong("autoAt", now).apply();
        SelfUpdate.startAutomatically(activity, release, bar::step, UpdateCheck::again);
    }

    /** True when Android already lets Autark install packages ("Install unknown apps" for Autark, allowed once). */
    static boolean canInstall(Context context) {
        try { return Build.VERSION.SDK_INT < 26 || context.getPackageManager().canRequestPackageInstalls(); }
        catch (RuntimeException error) { return false; }
    }

    /** The update line for this release: the app's own download, or the APK's address for a release without checks. */
    private static void offer(Activity activity, UpdateBar bar, Map<String, Object> release) {
        String name = "Autark " + (Json.str(release, "versionName") == null ? "" : Json.str(release, "versionName") + " ");
        if (UpdateRelease.route(release) == UpdateRelease.Route.DOWNLOAD) bar.step(name + "is available", -1, "Update", () -> SelfUpdate.start(activity, release, bar::step, UpdateCheck::again));
        else bar.step(name + "is available", -1, "Update", () -> openBrowser(activity, Json.str(release, "url")));
    }

    private static SharedPreferences preferences(Context context) {
        return context.getApplicationContext().getSharedPreferences("update", Context.MODE_PRIVATE);
    }

    private static void openBrowser(Activity activity, String url) {
        if (!SelfUpdate.BUILT) return;
        try { activity.startActivity(OutsideLink.view(activity, Uri.parse(url))); } catch (RuntimeException error) { /* no browser */ }
    }

    /** The package that installed this app (com.android.vending for Google Play), or null when unknown (adb, a file manager). */
    static String installer(Context context) {
        try {
            if (Build.VERSION.SDK_INT >= 30) return context.getPackageManager().getInstallSourceInfo(context.getPackageName()).getInstallingPackageName();
            return legacyInstaller(context);
        } catch (PackageManager.NameNotFoundException | RuntimeException error) {
            return null;
        }
    }

    @SuppressWarnings("deprecation")
    private static String legacyInstaller(Context context) { return context.getPackageManager().getInstallerPackageName(context.getPackageName()); }

    static long installedCode(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : legacyCode(info);
        } catch (PackageManager.NameNotFoundException error) {
            return Long.MAX_VALUE;
        }
    }

    /** The installed versionName (for the web view's user agent), or "" when unknown. */
    static String installedName(Context context) {
        try { String name = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName; return name == null ? "" : name; }
        catch (PackageManager.NameNotFoundException error) { return ""; }
    }

    @SuppressWarnings("deprecation")
    private static long legacyCode(PackageInfo info) { return info.versionCode; }

    private static String fetch(String url) throws IOException {
        try (InputStream in = PhoneUi.open(url)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int read;
            while ((read = in.read(buffer)) > 0) {
                out.write(buffer, 0, read);
                if (out.size() > MAX_BYTES) throw new IOException("too large");
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
