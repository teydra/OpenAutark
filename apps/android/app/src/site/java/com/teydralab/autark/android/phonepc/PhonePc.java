package com.teydralab.autark.android.phonepc;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import com.teydralab.autark.android.AgentsHere;
import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.io.IOException;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The switch "Run agents on this phone" (docs/PHONE_RUNTIME.md, stage 1): off until the person turns it on in Settings › Devices,
 * beneath the phone's own "Agents may work on this phone" (AgentsHere): with that one off it never runs. The Lite app has no such
 * switch above it; there this one stands alone.
 * The page brings a join code of the phone's own company with it (NativePort 'phonePc'); PhonePcService runs what it starts.
 * One phone is a PC of one company, the one it was switched on in. The switch and that company survive the app's end; the code
 * does not, it stays in memory until the runtime takes it.
 * Removing takes the phone's Linux and everything in it, the company's keys and the agents' files too: a device that was
 * removed never comes back under its old key (apps/desktop remote/accept.ts), so the next join has to begin anew.
 * Owns: the switch, the company it belongs to, what the page is told, starting and removing. Never: part of the Play build –
 * its class of the same name is empty (src/play), and Play forbids programs an app fetches.
 */
public final class PhonePc {
    /** Inside the phone's Linux; outside it is LinuxHome.home, beside `root`, so a new Linux leaves it alone. */
    static final String DATA = LinuxCommand.HOME + "/.autark";
    /** What the first switching on needs, for the question before it (measured, docs/PHONE_RUNTIME.md). */
    private static final int FETCH_MB = 45, KEEP_MB = 125;

    private static final String PREFS = "phonePc", ON = "on", COMPANY = "company", PHONE = "phone", JOINED = "joined", REMOVING = "removing";
    /** One after another: a run, its end, a removal, the next run. */
    private static final ExecutorService WORK = Executors.newSingleThreadExecutor((job) -> { Thread one = new Thread(job, "phonepc"); one.setDaemon(true); return one; });
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static volatile Runnable ear;
    private static volatile PcRun.Status last = PcRun.Status.of(PcRun.State.OFF);
    /** Claude Code and Codex in there, by name, as the runtime that runs now says it. */
    private static final Map<String, PcRun.Program> PROGRAMS = new java.util.concurrent.ConcurrentHashMap<>();
    private static PcRun run;
    private static String code;

    private PhonePc() {}

    /** The open page's port: told on the main thread whenever the state changes. */
    public static void listen(Runnable listener) { ear = listener; }
    public static void unlisten(Runnable listener) { if (ear == listener) ear = null; }

    /** Everything the page's row needs. `company` is the one on the screen. Null, so no row, in an APK built without the Linux part (native/pack.sh). */
    public static Map<String, Object> state(Context context, String company) {
        if (!carried(context)) return null;
        SharedPreferences kept = prefs(context);
        PcRun.Status now = last;
        String its = kept.getString(COMPANY, null);
        Map<String, Object> out = Json.map("t", "phonePc", "available", able(context), "on", kept.getBoolean(ON, false),
            "state", kept.getBoolean(REMOVING, false) ? "removing" : now.state.name().toLowerCase(java.util.Locale.ROOT),
            "joined", kept.getBoolean(JOINED, false), "here", its == null || its.equals(company), "installed", new File(folder(context), "ready").exists(),
            "fetchMb", FETCH_MB, "keepMb", KEEP_MB, "name", name(context));
        String phone = kept.getString(PHONE, null);
        if (phone != null) out.put("phone", phone);
        if (now.why != PcRun.Why.NONE) out.put("why", now.why.name().toLowerCase(java.util.Locale.ROOT));
        if (now.detail != null) out.put("detail", now.detail);
        if (now.step != null) { out.put("step", now.step.name().toLowerCase(java.util.Locale.ROOT)); out.put("done", now.done); out.put("total", now.total); }
        if (now.needed > 0) { out.put("needed", now.needed); out.put("free", now.free); }
        if (now.pause > 0) out.put("pause", now.pause);
        if (now.state == PcRun.State.ON) {
            Map<String, Object> programs = new java.util.HashMap<>();
            for (PcRun.Program one : PROGRAMS.values()) {
                Map<String, Object> said = Json.map("state", one.state, "done", one.done, "total", one.total, "fetchMb", one.fetchMb, "keepMb", one.keepMb);
                if (one.error != null) said.put("error", one.error);
                programs.put(one.name, said);
            }
            out.put("programs", programs);
        }
        return out;
    }

