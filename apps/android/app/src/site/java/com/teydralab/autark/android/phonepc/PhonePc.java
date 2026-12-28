package com.teydralab.autark.android.phonepc;

import android.app.Activity;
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
import com.teydralab.autark.android.relay.PhoneConnection;
import java.io.File;
import java.io.IOException;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/**
 * The switch "Run agents on this phone" (docs/PHONE_RUNTIME.md, stage 1): off until the person turns it on in Settings › Devices,
 * beneath the phone's own "Agents may work on this phone" (AgentsHere): with that one off it never runs. The Lite app has no such
 * switch above it; there this one stands alone.
 * The page brings a join code of the phone's own company with it (NativePort 'phonePc'); PhonePcService runs what it starts.
 * One phone is a PC of one company, the one it was switched on in, or one of its own that lives nowhere else (OwnStart). The switch and
 * that company survive the app's end; the code does not, it stays in memory until the runtime takes it.
 * What is on comes back by itself, without the app being opened: after a restart of the phone (once it was unlocked), after an update of
 * the app and after Android ended its process (back(), returns(); BackRule decides). What the person turned off stays off.
 * An own company does not hang on the switch above it, and opening the app starts it again even after a Stop: its pages come from the
 * runtime here, so once that is off nothing else could turn it on.
 * Removing takes the phone's Linux and everything in it, the company's keys and the agents' files too: a device that was
 * removed never comes back under its old key (apps/desktop remote/accept.ts), so the next join has to begin anew. An own company is the
 * only copy: it is removed only after agreed().
 * Owns: the switch, the company it belongs to, what the page is told, starting and removing. Never: part of the Play build –
 * its class of the same name is empty (src/play), and Play forbids programs an app fetches.
 */
public final class PhonePc {
    /** Inside the phone's Linux; outside it is LinuxHome.home, beside `root`, so a new Linux leaves it alone. */
    static final String DATA = LinuxCommand.HOME + "/.autark";
    /** What the first switching on needs, for the question before it (measured, docs/PHONE_RUNTIME.md). */
    private static final int FETCH_MB = 45, KEEP_MB = 125;

