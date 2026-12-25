package com.teydralab.autark.android.shell;

// The process that has Android's debugging rights: started once through the phone's own adbd (ShellReturn), it runs as the
// user `shell` from Autark's APK and stays when Wi-Fi and wireless debugging are off again.
// Owns: handing its Binder to the app (ShellDoor) each time the app's process comes up, and what the app may ask of it: one
// adb stream (AdbServer), a short command, trusting a further access point, renewing (ShellPorts) or removing the pairing, ending what an
// agent left running (AgentProcesses), ending itself; and wireless debugging off again when it was on only to start this helper and the
// app, which does that itself, ended in those seconds (LEND: the app says when it has it on later). It also ends a pairing it opened.
// Never: a port or a socket others can reach, an answer to any other app (the caller's uid is checked on every call), or
// starting Autark: a stopped app stays stopped. It ends itself, and before that what
// agents left running, when Autark is removed or force-stopped, or full access is switched off.

import android.annotation.SuppressLint;
import android.app.ActivityManager;
import android.content.AttributionSource;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Binder;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Looper;
import android.os.Parcel;
import android.os.ParcelFileDescriptor;
import android.os.Parcelable;
import android.os.Process;
import android.os.SystemClock;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileDescriptor;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;

@SuppressLint({"PrivateApi", "DiscouragedPrivateApi", "BlockedPrivateApi", "NewApi"}) // runs only from Android 12 on, as shell
public final class ShellHelper extends Binder {
    static final int OPEN = 1, RUN = 2, TRUST = 3, UNPAIR = 4, EXIT = 5, PAIR = 6, PAIRED = 7, END = 8, KEEP = 9, LEND = 10;
    /** OFF: how many ms ago this helper switched wireless debugging off, once. */
    static final String HELPER = "helper", APP = "app", OFF = "off";
    private static final String TAG = "AutarkHelper";
    private static final long GONE_MS = 60_000, OPENS_MS = 10_000, TAKES_MS = 10_000;
    /** Over the 20 s the app waits for its helper before it switches off itself. */
    private static final long LENT_MS = 30_000;
    /** Over the 20 s in which the port may show here or be found over Wi-Fi, and the pairing itself. */
    private static final long PAIRS_MS = 40_000;

    private final int app;
    private final String name;
    private volatile boolean lent; // wireless debugging is on only for this start, and the app may not have switched it off again yet
    private volatile boolean held; // the app has it on for some seconds while this helper runs
    private volatile long off; // when this helper switched it off and the app has not heard of it, else 0
    private volatile long pairs; // when it opened the pairing that is still open, else 0
    private volatile boolean shown; // and the port of that one showed

    private ShellHelper(int app, String name, boolean lent) { this.app = app; this.name = name; this.lent = lent; }

    /** The one command that starts it, for the app and for a helper that follows an update. lent: wireless debugging is on only for this. */
    static String start(String apk, int uid, String name, boolean lent) {
        return "CLASSPATH='" + apk + "' setsid app_process / --nice-name=autark_helper " + ShellHelper.class.getName() + " " + uid + " " + name + (lent ? " lent" : "") + " </dev/null >/dev/null 2>&1 &";
    }

    public static void main(String[] args) throws Exception {
        Looper.prepareMainLooper();
        Object thread = Class.forName("android.app.ActivityThread").getMethod("systemMain").invoke(null);
        Context context = (Context) thread.getClass().getMethod("getSystemContext").invoke(thread);
        ShellHelper helper = new ShellHelper(Integer.parseInt(args[0]), args[1], args.length > 2);
        Thread stay = new Thread(() -> { helper.stay(context); helper.wirelessOff(); System.exit(0); }, "stay");
        stay.start();
        Looper.loop();
    }

    // ---------------------------------------------------------------- reaching the app

    /** Returns when the helper is no longer wanted. */
    private void stay(Context context) {
        String own = System.getenv("CLASSPATH");
        long missing = 0, began = SystemClock.elapsedRealtime();
        for (;;) {
            if (SystemClock.elapsedRealtime() - began > LENT_MS) wirelessOff();
            ApplicationInfo now = installed(context.getPackageManager());
            if (now == null) { // for a moment also while an update is put in
                if (missing == 0) missing = SystemClock.elapsedRealtime();
                if (SystemClock.elapsedRealtime() - missing > GONE_MS) { end(null); return; }
            } else {
                missing = 0;
                if ((now.flags & ApplicationInfo.FLAG_STOPPED) != 0) { end(null); return; } // the person's "Force stop"; Android switches phone use off with it
                if (own != null && !own.equals(now.sourceDir)) { // Autark was updated: go on with its new code
                    try { command(start(now.sourceDir, app, name, false)); return; } catch (IOException failed) { Log.w(TAG, "not started anew", failed); }
                }
                if (running(context)) {
                    try {
                        IBinder there = deliver();
                        if (there == null) { end(null); return; } // switched off
                        long handed = SystemClock.elapsedRealtime();
                        CountDownLatch gone = new CountDownLatch(1);
                        there.linkToDeath(gone::countDown, 0);
                        gone.await();
                        if (pairs != 0) unpaired();
                        began = SystemClock.elapsedRealtime();
                        if (held) { held = false; lent = true; } // it ended in between
                        else if (began - handed > TAKES_MS) lent = false; // the app had the time to do it
                    } catch (Exception failed) { Log.w(TAG, "not delivered: " + cause(failed)); }
                }
            }
            SystemClock.sleep(SystemClock.elapsedRealtime() - began < GONE_MS ? 2_000 : 5_000);
        }
    }

