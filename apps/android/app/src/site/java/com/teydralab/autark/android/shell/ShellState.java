package com.teydralab.autark.android.shell;

// What the app remembers about full access, in its private storage (no backup: allowBackup is false).
// Owns: which companies may use it, the Wi-Fi networks where wireless debugging was allowed, the last use,
// whether it was Autark that switched USB debugging on, or wireless debugging in this moment, or has a pairing open, how the person had
// wireless debugging before the pairing, whether only the person can switch that on here, and in which start of the phone a helper last came in.
// Never: a key, a code or the name of a network the person did not allow there; what a PC did is kept as time and company only.

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

final class ShellState {
    private static final String FILE = "full_access", GRANT = "grant:", PRINTS = "networks", NAMES = "names", POINTS = "points",
        USB = "usb_debugging_by_us", WIRELESS = "wireless_before", OURS = "wireless_by_us", OURS_AT = "wireless_by_us_at", OURS_BOOT = "wireless_by_us_boot", HAND = "by_hand", PAIRED = "paired", PAIRS = "pairs", ANNOUNCED = "announced", USED = "used", USER = "used_by", BOOT = "helper_boot";

    private ShellState() { }

    private static SharedPreferences prefs(Context context) { return context.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE); }

    static boolean granted(Context context, String device) { return device != null && prefs(context).contains(GRANT + device); }

    static boolean any(Context context) { return !all(context).isEmpty(); }

    /** The companies it is on for. */
    static List<String> all(Context context) {
        List<String> all = new ArrayList<>();
        for (String key : prefs(context).getAll().keySet()) if (key.startsWith(GRANT)) all.add(key.substring(GRANT.length()));
        return all;
    }

    /** One of them: the page opens for that one. */
    static String some(Context context) {
        List<String> all = all(context);
        return all.isEmpty() ? null : all.get(0);
    }

    static void grant(Context context, String device) { prefs(context).edit().putLong(GRANT + device, System.currentTimeMillis()).commit(); }

    static void revoke(Context context, String device) { prefs(context).edit().remove(GRANT + device).commit(); }

    /** Switched off everywhere, and the key, the settings right or the helper still has to go: only clear() ends that. */
    static boolean owes(Context context) { return !any(context) && paired(context) != 0; }

    /** The last company is gone: nothing of it stays. One that is switched on in this moment keeps its switch. */
    static void clear(Context context) {
        SharedPreferences.Editor edit = prefs(context).edit();
        for (String key : prefs(context).getAll().keySet()) if (!key.startsWith(GRANT)) edit.remove(key);
        edit.commit();
    }

    // ---- where wireless debugging was allowed

    /** The print comes from the network's addresses, because an app reads a Wi-Fi's name only with the location permission. */
    static boolean known(Context context, String print) {
        for (String one : prefs(context).getStringSet(PRINTS, new HashSet<>())) if (same(one, print)) return true;
        return false;
    }

    /** "network#router": many homes share the first half (every FRITZ!Box), so where both know their router it must be the same one. */
    static boolean same(String one, String other) {
        if (one == null || other == null) return false;
        String[] a = one.split("#", 2), b = other.split("#", 2);
        return a[0].equals(b[0]) && (a[1].isEmpty() || b[1].isEmpty() || a[1].equals(b[1]));
    }

    static void learn(Context context, String print) { add(context, PRINTS, print); }

    static boolean allowedName(Context context, String ssid) { return prefs(context).getStringSet(NAMES, new HashSet<>()).contains(ssid); }

    static boolean told(Context context, String bssid) { return prefs(context).getStringSet(POINTS, new HashSet<>()).contains(bssid); }

    static void learnPoint(Context context, String ssid, String bssid) { add(context, NAMES, ssid); add(context, POINTS, bssid); }

    private static synchronized void add(Context context, String key, String value) {
        if (value == null || value.isEmpty()) return;
        Set<String> all = new HashSet<>(prefs(context).getStringSet(key, new HashSet<>()));
        if (all.add(value)) prefs(context).edit().putStringSet(key, all).apply();
    }

    // ---- what was switched and used

    static boolean switchedUsb(Context context) { return prefs(context).getBoolean(USB, false); }

    static void switchedUsb(Context context, boolean byUs) { prefs(context).edit().putBoolean(USB, byUs).commit(); }

    /** How the person had wireless debugging before they came to pair, until that is done; null: no pairing goes on. */
    static Boolean wirelessBefore(Context context) { return prefs(context).contains(WIRELESS) ? prefs(context).getBoolean(WIRELESS, false) : null; }

    static void wirelessBefore(Context context, Boolean on) {
        SharedPreferences.Editor edit = prefs(context).edit();
        (on == null ? edit.remove(WIRELESS) : edit.putBoolean(WIRELESS, on)).commit();
    }

    /** Autark has switched wireless debugging on and not off again yet. On disk before the switch, because the app can end in these seconds:
     *  its next start then switches it off, and does not take it for the person's own. */
    static boolean wirelessOurs(Context context) { return prefs(context).getBoolean(OURS, false); }

    static void wirelessOurs(Context context, boolean now) {
        if (now) prefs(context).edit().putBoolean(OURS, now).putLong(OURS_AT, SystemClock.elapsedRealtime()).putInt(OURS_BOOT, boot(context)).commit();
        else if (wirelessOurs(context)) prefs(context).edit().putBoolean(OURS, now).commit();
    }

    /** How long ago it noted that, in ms; -1: before this start of the phone, or by an Autark that noted no time. */
    static long oursFor(Context context) {
        long at = prefs(context).getLong(OURS_AT, -1);
        return at < 0 || prefs(context).getInt(OURS_BOOT, -1) != boot(context) ? -1 : SystemClock.elapsedRealtime() - at;
    }

    /** The helper switched it off itself, `ago` ms ago: a note from before that is done with, and what is on now is the person's own. */
    static void helperSwitchedOff(Context context, long ago) { if (oursFor(context) > ago) wirelessOurs(context, false); }

    /** Android refused the app wireless debugging although it has the right to settings (a 17 beta, December 2026): after each restart the person switches it on. */
    static boolean byHand(Context context) { return prefs(context).getBoolean(HAND, false); }

    static void byHand(Context context, boolean now) { if (byHand(context) != now) prefs(context).edit().putBoolean(HAND, now).commit(); }

    /** Android forgets a paired key a week after the pairing, however often it was used since. */
    static long paired(Context context) { return prefs(context).getLong(PAIRED, 0); }

    static void pairedNow(Context context) { prefs(context).edit().putLong(PAIRED, System.currentTimeMillis()).apply(); }

    /** Autark has a pairing open for a renewal: noted on disk before it opens, and taken off when it has ended (ShellReturn.care). */
    static boolean pairs(Context context) { return prefs(context).getBoolean(PAIRS, false); }

    static void pairs(Context context, boolean now) { prefs(context).edit().putBoolean(PAIRS, now).commit(); }

    /** When a renewal last looked for its port over Wi-Fi, 0: never. On disk, because a phone that ends apps often would do it at each start. */
    static long announced(Context context) { return prefs(context).getLong(ANNOUNCED, 0); }

    static void announcedNow(Context context) { prefs(context).edit().putLong(ANNOUNCED, System.currentTimeMillis()).apply(); }

    /** A helper came in. It does not outlive a restart of the phone, and on Android 12 neither do the access points Android was told. */
    static void cameNow(Context context) {
        SharedPreferences.Editor edit = prefs(context).edit();
        if (Build.VERSION.SDK_INT < 33 && prefs(context).getInt(BOOT, -1) != boot(context)) edit.remove(POINTS);
        edit.putInt(BOOT, boot(context)).apply();
    }

    /** One came in since the phone started, so it may still run; true also where nothing is noted (set up before 3.1.62). */
    static boolean mayLive(Context context) { return prefs(context).getInt(BOOT, boot(context)) == boot(context); }

    private static int boot(Context context) { return Settings.Global.getInt(context.getContentResolver(), Settings.Global.BOOT_COUNT, 0); }

    static long used(Context context) { return prefs(context).getLong(USED, 0); }

    static String usedBy(Context context) { return prefs(context).getString(USER, ""); }

    static void usedNow(Context context, String device) { prefs(context).edit().putLong(USED, System.currentTimeMillis()).putString(USER, device).apply(); }
}