    /** The person turned it on. `joinCode` is null when this phone's PC is in the company already. */
    public static void on(Context context, String company, String phone, String joinCode) {
        SharedPreferences kept = prefs(context);
        String its = kept.getString(COMPANY, null);
        if (company == null || !able(context) || kept.getBoolean(REMOVING, false) || (its != null && !its.equals(company)) || !may(context)) { tell(); return; }
        kept.edit().putBoolean(ON, true).putString(COMPANY, company).putString(PHONE, phone).apply();
        synchronized (PhonePc.class) { if (joinCode != null) code = joinCode; }
        start(context);
    }

    /** The person turned it off, here or in the notice. Everything stays, and the next on needs no code. */
    public static void off(Context context) {
        prefs(context).edit().putBoolean(ON, false).apply();
        halt(context);
    }

    /** The phone's own switch for agents went off (AgentsHere): it stops. Its own switch stays, for when that one is on again. */
    public static void halt(Context context) {
        PhonePcService.forget(context);
        PcRun now;
        synchronized (PhonePc.class) { now = run; code = null; }
        if (now != null) now.stop(); else say(PcRun.Status.of(PcRun.State.OFF));
    }

    /** The person has it on, running or not. */
    public static boolean wanted(Context context) {
        SharedPreferences kept = prefs(context);
        return kept.getBoolean(ON, false) && !kept.getBoolean(REMOVING, false);
    }

    /** The person lets agents work on this phone (an app without that switch refuses nothing here). */
    private static boolean may(Context context) { return AgentsHere.allowed(context); }

    /** Out of the company, and everything it left on this phone goes: Linux, keys, the agents' files. */
    public static void remove(Context context) {
        Context app = context.getApplicationContext();
        prefs(app).edit().putBoolean(ON, false).putBoolean(REMOVING, true).commit(); // an app that ends in the middle goes on with it at its next start
        PhonePcService.forget(app);
        PcRun now;
        synchronized (PhonePc.class) { now = run; code = null; }
        if (now != null) now.leave();
        tell();
        WORK.execute(() -> clear(app));
    }

    /** The app is open: what was left on starts again, a removal that was cut off ends. (By itself, after a restart of the phone: stage 4.) */
    public static void opened(Context context) {
        SharedPreferences kept = prefs(context);
        if (kept.getBoolean(REMOVING, false)) { Context app = context.getApplicationContext(); WORK.execute(() -> clear(app)); return; }
        if (!kept.getBoolean(ON, false) || !may(context)) return;
        if (running()) return; // one on its way out is followed by the next
        // The code went with the app's last end: starting could only say so once more.
        if (!kept.getBoolean(JOINED, false)) { if (last.state == PcRun.State.OFF) say(new PcRun.Status(PcRun.State.FAILED, PcRun.Why.CODE, null, 0, 0, 0, 0, 0, null)); return; }
        if (last.state != PcRun.State.FAILED) start(context);
    }

    /** The phone left `company`, was removed from it or forgets it: a PC of that company does not stay behind on it. */
    public static void forget(Context context, String company) {
        if (company != null && company.equals(prefs(context).getString(COMPANY, null))) remove(context);
    }

    /** The person wants Claude Code or Codex in its Linux (Settings › Devices, after the question with the size). */
    public static void get(String program) { PcRun now; synchronized (PhonePc.class) { now = run; } if (now != null && program != null) now.get(program); }

    /** The licences of the programs the app carries for this, readable whether it is on or not. */
    public static void licences(Context context) { context.startActivity(new Intent(context, LicencesActivity.class)); }

    private static void start(Context context) {
        Context app = context.getApplicationContext();
        // A plain start from the app on screen, as KeepAlive's: after startForegroundService a refusal would be a crash.
        try { app.startService(new Intent(app, PhonePcService.class)); }
        catch (RuntimeException refused) { Log.w("PhonePc", "not started", refused); }
    }

    /** PhonePcService, in the foreground now: runs until it is switched off or cannot go on; `ended` comes on the main thread. */
    static void begin(Context context, PcRun.Watcher watcher, Runnable ended) {
        Context app = context.getApplicationContext();
        PcRun next;
        synchronized (PhonePc.class) { next = new PcRun(new Machine(app), watcher, code); code = null; run = next; }
        PROGRAMS.clear();
        WORK.execute(() -> {
            try { next.run(); }
            catch (RuntimeException broken) { Log.e("PhonePc", "the phone's PC broke off", broken); say(new PcRun.Status(PcRun.State.FAILED, PcRun.Why.OTHER, null, 0, 0, 0, 0, 0, null)); }
            finally {
                synchronized (PhonePc.class) { if (run == next) run = null; }
                MAIN.post(ended);
            }
        });
    }