    private static final String PREFS = "phonePc", JOINED = "joined";
    static final String ON = "on", COMPANY = "company", PHONE = "phone", REMOVING = "removing"; // OwnStart has the own company's
    /** When it lately started by itself (BackRule.counted); gone once the person opens the app. */
    private static final String BACK = "back";
    /** One after another: a run, its end, a removal, the next run. */
    static final ExecutorService WORK = Executors.newSingleThreadExecutor((job) -> { Thread one = new Thread(job, "phonepc"); one.setDaemon(true); return one; });
    static final Handler MAIN = new Handler(Looper.getMainLooper());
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
        boolean fresh = OwnStart.unfinished(kept); // an own company nobody was ever in makes room for this one
        Map<String, Object> out = Json.map("t", "phonePc", "available", able(context), "on", kept.getBoolean(ON, false),
            "state", kept.getBoolean(REMOVING, false) ? "removing" : now.state.name().toLowerCase(java.util.Locale.ROOT),
            "joined", kept.getBoolean(JOINED, false) && !fresh, "here", its == null ? fresh || !OwnStart.own(kept) : its.equals(company),
            "installed", !fresh && new File(folder(context), "ready").exists(), "fetchMb", FETCH_MB, "keepMb", KEEP_MB, "name", name(context));
        String phone = kept.getString(PHONE, null);
        if (phone != null) out.put("phone", phone);
        if (OwnStart.own(kept) && !fresh) out.put("own", its == null ? "" : its); // which company lives here; "": one that is in no list any more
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
        if (its == null && OwnStart.own(kept)) {
            if (!OwnStart.unfinished(kept)) { tell(); return; } // a company lives here, though in no list: never written over
            remove(context);
            Context app = context.getApplicationContext();
            WORK.execute(() -> MAIN.post(() -> on(app, company, phone, joinCode)));
            return;
        }
        kept.edit().putBoolean(ON, true).putString(COMPANY, company).putString(PHONE, phone).apply();
        AgentsHere.tell(); // whether something is on beneath the phone's switch is part of what its row shows
        synchronized (PhonePc.class) { if (joinCode != null) code = joinCode; }
        start(context);
    }

    /** The person turned it off, here or in the notice. Everything stays, and the next on needs no code. */
    public static void off(Context context) {
        prefs(context).edit().putBoolean(ON, false).commit(); // on the disk before anything ends: what was stopped must not come back by itself
        AgentsHere.tell();
        stop(context);
    }

    /** The phone's own switch for agents went off (AgentsHere): it stops. Its own switch stays, for when that one is on again. */
    public static void halt(Context context) { if (!OwnStart.own(prefs(context))) stop(context); }

    private static void stop(Context context) {
        PhonePcService.forget(context);
        PcRun now;
        synchronized (PhonePc.class) { now = run; code = null; }
        if (now != null) now.stop(); else say(PcRun.Status.of(PcRun.State.OFF));
        DueAlarm.set(context, 0); // after it, so that the runtime's last word sets none again; the service does it at its end too, but Android may have ended that one long ago
    }

    /** The person has it on beneath the phone's own switch for agents, running or not. */
    public static boolean wanted(Context context) {
        SharedPreferences kept = prefs(context);
        return kept.getBoolean(ON, false) && !kept.getBoolean(REMOVING, false) && !OwnStart.own(kept);
    }

    /** Agents live on this phone, running or not: Android should let it work behind a dark screen (BatteryExempt). */
    public static boolean lives(Context context) { SharedPreferences kept = prefs(context); return kept.getBoolean(ON, false) && !kept.getBoolean(REMOVING, false) && !OwnStart.unfinished(kept); }

    /** The person lets agents work on this phone (an app without that switch refuses nothing here). */
    private static boolean may(Context context) { return OwnStart.own(prefs(context)) || AgentsHere.allowed(context); }

    /** What the start screen calls the way in without a PC, or null for none. `adding`: the phone is in a company already. */
    public static String offer(Context context, boolean adding) { return carried(context) && able(context) ? OwnStart.offer(prefs(context), adding) : null; }

    /** The person tapped it: the question with the size, then `yes`. */
    public static String creation(Context context, int user) {
        if (offer(context, false) == null) return null;
        SharedPreferences kept = prefs(context);
        if (kept.getBoolean(REMOVING, false) || kept.contains(COMPANY)) return null;
        if (OwnStart.own(kept) && kept.getInt("founderUser", 0) != user) return null;
        if (OwnStart.here(kept)) return "Open company on this phone";
        return OwnStart.unfinished(kept) ? "Continue setup" : "New company";
    }

    /** Pin the user before the first download. A restart can only resume as that same person. */
    public static boolean prepare(Context context, int user, String name, String company) {
        if (creation(context, user) == null) return false;
        SharedPreferences kept = prefs(context);
        if (OwnStart.own(kept)) return true;
        if (company.isEmpty() || company.length() > 80 || name.isEmpty() || name.length() > 80) return false;
        return kept.edit().putInt("founderUser", user).putString("founder",
            com.teydralab.autark.android.relay.Json.write(com.teydralab.autark.android.relay.Json.map("name", name, "company", company))).commit();
    }

    public static void ask(Activity activity, Runnable yes) { OwnStart.ask(activity, FETCH_MB, KEEP_MB, yes); }

    /** Then: from here to the pairing, as pair/PairRun.start with a code. */
    public static PhoneConnection.Pairing own(Context context, Consumer<PhoneConnection.Paired> done) { return OwnStart.start(context, done); }

    /** The person's Cancel while own() is at it. */
    public static void dropped(Context context) { OwnStart.dropped(context); }

    /** The app keeps a finished pairing as its company `id`. */
    public static void added(Context context, String id, PhoneConnection.Paired paired) { OwnStart.added(context, id, paired); }

    /** `company` lives on this phone, and this is its only copy as far as this phone knows. */
    public static boolean isOwn(Context context, String company) {
        SharedPreferences kept = prefs(context);
        return company != null && OwnStart.own(kept) && company.equals(kept.getString(COMPANY, null));
    }

    /** What the person reads before an own company is deleted; `pcs`: how many PCs it has, this phone among them. */
    public static String question(String name, int pcs) { return OwnWords.delete(name, pcs); }

    /** The person read what is lost and said yes to deleting `company`; its Forget follows (forget). */
    public static void agreed(Context context, String company) { if (isOwn(context, company)) prefs(context).edit().putBoolean(OwnStart.AGREED, true).commit(); }

    /** Out of the company, and everything it left on this phone goes: Linux, keys, the agents' files. */
    public static void remove(Context context) {
        Context app = context.getApplicationContext();
        SharedPreferences kept = prefs(app);
        if (OwnStart.own(kept) && !OwnStart.unfinished(kept) && !kept.getBoolean(OwnStart.AGREED, false)) { tell(); return; } // whoever asks: not without the person's yes
        kept.edit().putBoolean(ON, false).putBoolean(REMOVING, true).commit(); // an app that ends in the middle goes on with it at its next start
        PhonePcService.forget(app);
        PcRun now;
        synchronized (PhonePc.class) { now = run; code = null; }
        if (now != null) now.leave();
        DueAlarm.set(app, 0);
        tell();
        AgentsHere.tell();
        WORK.execute(() -> clear(app));
    }

    /**
     * The phone restarted or the app was updated, and nobody opened it: what was on goes on. From a receiver of BOOT_COMPLETED or
     * MY_PACKAGE_REPLACED, where Android lets a service begin in the background; after a restart that comes once the person unlocked the phone.
     * False: nothing begins.
     */
    public static boolean back(Context context) {
        Context app = context.getApplicationContext();
        if (running()) return true;
        if (!returns(app)) return false;
        if (start(app)) return true;
        // Before Android 12 a plain start needs the app in front, and one that promises its notice does not. Later Android refuses both here, or neither.
        try { app.startForegroundService(new Intent(app, PhonePcService.class)); return true; }
        catch (RuntimeException refused) { Log.w("PhonePc", "not back by itself", refused); PhonePcService.refused(app); return false; }
    }

    /** It may start without the person, and this start is counted. Before the loop's end it says so in a notice. */
    static boolean returns(Context context) {
        SharedPreferences kept = prefs(context);
        boolean own = OwnStart.own(kept);
        if (!carried(context) || !able(context) || !BackRule.may(kept.getBoolean(ON, false), kept.getBoolean(REMOVING, false), own, !OwnStart.unfinished(kept),
            kept.contains(COMPANY), kept.getBoolean(JOINED, false), own || may(context))) return false;
        String counted = BackRule.counted(kept.getString(BACK, null), System.currentTimeMillis());
        if (counted == null) { Log.w("PhonePc", "came back too often in a short time: the person decides now"); PhonePcService.held(context); return false; }
        kept.edit().putString(BACK, counted).commit(); // before it begins: this start may take the app down
        return true;
    }

    /** The app is open: what was left on starts again, a removal that was cut off ends. */
    public static void opened(Context context) {
        SharedPreferences kept = prefs(context);
        if (kept.contains(BACK)) kept.edit().remove(BACK).apply();
        if (kept.getBoolean(REMOVING, false)) { Context app = context.getApplicationContext(); WORK.execute(() -> clear(app)); return; }
        if (OwnStart.own(kept)) {
            if (running() || OwnStart.opening()) return;
            boolean there = kept.contains(COMPANY); // else its set-up was cut off, or it is in no list: the start screen offers it
            if (there != kept.getBoolean(ON, false)) kept.edit().putBoolean(ON, there).apply();
            if (there) start(context);
            return;
        }
        if (!kept.getBoolean(ON, false) || !may(context)) return;
        if (running()) return; // one on its way out is followed by the next
        // The code went with the app's last end: starting could only say so once more.
        if (!kept.getBoolean(JOINED, false)) { if (last.state == PcRun.State.OFF) say(new PcRun.Status(PcRun.State.FAILED, PcRun.Why.CODE, null, 0, 0, 0, 0, 0, null)); return; }
        if (last.state != PcRun.State.FAILED) start(context);
    }

    /** The phone left `company`, was removed from it or forgets it: a PC of that company does not stay behind on it, an own company does until agreed(). */
    public static void forget(Context context, String company) {
        SharedPreferences kept = prefs(context);
        if (company == null || !company.equals(kept.getString(COMPANY, null))) return;
        if (OwnStart.own(kept) && !kept.getBoolean(OwnStart.AGREED, false)) OwnStart.leftBehind(context); else remove(context);
    }

    /** The person wants Claude Code or Codex in its Linux (Settings › Devices, after the question with the size). */
    public static void get(String program) { PcRun now; synchronized (PhonePc.class) { now = run; } if (now != null && program != null) now.get(program); }

    /** The licences of the programs the app carries for this, readable whether it is on or not. */
    public static void licences(Context context) { context.startActivity(new Intent(context, LicencesActivity.class)); }

    static boolean start(Context context) {
        Context app = context.getApplicationContext();
        // A plain start from the app on screen, as KeepAlive's: after startForegroundService a refusal would be a crash.
        try { return app.startService(new Intent(app, PhonePcService.class)) != null; }
        catch (RuntimeException refused) { Log.w("PhonePc", "not started", refused); return false; }
    }

    /** PhonePcService, in the foreground now: runs until it is switched off or cannot go on; `ended` comes on the main thread. */
    static void begin(Context context, PcRun.Watcher watcher, Runnable ended) {
        Context app = context.getApplicationContext();
        PcRun next;
        synchronized (PhonePc.class) { next = new PcRun(new Machine(app), watcher, code); code = null; run = next; }
        PROGRAMS.clear();
        WORK.execute(() -> {
            OwnStart.began(app); // on this thread: the run before has said its last word
            try { next.run(); }
            catch (RuntimeException broken) { Log.e("PhonePc", "the phone's PC broke off", broken); say(new PcRun.Status(PcRun.State.FAILED, PcRun.Why.OTHER, null, 0, 0, 0, 0, 0, null)); }
            finally {
                synchronized (PhonePc.class) { if (run == next) run = null; }
                MAIN.post(ended);
            }
        });
    }

    static void joined(Context context) { prefs(context).edit().putBoolean(JOINED, true).apply(); }
    static void network(String gone) { tell((now) -> now.network(gone)); }
    static void nets(String gone) { tell((now) -> now.nets(gone)); }
    /** To the run there is, if there is one. */
    static void tell(Consumer<PcRun> word) { PcRun now; synchronized (PhonePc.class) { now = run; } if (now != null) word.accept(now); }
    /** Runs and is not on its way out; what it says is last(). */
    static boolean running() { PcRun now; synchronized (PhonePc.class) { now = run; } return now != null && !now.ends(); }
    static PcRun.Status last() { return last; }
    /** Android ends the service, not the person: the switch stays on, and it is back with the phone's next restart or the app's next opening. */
    static void pause() { PcRun now; synchronized (PhonePc.class) { now = run; } if (now != null) now.stop(); }

    static void say(PcRun.Status status) {
        PcRun.Status before = last;
        last = status;
        // A download reports every few kilobytes; the page and the notice need each percent once.
        boolean news = status.step == null || status.step != before.step || percent(status) != percent(before);
        OwnStart.said(status, news);
        if (news) tell();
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
            box(app, linux).forget(); // then what opened them
            linux.removeLinux();
            prefs(app).edit().clear().commit();
            OwnStart.gone();
        } catch (IOException e) { Log.w("PhonePc", "the phone's PC was not removed whole; the app's next start goes on", e); }
        WorkFiles.changed(app); // also where a file stayed: the place in the Files app may be gone already
        say(PcRun.Status.of(PcRun.State.OFF));
    }

    static SharedPreferences prefs(Context context) { return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    private static File folder(Context context) { return new File(context.getNoBackupFilesDir(), "phonepc"); }
    /** Beside the folder the Linux lives in, not in it. */
    private static KeyBox box(Context app, LinuxHome linux) { return new KeyBox(new File(app.getNoBackupFilesDir(), "phonepc-key/box"), new File(linux.home, ".autark"), new KeyLock()); }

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

        private String founder;
        @Override public String founder() { return founder; }
        @Override public String key() throws IOException { return box(app, linux()).key(); }

        @Override public Process start() throws IOException {
            String phone = prefs(app).getString(PHONE, null);
            boolean own = OwnStart.own(prefs(app));
            List<String> command = new java.util.ArrayList<>(Arrays.asList("node", "/opt/autark-runtime/app/runtime-cli.mjs", "--data", DATA, "--port", "0",
                // it listens on 127.0.0.1 only: a PC's company it reaches by itself, and its own is for this app. The networks a phone passes through find no port that stays open
                "--peer", own ? "self" : "off", "--attended", "--key-in", "--name", name(app)));
            if (own) command.add("--own");
            founder = own && OwnStart.unfinished(prefs(app)) ? prefs(app).getString("founder", null) : null;
            if (founder != null) command.add("--founder-in");
            if (phone != null) { command.add("--phone"); command.add(phone); }
            return linux().start(command, new File(linux().logs, "runtime.log"));
        }

        @Override public void stop(Process process) { LinuxHome.stop(process); }
        @Override public void clean() {
            Leftovers.end(new File("/proc"), android.os.Process.myPid(), folder(app), PcRun.GRACE, (pid) -> {
                Log.w("PhonePc", "ends a program that was left over: " + pid);
                android.os.Process.killProcess(pid);
            });
        }
        @Override public void newNames() throws IOException { linux().refreshNames(); }
        @Override public EndedNets.Reading nets() { return AndroidPhone.nets(app); }
    }
}