    /** The app does this itself, unless it was ended in those seconds, or stands in Android's crash window, where nothing reaches it. */
    private void wirelessOff() {
        if (!lent) return;
        lent = false;
        try { command("settings put global " + ShellReturn.WIRELESS + " 0"); off = SystemClock.elapsedRealtime(); } catch (IOException failed) { Log.w(TAG, "wireless debugging stays on", failed); }
    }

    /** The helper ends a pairing it opened. */
    private void unpaired() {
        try { pairingEnds(); Log.w(TAG, "the app did not close the pairing: closed here"); } catch (Exception failed) { Log.w(TAG, "the pairing stays open: " + cause(failed)); }
    }

    private void pairingEnds() throws Exception {
        long opened = pairs;
        if (opened != 0) SystemClock.sleep(ShellRule.settles(shown, SystemClock.elapsedRealtime() - opened));
        pairs = 0;
        adb("disablePairing");
    }

    private ApplicationInfo installed(PackageManager packages) {
        try {
            ApplicationInfo info = packages.getApplicationInfo(name, 0);
            return info.uid == app ? info : null;
        } catch (PackageManager.NameNotFoundException none) { return null; }
    }

    private boolean running(Context context) {
        List<ActivityManager.RunningAppProcessInfo> all = context.getSystemService(ActivityManager.class).getRunningAppProcesses();
        if (all != null) for (ActivityManager.RunningAppProcessInfo one : all) if (one.uid == app && one.processName.equals(name)) return true;
        return false;
    }

    /** Hands this Binder to ShellDoor; its answer is the app's own Binder, or null when full access is off. */
    private IBinder deliver() throws Exception {
        String authority = name + ".shell";
        Object manager = ActivityManager.class.getMethod("getService").invoke(null);
        IBinder token = new Binder();
        Object holder = method(manager.getClass(), "getContentProviderExternal", 4).invoke(manager, authority, 0, token, TAG);
        if (holder == null) throw new IllegalStateException("the app's door is not there");
        try {
            Object provider = holder.getClass().getField("provider").get(holder);
            Bundle extras = new Bundle();
            extras.putBinder(HELPER, this);
            if (off != 0) extras.putLong(OFF, SystemClock.elapsedRealtime() - off);
            AttributionSource who = new AttributionSource.Builder(Process.myUid()).setPackageName("com.android.shell").build();
            Bundle answer = (Bundle) method(Class.forName("android.content.IContentProvider"), "call", 5).invoke(provider, who, authority, HELPER, null, extras);
            IBinder there = answer == null ? null : answer.getBinder(APP);
            if (there != null) off = 0;
            return there;
        } finally {
            method(manager.getClass(), "removeContentProviderExternalAsUser", 3).invoke(manager, authority, token, 0);
        }
    }

    private static Method method(Class<?> of, String name, int parameters) throws NoSuchMethodException {
        for (Method one : of.getMethods()) if (one.getName().equals(name) && one.getParameterTypes().length == parameters) return one;
        throw new NoSuchMethodException(name + "/" + parameters);
    }

    private static String cause(Throwable failed) {
        while (failed.getCause() != null) failed = failed.getCause();
        return failed.toString();
    }

    // ---------------------------------------------------------------- what the app may ask

    @Override protected boolean onTransact(int code, Parcel in, Parcel out, int flags) {
        if (getCallingUid() != app) throw new SecurityException("not Autark");
        try {
            switch (code) {
                case OPEN: {
                    ParcelFileDescriptor end = open(in.readString());
                    out.writeNoException();
                    out.writeTypedObject(end, Parcelable.PARCELABLE_WRITE_RETURN_VALUE);
                    return true;
                }
                case RUN: {
                    String said = command(in.readString());
                    out.writeNoException();
                    out.writeString(said);
                    return true;
                }
                case TRUST: trust(in.readString(), in.readString()); out.writeNoException(); return true;
                case UNPAIR: adb("unpairDevice", in.readString()); out.writeNoException(); return true;
                case PAIR: {
                    int port = pairing(in.readString(), in.readString(), in.readInt() != 0);
                    out.writeNoException();
                    out.writeInt(port);
                    return true;
                }
                case PAIRED: pairingEnds(); out.writeNoException(); return true;
                case END: end(in.readString()); out.writeNoException(); return true;
                case KEEP: keep(in.createStringArrayList()); out.writeNoException(); return true;
                case LEND: held = in.readInt() != 0; if (!held) lent = false; out.writeNoException(); return true;
                case EXIT: System.exit(0); return true; // alone: a helper that a newer one replaces ends no work
                default: return false;
            }
        } catch (Exception failed) { throw new IllegalStateException(cause(failed)); } // one of the kinds a Parcel carries
    }