    static void joined(Context context) { prefs(context).edit().putBoolean(JOINED, true).apply(); }
    static void network() { PcRun now; synchronized (PhonePc.class) { now = run; } if (now != null) now.network(); }
    /** Runs and is not on its way out; what it says is last(). */
    static boolean running() { PcRun now; synchronized (PhonePc.class) { now = run; } return now != null && !now.ends(); }
    static PcRun.Status last() { return last; }
    /** Android ends the service, not the person: the switch stays on, and the app's next opening starts it again. */
    static void pause() { PcRun now; synchronized (PhonePc.class) { now = run; } if (now != null) now.stop(); }

    static void say(PcRun.Status status) {
        PcRun.Status before = last;
        last = status;
        // A download reports every few kilobytes; the page and the notice need each percent once.
        if (status.step == null || status.step != before.step || percent(status) != percent(before)) tell();
    }
    /** Like a download of its own Linux: the page needs each percent once. */
    static void program(PcRun.Program now) {
        PcRun.Program before = PROGRAMS.put(now.name, now);
        if (before == null || !before.state.equals(now.state) || before.percent() != now.percent()) tell();
    }
    static long percent(PcRun.Status status) { return status.total > 0 ? 100 * status.done / status.total : -1; }
    private static void tell() { MAIN.post(() -> { Runnable now = ear; if (now != null) now.run(); }); }

    private static void clear(Context app) {
        try {
            LinuxHome linux = AndroidPhone.linux(app);
            linux.removeWork(); // the keys first
            linux.removeLinux();
            prefs(app).edit().clear().commit();
        } catch (IOException e) { Log.w("PhonePc", "the phone's PC was not removed whole; the app's next start goes on", e); }
        WorkFiles.changed(app); // also where a file stayed: the place in the Files app may be gone already
        say(PcRun.Status.of(PcRun.State.OFF));
    }

    private static SharedPreferences prefs(Context context) { return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    private static File folder(Context context) { return new File(context.getNoBackupFilesDir(), "phonepc"); }

    private static boolean carried(Context context) {
        try { return context.getAssets().list("phonepc").length > 0; } catch (IOException e) { return false; }
    }

    /** The APK installs on 32-bit phones too, whose processors neither Node nor the agents' programs run on. */
    private static boolean able(Context context) {
        return Build.SUPPORTED_64_BIT_ABIS.length > 0 && new File(context.getApplicationInfo().nativeLibraryDir, "libproot.so").exists();
    }

    /** "Galaxy S23 (Linux)": the name the person knows the phone by, and what tells the two entries apart. */
    private static String name(Context context) {
        String given = Settings.Global.getString(context.getContentResolver(), Settings.Global.DEVICE_NAME);
        String name = given == null || given.trim().isEmpty() ? Build.MODEL : given.trim();
        return (name.length() > 45 ? name.substring(0, 45).trim() : name) + " (Linux)";
    }

    private static final class Machine implements PcRun.Machine {
        private final Context app;
        private LinuxHome linux;
        Machine(Context app) { this.app = app; }

        private LinuxHome linux() throws IOException { if (linux == null) linux = AndroidPhone.linux(app); return linux; }

        @Override public void prepare(LinuxHome.Progress progress) throws LinuxFailure, InterruptedException {
            try { linux().prepare(progress); WorkFiles.changed(app); }
            catch (LinuxFailure known) { throw known; }
            catch (IOException e) { throw new LinuxFailure(LinuxFailure.Reason.OTHER, "no folder for the phone's Linux", e); }
        }

        @Override public Process start() throws IOException {
            String phone = prefs(app).getString(PHONE, null);
            List<String> command = new java.util.ArrayList<>(Arrays.asList("node", "/opt/autark-runtime/app/runtime-cli.mjs", "--data", DATA, "--port", "0",
                // no port open to the networks a phone passes through, and nobody asks to join here: it reaches its company by itself
                "--peer", "off", "--attended", "--name", name(app)));
            if (phone != null) { command.add("--phone"); command.add(phone); }
            return linux().start(command, new File(linux().logs, "runtime.log"));
        }

        @Override public void stop(Process process) { LinuxHome.stop(process); }
        @Override public void newNames() throws IOException { linux().refreshNames(); }
    }
}
