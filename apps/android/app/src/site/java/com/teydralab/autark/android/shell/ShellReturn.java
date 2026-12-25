package com.teydralab.autark.android.shell;

// Brings the helper (ShellHelper) up, and back after a restart: a Wi-Fi the person allowed, wireless debugging on for a few
// seconds, Autark's paired key, the helper started, wireless debugging off again.
// Owns: that way and when it is tried by itself, why it stands still, and what keeps it open: the pairing renewed before
// Android's week is over (on any network and on none), and further access points of an allowed Wi-Fi told to Android.
// Never: tries on a Wi-Fi the person did not allow (Android would ask in the middle of something else), switches USB
// debugging back on after the person switched it off, leaves wireless debugging on because the app ended in those seconds
// (ShellState.wirelessOurs), or circles when a phone ends the helper again and again. What it decides when: ShellRule.
// One thread does it all. What Android allows here, with its sources: docs/PHONE_SECOND_SCREEN.md, "The phone without a PC".

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.RouteInfo;
import android.os.Build;
import android.os.Process;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import com.teydralab.autark.android.AgentsHere;
import com.teydralab.autark.android.shell.ShellRule.Cause;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.security.SecureRandom;
import java.util.Locale;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class ShellReturn {
    static final String WIRELESS = "adb_wifi_enabled";
    private static final String TAG = "AutarkFullAccess", USB = "adb_enabled";
    /** A helper that lives comes to a new app process within its own rounds of five seconds. */
    private static final long COMES_MS = 12_000, RENEW_MS = 24 * 3_600_000L, KEEP_MS = 3_600_000L;
    /** How long a search for the port may take to tell that the person has wireless debugging on, where nobody waits for it: from Android 17 on it alone tells,
     *  and one that missed it would end with their own debugging switched off. */
    private static final long QUIET_MS = Build.VERSION.SDK_INT > 36 ? 5_000 : 1_000;
    private static final Pattern STATUS = Pattern.compile("SSID: \"(.*?)\", BSSID: ([0-9a-fA-F:]{17})");

    private static final ScheduledExecutorService WORK = Executors.newSingleThreadScheduledExecutor(run -> {
        Thread thread = new Thread(run, "full-access");
        thread.setDaemon(true);
        return thread;
    });
    private static Context context;
    private static long began, tried;
    private static volatile long came;
    /** When a helper was started that has not come yet, else 0. It lives and comes by itself (ShellHelper.stay): another one would
     *  only switch wireless debugging on again (14.1.6, run 51454364367: six times 21 s behind Android's crash window). */
    private static volatile long started;
    private static volatile String wifi;
    private static volatile ShellWhy why = ShellWhy.NOTHING;
    /** What the last tries ended with, and how many looks in a row brought no helper. */
    private static volatile ShellWhy last = ShellWhy.NOTHING;
    private static volatile int missed;
    /** The tries of one look have seen wireless debugging on before Autark switched anything: a later search that misses it does not make it off. */
    private static boolean seen;

    private ShellReturn() { }

    /** At every start of the app's process, and when full access is first switched on. */
    static synchronized void start(Context of) {
        if (context != null || !FullAccess.available(of) || !ShellState.any(of) && !ShellState.owes(of)) return;
        context = of.getApplicationContext();
        began = SystemClock.elapsedRealtime();
        ConnectivityManager networks = context.getSystemService(ConnectivityManager.class);
        networks.registerNetworkCallback(new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(), new ConnectivityManager.NetworkCallback() {
            @Override public void onLinkPropertiesChanged(Network network, LinkProperties now) {
                String print = print(now), before = wifi;
                wifi = print;
                if (print != null && !print.equals(before)) later(Cause.JOINED, 3_000);
            }
            @Override public void onLost(Network network) { wifi = null; }
        });
        if (ShellState.wirelessOurs(context)) later(Cause.JOINED, 0); // left on by the app's last run: off at once
        WORK.scheduleWithFixedDelay(() -> look(Cause.JOINED), COMES_MS, 6 * 3_600_000L, TimeUnit.MILLISECONDS);
        WORK.scheduleWithFixedDelay(ShellReturn::keep, KEEP_MS, KEEP_MS, TimeUnit.MILLISECONDS); // hours in which the phone is awake: one that mostly sleeps has few of them in a week
    }

    /** The person has switched it on (again): what was just being given back may be needed again, so the app looks at once and not at the next Wi-Fi. */
    static void wanted(Context of) {
        start(of);
        started = 0; // the one from before ended with the switching off
        afresh();
        if (ShellState.paired(of) != 0) later(Cause.JOINED, 0);
    }

    static ShellWhy why() { return why; }

    private static void afresh() { missed = 0; last = ShellWhy.NOTHING; }

    /** Off for every company, and the app still holds its right to settings: how that goes on (DONE: only with the person). null: nothing is held. */
    static ShellGiveBack owed(Context of) {
        if (ShellState.any(of) || !mayWrite(of)) return null;
        if (!ShellState.owes(of)) return ShellGiveBack.DONE;
        return ShellDoor.here() ? ShellGiveBack.LATE : giveBack(of); // the helper takes it now, or tries again in a minute
    }

    /** The person has just paired it: what Android forgot before no longer counts. */
    static void paired(Context of) {
        ShellState.pairedNow(of);
        afresh();
        why = ShellWhy.NOTHING;
    }

    static void here(Context of) {
        came = SystemClock.elapsedRealtime();
        started = 0;
        ShellState.cameNow(of);
        afresh();
        why = ShellWhy.NOTHING;
        FullAccess.settled(of);
        later(Cause.JOINED, 5_000);
    }

    static void gone() { later(Cause.GONE, 3_000); }

    /** An agent needs it now: true when the helper is there within the time. */
    static boolean need(Context of, long ms) {
        start(of);
        if (ShellDoor.here()) return true;
        Future<?> look = WORK.submit(() -> look(Cause.ASKED));
        try { look.get(ms, TimeUnit.MILLISECONDS); }
        catch (TimeoutException | ExecutionException still) { /* it goes on; the next question finds it */ }
        catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
        return ShellDoor.here();
    }

    /** The person's own tap on the phone (ShellSetup): may switch USB debugging on, and Android may show its question. */
    static void connect(Context of) throws IOException {
        start(of);
        try {
            WORK.submit(() -> {
                seen = false;
                try { if (!already()) through(true); } catch (AdbFailure failed) {
                    ShellWhy now = ShellWhy.of(failed, 0);
                    if (now == ShellWhy.PAIR || now == ShellWhy.HAND) why = why.then(now);
                    throw failed;
                }
                tried = 0; // the person brought it back: should it end again, the next question tries at once. A helper that comes and goes by itself earns no such try
                return null;
            }).get();
        }
        catch (ExecutionException failed) { throw failed.getCause() instanceof IOException ? (IOException) failed.getCause() : new IOException(failed.getCause()); }
        catch (InterruptedException stopped) { Thread.currentThread().interrupt(); throw new IOException("stopped"); }
    }

    /** The last company is switched off: Android forgets Autark's key, the app gives back what it was allowed, the helper ends. Only
     *  the helper can do the first two, so one that is away for the seconds of a new app process is waited for. */
    static void undo(Context of) {
        Context app = of.getApplicationContext();
        WORK.execute(() -> clear(app));
    }

    /** What it cannot do now stays owed (ShellState.owes): each look tries again. */
    private static void clear(Context app) {
        boolean here = ShellDoor.await(began + COMES_MS - SystemClock.elapsedRealtime()); // one that comes later brings a look of its own (here)
        if (ShellState.any(app)) return; // switched on again meanwhile
        boolean usb = ShellState.switchedUsb(app);
        if (here) {
            try { ShellDoor.end(null); } catch (IOException failed) { Log.w(TAG, "something of an agent may still run", failed); }
            // the right goes first: until the pairing goes too, a switch-on in between needs no new one (care() takes the right again)
            try { ShellDoor.run("pm revoke " + app.getPackageName() + " " + Manifest.permission.WRITE_SECURE_SETTINGS); } catch (IOException failed) { Log.w(TAG, "not given back", failed); }
            if (ShellState.any(app)) return;
            if (mayWrite(app)) { later(Cause.JOINED, ShellRule.AGAIN_MS); return; } // still owed, and the pairing is the way to it
            try { if (AdbKey.kept()) ShellDoor.unpair(AdbKey.of().fingerprint()); } catch (IOException failed) { Log.w(TAG, "not unpaired", failed); }
            if (usb) try { ShellDoor.run("settings put global " + USB + " 0"); } catch (IOException ended) { /* debugging as the person had it; that also ends the helper */ }
            ShellDoor.exit();
        } else {
            if (giveBack(app) == ShellGiveBack.LATE) { later(Cause.JOINED, 30_000); return; } // USB debugging stays until then, because the helper would end with it
            if (usb) try { Settings.Global.putInt(app.getContentResolver(), USB, 0); ShellState.switchedUsb(app, false); }
            catch (SecurityException failed) { Log.w(TAG, "USB debugging stays on", failed); return; } // still owed: forgotten, nobody would switch it off any more
            if (!givenBack(app) || ShellState.any(app)) return; // not yet, or switched on again meanwhile
        }
        why = ShellWhy.NOTHING; // the next set-up is a first one again
        try { AdbKey.forget(); } catch (AdbFailure failed) { Log.w(TAG, "the key stays", failed); return; }
        ShellState.clear(app);
    }

    /** Without the helper only adbd takes the right to settings from the app: wireless debugging on once more, for seconds, on a Wi-Fi
     *  where Android does not ask. True when the app no longer holds it, or when this way cannot open any more without the person. */
    private static boolean givenBack(Context app) {
        ShellGiveBack next = giveBack(app);
        if (next != ShellGiveBack.TRY) return next == ShellGiveBack.DONE;
        try {
            boolean was = !ShellState.wirelessOurs(app) && wireless(app, QUIET_MS);
            if (!was) wireless(true);
            try (AdbClient adb = reach(AdbKey.of(), false, null)) {
                if (ShellState.any(app)) return false; // switched on again: it keeps the right
                // in one command, because without the right the app cannot switch it off itself; adbd then ends the connection
                adb.run("pm revoke " + app.getPackageName() + " " + Manifest.permission.WRITE_SECURE_SETTINGS + (was ? "" : "; settings put global " + WIRELESS + " 0"), 10_000);
            } finally { if (!was) { if (mayWrite(app)) wireless(false); else ShellState.wirelessOurs(app, false); } } // the one command did both
        } catch (IOException failed) {
            if (mayWrite(app)) Log.w(TAG, "not given back yet: " + failed.getMessage());
            if (failed instanceof AdbFailure && ((AdbFailure) failed).kind == AdbFailure.Kind.NOT_PAIRED) { why = ShellWhy.PAIR; later(Cause.JOINED, 30_000); } // a helper may still come
        }
        return !mayWrite(app);
    }

    private static ShellGiveBack giveBack(Context app) {
        return ShellGiveBack.of(mayWrite(app), Build.VERSION.SDK_INT, ShellState.byHand(app), why, System.currentTimeMillis() - ShellState.paired(app),
            ShellState.known(app, wifi), SystemClock.uptimeMillis() - Process.getStartUptimeMillis(), ShellState.mayLive(app));
    }

    private static boolean mayWrite(Context app) { return app.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) == PackageManager.PERMISSION_GRANTED; }

    private static void later(Cause cause, long ms) { WORK.schedule(() -> look(cause), ms, TimeUnit.MILLISECONDS); }

    // ---------------------------------------------------------------- one look, always on the one thread

    private static void look(Cause cause) {
        try {
            if (context == null) return;
            if (ShellState.wirelessOurs(context) && ShellRule.askHelper(ShellState.oursFor(context))) ShellDoor.await(began + COMES_MS - SystemClock.elapsedRealtime()); // it says so when it was quicker (ShellHelper.OFF)
            if (ShellState.wirelessOurs(context)) wireless(false); // the app ended while it was on: no look may take it for the person's own
            if (!ShellState.any(context)) { if (ShellState.owes(context)) clear(context); return; }
            if (ShellDoor.await(began + COMES_MS - SystemClock.elapsedRealtime())) { care(); return; }
            long now = SystemClock.elapsedRealtime(), start = started;
            String here = wifi;
            ShellRule.Next next = ShellRule.next(cause, Build.VERSION.SDK_INT, AgentsHere.screen(context), here != null, ShellState.known(context, here), ShellState.byHand(context),
                Settings.Global.getInt(context.getContentResolver(), USB, 0) != 0, now - came, tried == 0 ? -1 : now - tried, start == 0 ? -1 : now - start, missed);
            if (next == ShellRule.Next.LATER) later(Cause.JOINED, ShellRule.LATER_MS);
            if (next == ShellRule.Next.WAIT) why = why.then(last); // not "no Wi-Fi" from a look in between
            if (next.why != null) why = why.then(next.why);
            if (next != ShellRule.Next.TRY) return;
            started = 0;
            seen = false;
            for (int left = 3; ; ) {
                try { through(false); return; } catch (AdbFailure failed) {
                    Log.w(TAG, "not back yet: " + failed.getMessage());
                    if (failed.kind == AdbFailure.Kind.NOT_PAIRED && why != ShellWhy.PAIR) FullAccess.forgotten(context); // here, on Wi-Fi, the person can pair again
                    why = why.then(ShellWhy.of(failed, --left));
                    if (why != ShellWhy.NOTHING || left == 0 || started != 0) break;
                } finally { tried = SystemClock.elapsedRealtime(); }
            }
            if (ShellDoor.here()) return; // it came in this moment
            missed += 1;
            last = why = why.then(ShellRule.missed(why, started != 0, missed));
        } catch (IOException | RuntimeException failed) { Log.w(TAG, "the look failed", failed); }
    }

    /** Wireless debugging is on. From Android 17 on an app always reads 0, there counts what answers within the time. */
    private static boolean wireless(Context of, long ms) {
        return Settings.Global.getInt(of.getContentResolver(), WIRELESS, 0) == 1 || AdbPort.find(of, AdbPort.CONNECT, ms) != 0;
    }

    /** The same asked of the helper: it reads the real value on every Android. */
    private static boolean wirelessOn() throws IOException {
        String on = ShellDoor.run("settings get global " + WIRELESS).trim();
        if (on.isEmpty()) throw new IOException("the helper did not say whether wireless debugging is on");
        return on.equals("1");
    }

    /** After a try with the person that failed: they switched wireless debugging on, Android lets no app switch it off, and no helper came (not on the main thread). */
    static boolean leftOn(Context of) { return ShellState.wirelessOurs(of) && !ShellDoor.here() && wireless(of, QUIET_MS); }

    /** The person goes to Android's page for the pairing and switches wireless debugging on there: how it was before (not on the main thread). */
    static void pairing(Context of) { if (ShellState.wirelessBefore(of) == null) ShellState.wirelessBefore(of, !ShellState.wirelessOurs(of) && wireless(of, 1_000)); }

    /** Wireless debugging on, the helper started, wireless debugging as the person had it. */
    private static void through(boolean person) throws IOException {
        AdbKey key = AdbKey.of();
        Boolean before = ShellState.wirelessBefore(context);
        boolean ours = ShellState.wirelessOurs(context); // a run that was cut off left it on
        boolean was = seen || wireless(context, person ? 1_000 : QUIET_MS); // off, a person would wait on the page for all of it
        seen = was;
        AdbFailure refused = null;
        if (!was) try { wireless(true); } catch (AdbFailure only) { refused = only; was = true; } // the person may have it on and that second missed it: the search in reach() tells
        boolean stays = ShellRule.stays(was, ours, before);
        try {
            AdbClient adb = reach(key, person, refused);
            try {
                if (!"1".equals(adb.run("settings get global " + USB, 10_000).text.trim())) {
                    if (!person) throw new AdbFailure(AdbFailure.Kind.NOT_THERE, "USB debugging was switched off on the phone");
                    // without it adbd, and the helper with it, ends when wireless debugging goes off
                    ShellState.switchedUsb(context, true);
                    try { adb.run("settings put global " + USB + " 1", 5_000); } catch (AdbFailure ended) { /* adbd starts anew */ }
                    adb.close();
                    SystemClock.sleep(3_000);
                    adb = reach(key, person, null);
                }
                String name = context.getPackageName();
                if (!mayWrite(context))
                    adb.run("pm grant " + name + " " + Manifest.permission.WRITE_SECURE_SETTINGS, 10_000);
                adb.run(ShellHelper.start(context.getApplicationInfo().sourceDir, Process.myUid(), name, !stays), 10_000);
                started = SystemClock.elapsedRealtime();
            } finally { adb.close(); }
            if (!ShellDoor.await(20_000)) throw new AdbFailure(AdbFailure.Kind.TIMEOUT, "the helper did not come");
            started = 0; // it may have come before the line above that notes the start
        } finally { if (!stays) wireless(false); }
        trustHere(person, stays);
        if (before != null) ShellState.wirelessBefore(context, null);
    }

    /** The person's way when a look was quicker, with the port the person had just opened: only what through() does at its end is left. Going
     *  through again, the helper would switch wireless debugging on once more (run 51424973667, the beta after 17: it stayed on). */
    private static boolean already() throws IOException {
        if (!ShellDoor.here() || !"1".equals(ShellDoor.run("settings get global " + USB).trim())) return false;
        Boolean before = ShellState.wirelessBefore(context);
        boolean on = wirelessOn(), stays = ShellRule.stays(on, ShellState.wirelessOurs(context), before);
        if (on && !stays) wireless(false);
        trustHere(true, stays);
        if (before != null) ShellState.wirelessBefore(context, null);
        return true;
    }

    private static AdbClient reach(AdbKey key, boolean person, AdbFailure refused) throws AdbFailure {
        for (;;) {
            int port = AdbPort.find(context, AdbPort.CONNECT, person && refused == null ? 40_000 : 10_000); // with the person there Android may ask first
            if (port == 0) throw AdbFailure.missed(Build.VERSION.SDK_INT, Settings.Global.getInt(context.getContentResolver(), WIRELESS, 0) == 1, refused);
            try { return AdbClient.connect(port, key); }
            catch (AdbFailure failed) { if (!failed.tooSoon(System.currentTimeMillis() - ShellState.paired(context))) throw failed; }
            SystemClock.sleep(1_000);
        }
    }

    /** A phone whose Android refuses the app this switch (a 17 beta, December 2026) still lets the helper have it. Refused with the
     *  right to settings, it is remembered: the page then says beforehand that a restart needs the person. */
    private static void wireless(boolean on) throws IOException {
        boolean ours = ShellState.wirelessOurs(context);
        if (on) { ShellState.wirelessOurs(context, true); lend(true); }
        try { Settings.Global.putInt(context.getContentResolver(), WIRELESS, on ? 1 : 0); ShellState.byHand(context, false); }
        catch (SecurityException refused) {
            if (mayWrite(context)) ShellState.byHand(context, true);
            if (ShellDoor.here()) ShellDoor.run("settings put global " + WIRELESS + (on ? " 1" : " 0"));
            else if (on) {
                ShellState.wirelessOurs(context, ours);
                throw new AdbFailure(AdbFailure.Kind.NOT_THERE, "Android does not let the app switch wireless debugging", refused);
            } else { ShellState.wirelessOurs(context, true); return; } // the next helper switches it off
        }
        if (!on) { ShellState.wirelessOurs(context, false); lend(false); }
    }

    private static void lend(boolean on) { if (ShellDoor.here()) ShellDoor.lend(on); }

    // ---------------------------------------------------------------- keeping the way open

    private static void care() throws IOException {
        if (!mayWrite(context)) ShellDoor.run("pm grant " + context.getPackageName() + " " + Manifest.permission.WRITE_SECURE_SETTINGS); // switched off and on again: it was just given back
        // One that was cut off ends first. Where that fails, the key is still renewed
        if (ShellState.pairs(context)) try { pairingEnds(); } catch (IOException | RuntimeException failed) { Log.w(TAG, "the pairing cut off is not closed yet", failed); }
        boolean told = false;
        try { told = wifi != null && trustHere(false, null); } // first: on an access point Android does not know, the renewal over Wi-Fi would bring its question
        finally { if (Math.abs(System.currentTimeMillis() - ShellState.paired(context)) > RENEW_MS) renew(told); } // also after the phone's clock was wrong
    }

    private static void keep() {
        try { if (ShellDoor.here() && ShellState.any(context)) care(); } catch (IOException | RuntimeException failed) { Log.w(TAG, "not renewed", failed); }
    }

    /** Android counts its week from the pairing. The helper opens a new one without a window, and the same key pairs again, all inside
     *  the phone: it takes neither Wi-Fi nor wireless debugging (seen on Android 12, 13, 14, 16, 17 and the beta after it, run 51414778000).
     *  No real phone has shown yet that its maker lets the helper see the port, so there is the way over Wi-Fi beside it. */
    private static void renew(boolean told) throws IOException {
        if (!again(false) && !overWifi(told)) throw new AdbFailure(AdbFailure.Kind.NOT_THERE, "the pairing did not open");
    }

    /** The helper saw no port. With wireless debugging on, Android announces it in an allowed Wi-Fi. `told`: it knows this access point, so it asks nobody. */
    private static boolean overWifi(boolean told) throws IOException {
        if (!ShellRule.announce(told && ShellState.known(context, wifi), Math.abs(System.currentTimeMillis() - ShellState.announced(context)))) return false;
        ShellState.announcedNow(context);
        Log.w(TAG, "the helper saw no port for the pairing: looking for the announced one");
        boolean on = wirelessOn();
        // Off again only while the note says that Autark has it on: where the switch was refused nothing is on, and a new note would take the person's own for ours
        try { if (!on) wireless(true); return again(true); } finally { if (!on && ShellState.wirelessOurs(context)) wireless(false); }
    }

    private static boolean again(boolean search) throws IOException {
        SecureRandom random = new SecureRandom();
        String code = String.format(Locale.ROOT, "%06d", random.nextInt(1_000_000));
        ShellState.pairs(context, true);
        try {
            int port = ShellDoor.pairing("autark-" + Long.toHexString(random.nextLong()), code, search);
            if (port == 0 && search) port = AdbPort.find(context, AdbPort.PAIR, 10_000);
            if (port == 0) return false;
            AdbPairing.pair(port, code, AdbKey.of());
            ShellState.pairedNow(context);
            return true;
        } finally { pairingEnds(); }
    }

    private static void pairingEnds() throws IOException { ShellDoor.pairingEnds(); ShellState.pairs(context, false); }

    /**
     * Android keeps the access points on which wireless debugging may come on without its question. The person allowed this
     * Wi-Fi in the set-up; a further access point of the same one is told here, so that a restart beside it needs no tap.
     * `stays`: the person has wireless debugging on for themselves; null: not known yet. True when Android knows this one now.
     */
    private static boolean trustHere(boolean person, Boolean stays) throws IOException {
        Matcher status = STATUS.matcher(ShellDoor.run("cmd wifi status"));
        if (!status.find()) return false;
        String name = status.group(1), point = status.group(2);
        if (!person && !ShellState.allowedName(context, name)) return false;
        if (person || !ShellState.told(context, point)) {
            boolean on = stays != null ? stays : wirelessOn();
            if (!on) { ShellState.wirelessOurs(context, true); lend(true); }
            try {
                ShellDoor.trust(point, name);
                SystemClock.sleep(2_000);
            } finally { if (!on) wireless(false); } // up to 16 the word of trust also switches it on
            ShellState.learnPoint(context, name, point);
        }
        ShellState.learn(context, wifi);
        return true;
    }

    /** What tells one Wi-Fi from another without its name: its IPv4 network, then "#", then the router's own IPv6 address. */
    private static String print(LinkProperties now) {
        String net = null, router = "";
        for (LinkAddress one : now.getLinkAddresses()) if (one.getAddress() instanceof Inet4Address) net = "/" + one.getPrefixLength();
        if (net == null) return null;
        for (RouteInfo route : now.getRoutes()) {
            if (!route.isDefaultRoute() || route.getGateway() == null) continue;
            if (route.getGateway() instanceof Inet4Address) net = route.getGateway().getHostAddress() + net;
            else if (route.getGateway() instanceof Inet6Address) router = route.getGateway().getHostAddress().replaceAll("%.*", "");
        }
        return net + " " + now.getDomains() + "#" + router;
    }
}