    /** One end of a socket pair for the app; at the other an adb server that ends with it, for this company's agents. */
    private static ParcelFileDescriptor open(String device) throws ErrnoException, IOException {
        FileDescriptor here = new FileDescriptor(), there = new FileDescriptor();
        Os.socketpair(OsConstants.AF_UNIX, OsConstants.SOCK_STREAM, 0, here, there);
        InputStream in = new FilterInputStream(new FileInputStream(here)) {
            @Override public void close() { // wakes a thread that still reads or writes; the descriptor itself is closed below
                try { Os.shutdown(here, OsConstants.SHUT_RDWR); } catch (ErrnoException already) { /* ended */ }
            }
        };
        new Thread(() -> {
            try { new AdbServer(in, new FileOutputStream(here), new AdbServerAndroid(device)).run(); }
            finally { try { Os.close(here); } catch (ErrnoException already) { /* closed */ } }
        }, "adb").start();
        try { return ParcelFileDescriptor.dup(there); } finally { Os.close(there); }
    }

    /** What this company's agents left running, null: every company's. */
    private static void end(String device) { told(AgentProcesses.end(new File("/proc"), Process.myPid(), device, ShellHelper::kill)); }

    /** Only what the agents of these companies left running goes on. */
    private static void keep(List<String> devices) { told(AgentProcesses.keep(new File("/proc"), Process.myPid(), devices, ShellHelper::kill)); }

    private static void kill(int pid) {
        try { Os.kill(pid, OsConstants.SIGKILL); } catch (ErrnoException gone) { /* by itself */ }
    }

    private static void told(int ended) { if (ended > 0) Log.i(TAG, ended + " processes of agents ended"); }

    /** A short command of the app's own (never an agent's: those run in their adb stream), at most ten seconds. */
    private static String command(String line) throws IOException {
        java.lang.Process running = new ProcessBuilder("/system/bin/timeout", "10", "/system/bin/sh", "-c", line).redirectErrorStream(true).start();
        running.getOutputStream().close();
        ByteArrayOutputStream said = new ByteArrayOutputStream();
        byte[] some = new byte[8192];
        try (InputStream from = running.getInputStream()) { for (int n; (n = from.read(some)) > 0; ) said.write(some, 0, n); }
        return new String(said.toByteArray(), StandardCharsets.UTF_8).trim();
    }

    /** Opens Android's pairing without its window and returns the port, 0 when none showed. It needs neither Wi-Fi nor wireless debugging.
     *  On a phone that does not let `shell` read its ports it opens one only when the app will `search` for it as it is announced (ShellReturn). */
    private int pairing(String name, String code, boolean search) throws Exception {
        Set<Integer> before = null;
        try { before = listening(); } catch (IOException blocked) {
            Log.w(TAG, "the phone's open ports cannot be read", blocked);
            if (!search) return 0;
        }
        shown = false;
        adb("enablePairingByQrCode", name, code);
        long opened = pairs = SystemClock.elapsedRealtime();
        new Thread(() -> { SystemClock.sleep(PAIRS_MS); if (pairs == opened) unpaired(); }, "pairs").start();
        if (before == null) return 0;
        for (long end = SystemClock.elapsedRealtime() + OPENS_MS; SystemClock.elapsedRealtime() < end; SystemClock.sleep(50)) {
            int port = ShellPorts.opened(before, listening());
            if (port != 0) { shown = true; return port; }
        }
        Log.w(TAG, "the pairing opened no port that shows, among " + before.size());
        return 0;
    }

    private static Set<Integer> listening() throws IOException { return ShellPorts.ofSystem(read("/proc/net/tcp"), read("/proc/net/tcp6")); }

    private static String read(String file) throws IOException { return new String(Files.readAllBytes(Paths.get(file)), StandardCharsets.UTF_8); }

    /** Android 17 also takes the network's name. Up to 16 this switches wireless debugging on, so the app switches it off again. */
    private static void trust(String bssid, String ssid) throws Exception {
        if (Build.VERSION.SDK_INT >= 37) adb("allowWirelessDebugging", true, bssid, ssid); else adb("allowWirelessDebugging", true, bssid);
    }

    private static void adb(String what, Object... with) throws Exception {
        IBinder service = (IBinder) Class.forName("android.os.ServiceManager").getMethod("getService", String.class).invoke(null, "adb");
        Object manager = Class.forName("android.debug.IAdbManager$Stub").getMethod("asInterface", IBinder.class).invoke(null, service);
        try { method(Class.forName("android.debug.IAdbManager"), what, with.length).invoke(manager, with); }
        catch (InvocationTargetException refused) { throw new IOException(cause(refused)); }
    }
}
