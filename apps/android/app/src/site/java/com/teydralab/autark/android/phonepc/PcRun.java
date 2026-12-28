package com.teydralab.autark.android.phonepc;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * One switched-on phone PC, from its Linux to its end: sets the Linux up, starts Autark's runtime in it, hands it its key and the
 * join code, sees when it ends and starts it again after a growing pause, and gives up when that does not help. A start that shows no
 * sign of life for long is ended: on a few phones with a changed kernel proot hangs for good. run() is the whole of it, on a thread
 * of its own; every other method may be called from any thread and returns at once.
 * The other end of the lines is apps/desktop src/runtime/remote/attended.ts.
 * Owns: the states the switch and the notice show, the one process, its stdin and stdout. Never: knows Android (PhonePcService
 * does), or lets the key, the join code or a grant go anywhere but where it belongs – that process's stdin, and a grant to the one
 * watcher: no file, no state, no log, no argument, because an agent's shell in there can read the arguments and the environment of
 * every process beside it.
 */
final class PcRun {
    /** AGAIN: it ended or could not begin, and starts by itself after a pause. FAILED: only the person can go on. */
    enum State { OFF, SETUP, STARTING, JOINING, ON, AGAIN, FAILED }

    /** LinuxFailure's reasons, and: CODE no code that still works, JOIN the company said no, KEY this phone no longer opens the runtime's key, HANGS a start without a sign of life, KILLED something outside ended it at once (Android, over a limit of its own), ENDED the runtime stopped. */
    enum Why { NONE, OFFLINE, DOWNLOAD, SPACE, PROCESSOR, PACKAGES, CODE, JOIN, KEY, HANGS, KILLED, ENDED, OTHER }

    /** What this needs of the phone's Linux; a test plays it. */
    interface Machine {
        void prepare(LinuxHome.Progress progress) throws LinuxFailure, InterruptedException;
        /** The key that opens the runtime's stored secrets (KeyBox), or null when this phone keeps it and can no longer read it. */
        String key() throws IOException;
        /** Optional second private line for --founder-in. */
        default String founder() { return null; }
        /** This run started with --own: even without a confirmed number it has a company. */
        default boolean own() { return false; }
        Process start() throws IOException;
        void stop(Process process);
        /** Ends the Linux programs of a start that is over: when Android ends proot alone, what ran in it stays and counts against its limit. */
        void clean();
        /** The phone is in another network: the Linux asks its name servers from now on. */
        void newNames() throws IOException;
        /** This phone's networks, which its Linux cannot see itself; null: not to be read now. May take seconds. */
        EndedNets.Reading nets();
    }

    interface Watcher {
        void changed(Status status);
        /** The Linux is set up or an agent works (true), or neither: the processor may sleep then. */
        void awake(boolean on);
        /** The runtime is in a company, so it needs no code any more. Comes after each start. */
        void joined();
        /** The answer to phone(), the runtime's whole line: this phone's place in the company, with the company's private key. */
        void grant(String line);
        /** The runtime takes this phone's own app at 127.0.0.1 and this port; 0: not now. At each change, and when it ended.
         *  `fp`: the runtime's own fingerprint, empty from one that does not say it yet. */
        void peer(int port, String fp);
        /** When the runtime's next work is due, in milliseconds since 1970; 0: none is. At each change. What it said last holds after it ended, too. */
        void due(long at);
        /** A plan's program in there: how it stands now. */
        void program(Program now);
        void log(String line, Throwable why);
    }

    /** A plan's program in the phone's Linux, as the runtime says it (apps/desktop remote/phone-programs.ts). A number is 0 where it names none. */
    static final class Program {
        /** PHONE_CLIS of apps/desktop shared/model/detection.ts: nothing else gets into the runtime's stdin. */
        private static final java.util.Set<String> KNOWN = new java.util.HashSet<>(java.util.Arrays.asList("claude", "codex", "copilot", "grok-cli", "kimi-cli", "gemini-cli"));
        private static final Pattern TEXT = Pattern.compile("\"(program|state|error)\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");
        private static final Pattern NUMBER = Pattern.compile("\"(done|total|fetchMb|keepMb)\"\\s*:\\s*(\\d{1,15})");
        final String name, state, error; final long done, total, fetchMb, keepMb;
        private Program(String line) {
            String name = null, state = null, error = null; long done = 0, total = 0, fetchMb = 0, keepMb = 0;
            for (Matcher text = TEXT.matcher(line); text.find();) {
                String value = text.group(2).replaceAll("\\\\(.)", "$1");
                if (text.group(1).equals("program")) name = value; else if (text.group(1).equals("state")) state = value; else error = value;
            }
            for (Matcher number = NUMBER.matcher(line); number.find();) {
                long value = Long.parseLong(number.group(2));
                switch (number.group(1)) { case "done": done = value; break; case "total": total = value; break; case "fetchMb": fetchMb = value; break; default: keepMb = value; }
            }
            this.name = name; this.state = state; this.error = error; this.done = done; this.total = total; this.fetchMb = fetchMb; this.keepMb = keepMb;
        }
        /** Null for every other line, and for a program this app does not know. */
        static Program of(String line) {
            if (!line.startsWith("{\"program\":")) return null;
            Program now = new Program(line);
            return known(now.name) && now.state != null ? now : null;
        }
        static boolean known(String name) { return KNOWN.contains(name); }
        long percent() { return total > 0 ? 100 * done / total : -1; }
    }

    /** What the switch shows. `detail` is the runtime's own reason for a refused join; `done` and `total` count bytes. */
    static final class Status {
        final State state; final Why why; final LinuxHome.Step step; final long done, total, needed, free, pause; final String detail;
        Status(State state, Why why, LinuxHome.Step step, long done, long total, long needed, long free, long pause, String detail) {
            this.state = state; this.why = why; this.step = step; this.done = done; this.total = total; this.needed = needed; this.free = free; this.pause = pause; this.detail = detail;
        }
        static Status of(State state) { return new Status(state, Why.NONE, null, 0, 0, 0, 0, 0, null); }
        @Override public String toString() { return state + (why == Why.NONE ? "" : " " + why) + (step == null ? "" : " " + step) + (detail == null ? "" : " (" + detail + ")"); }
    }

    /** Why a round ended. `last`: another round would end the same way. */
    private static final class End {
        final Why why; final boolean last; final long needed, free; final String detail;
        End(Why why, boolean last, long needed, long free, String detail) { this.why = why; this.last = last; this.needed = needed; this.free = free; this.detail = detail; }
    }

    /** A runtime that ended is back within seconds; one that ends each time gets each of these pauses once, then it is FAILED. */
    static final long[] PAUSES = { 2_000, 10_000, 30_000, 120_000, 600_000 };
    /** Ran this long: the next end counts as the first again. */
    static final long STEADY = 10 * 60_000L;
    /** The runtime saves and closes on the end of its stdin; past this it is ended. */
    static final long GRACE = 10_000, GOODBYE = 6_000;
    /**
     * This long without anything new, and a start counts as hanging. Counted from the last sign of life, so a slow download is never cut
     * off. The slowest measured gap is under a minute (docs/PHONE_RUNTIME.md), a slow phone may need several times that. LOADS: while
     * something is fetched, one package of 60 MB on a thin line may bring no new number for minutes, and a silent server has time limits of its own.
     * JOINS: the runtime says nothing while it looks for a PC of the company (3 minutes) and waits for its answer (7, headless-join.ts); then
     * it says itself why it failed, so this has to be longer than both.
     */
    static final long QUIET = 5 * 60_000L, LOADS = 15 * 60_000L, JOINS = 12 * 60_000L;
    /** Its programs ended and its output did not: something it started holds that open. */
    private static final long TAIL = 2_000;
    /** Ended by SIGKILL, as Java counts it. */
    private static final int SIGKILLED = 137;

    // One flat object per line, written by our own runtime: two patterns do, and org.json is not on a computer's class path.
    private static final Pattern WORD = Pattern.compile("\"(company|join|why)\"\\s*:\\s*(?:\"((?:[^\"\\\\]|\\\\.)*)\"|null)");
    private static final Pattern FLAG = Pattern.compile("\"(ready|left|awake)\"\\s*:\\s*(true|false)");
    /** Known by how they begin: a grant holds names a person wrote and most words of the patterns above. */
    private static final String GRANT = "{\"grant\":", PEER = "{\"peer\":", DUE = "{\"due\":", NETS = "{\"nets\":";
    private static final Pattern PORT = Pattern.compile("\\{\"peer\":\\s*(\\d{1,5})\\s*(?:,\\s*\"fp\":\\s*\"([^\"\\\\]{1,200})\"\\s*)?\\}");
    private static final Pattern TIME = Pattern.compile("\\{\"due\":\\s*(\\d{1,15})\\s*\\}");

    private final Machine machine;
    private final Watcher watcher;
    private final long[] pauses;
    private final long quiet, loads, joins;
    private final CountDownLatch left = new CountDownLatch(1);
    private Status status = Status.of(State.STARTING);
    private String code;
    private Process process;
    private Thread thread;
    private boolean ending;
    private boolean online = true;
    private boolean settingUp, working, awake; // run()'s thread only
    private int peer, hangs; // run()'s thread only
    private String fp = ""; // as `peer`: whose port it is
    private long alive, limit; // the last sign of life, and how long until the next one; no limit: nobody waits for one
    private boolean hung;
    /** One list after another, so the last one the runtime hears is the last one read; `ended` is touched only under it. */
    private final Object reading = new Object();
    private final EndedNets ended = new EndedNets();

    /** What shared/company/invite.ts makes; anything else would only be a line of its own in the runtime's stdin. */
    private static final Pattern CODE = Pattern.compile("AJ1-\\d{9}-[A-Za-z0-9_-]{43}");

    /** `code`: the one-time join code, or null when this phone's PC is in its company already. */
    PcRun(Machine machine, Watcher watcher, String code) { this(machine, watcher, code, PAUSES); }
    PcRun(Machine machine, Watcher watcher, String code, long[] pauses) { this(machine, watcher, code, pauses, QUIET, LOADS, JOINS); }
    PcRun(Machine machine, Watcher watcher, String code, long[] pauses, long quiet, long loads, long joins) { this.quiet = quiet; this.loads = loads; this.joins = joins; this.machine = machine; this.watcher = watcher; this.code = code != null && CODE.matcher(code).matches() ? code : null; this.pauses = pauses; }

    synchronized Status status() { return status; }
    /** Switched off or left: what runs of it is on its way out. */
    synchronized boolean ends() { return ending; }

    void run() {
        synchronized (this) { if (ending) { say(Status.of(State.OFF)); return; } thread = Thread.currentThread(); }
        beside("phonepc-quiet", this::watch);
        int tries = 0, failures = 0;
        try {
            while (true) {
                long began = System.nanoTime();
                End end = round();
                hold(false, false); // no pause keeps the phone awake, a setup's that failed neither
                if (ends()) break;
                if (end.why != Why.HANGS) { if (System.nanoTime() - began > STEADY * 1_000_000L) tries = failures = 0; hangs = 0; } // a hang takes long, and is no good run for that
                // Starting it for good would cost battery and, with an agent at work, the model's money each time. A missing network is no failure of its own.
                boolean gaveUp = end.why != Why.OFFLINE && failures++ >= pauses.length;
                if (end.last || gaveUp) { say(new Status(State.FAILED, end.why, null, 0, 0, end.needed, end.free, 0, end.detail)); return; }
                long pause = pauses[Math.min(tries++, pauses.length - 1)];
                if (end.why == Why.OFFLINE) synchronized (this) { online = false; } // before it is said: a network that comes right then ends the pause
                say(new Status(State.AGAIN, end.why, null, 0, 0, 0, 0, pause, end.detail));
                pause(pause, end.why == Why.OFFLINE);
                if (ends()) break;
            }
            say(Status.of(State.OFF));
        } catch (InterruptedException e) {
            say(Status.of(State.OFF)); // stop(): the other one that interrupts, watch(), ends in round()
        } finally {
            hold(false, false);
            synchronized (this) { thread = null; code = null; notifyAll(); }
        }
    }

    /** One try, and what it was if watch() ended it: whatever broke then broke because of that. */
    private End round() throws InterruptedException {
        End end = null;
        synchronized (this) { hung = false; }
        try { end = attempt(); }
        catch (InterruptedException e) { synchronized (this) { if (!hung || ending) throw e; } }
        finally { life(0); }
        synchronized (this) {
            if (!hung || ending) return end;
            Thread.interrupted(); // watch()'s, if it came too late for the setup
        }
        // Once may be a bad moment of the phone; twice in a row it would hang for good.
        return new End(Why.HANGS, ++hangs > 1, 0, 0, null);
    }

    /** Set up what is missing, start, and stay until the runtime ends. */
    private End attempt() throws InterruptedException {
        try {
            hold(true, false); // a download would stand still once the screen is off
            say(Status.of(State.STARTING));
            life(quiet);
            machine.clean();
            LinuxHome.Step[] at = { null }; long[] far = { -1 };
            machine.prepare((step, done, total) -> {
                // The packages' numbers are read again and again, also while nothing moves.
                if (step != at[0] || done != far[0]) { at[0] = step; far[0] = done; life(step == LinuxHome.Step.DOWNLOAD || step == LinuxHome.Step.PACKAGES || done > 0 ? loads : quiet); }
                say(new Status(State.SETUP, Why.NONE, step, done, total, 0, 0, 0, null));
            });
            life(quiet);
            say(Status.of(State.STARTING));
            String key = machine.key();
            if (key == null) return new End(Why.KEY, true, 0, 0, null); // a new one would make everything stored unreadable for good
            return live(machine.start(), key);
        } catch (LinuxFailure e) {
            watcher.log("the phone's Linux could not be set up", e);
            // More room or another processor does not come by itself; a network and a server's file do.
            boolean last = e.reason == LinuxFailure.Reason.SPACE || e.reason == LinuxFailure.Reason.PROCESSOR;
            return new End(Why.valueOf(e.reason.name()), last, e.needed, e.free, null);
        } catch (IOException e) {
            watcher.log("the runtime could not be started", e);
            return new End(Why.OTHER, false, 0, 0, null);
        }
    }

    private End live(Process started, String key) throws InterruptedException {
        try {
            // The runtime reads its key before anything else, so nothing may come earlier: tell() finds no process until this is out.
            try {
                write(started.getOutputStream(), "{\"key\":\"" + key + "\"}");
                String founder = machine.founder();
                if (founder != null) write(started.getOutputStream(), founder);
            }
            catch (IOException e) { watcher.log("the runtime took no key", e); } // how it ended says the rest
            synchronized (this) { process = started; }
            if (ends()) return null;
            nets(null);
            CountDownLatch read = new CountDownLatch(1);
            beside("phonepc-tail", () -> {
                started.waitFor();
                if (!read.await(TAIL, TimeUnit.MILLISECONDS)) machine.clean();
            });
            End refused = null;
            try (BufferedReader lines = new BufferedReader(new InputStreamReader(started.getInputStream(), StandardCharsets.UTF_8))) {
                for (String line = lines.readLine(); line != null; line = lines.readLine()) {
                    End now = heard(line);
                    if (now != null) { refused = now; end(started, false); }
                    synchronized (this) { if (limit > 0) life(refused != null || status.state == State.ON ? 0 : status.state == State.JOINING ? joins : quiet); }
                }
            } catch (IOException e) { watcher.log("the runtime's output broke off", e); }
            finally { read.countDown(); }
            synchronized (this) { if (hung) return null; } // not even its end is waited for: one that hangs may not come to it
            int exit = started.waitFor();
            if (refused != null) return refused;
            if (!ends()) watcher.log("the runtime ended with " + exit, null);
            return new End(exit == SIGKILLED ? Why.KILLED : Why.ENDED, false, 0, 0, null);
        } finally {
            synchronized (this) { process = null; }
            peer(0);
            if (started.isAlive()) machine.stop(started);
            machine.clean();
        }
    }

    /** A sign of life; the next one is due within `next`, 0: none is. */
    private synchronized void life(long next) {
        alive = System.nanoTime(); // stands still while the phone sleeps
        if (limit != next) { limit = next; notifyAll(); }
    }

    /** On a thread of its own, as long as run() is: ends a start that hangs, and round() says so. */
    private void watch() throws InterruptedException {
        while (true) {
            Process now;
            synchronized (this) {
                if (thread == null) return;
                if (limit == 0 || ending) { wait(); continue; }
                long rest = limit - (System.nanoTime() - alive) / 1_000_000L;
                if (rest > 0) { wait(rest); continue; }
                limit = 0;
                hung = true;
                now = process;
                if (now == null) thread.interrupt(); // a program of the setup: LinuxHome ends it then
            }
            watcher.log("no sign of life: this start is ended", null);
            if (now != null) end(now, false);
        }
    }

    private interface Job { void run() throws InterruptedException; }
    private static void beside(String name, Job job) {
        Thread one = new Thread(() -> { try { job.run(); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } }, name);
        one.setDaemon(true);
        one.start();
    }

    /** One line of the runtime. An End means: this runtime is of no use, stop it. */
    private End heard(String line) {
        if (line.startsWith(GRANT)) { watcher.grant(line); return null; }
        if (line.startsWith(PEER)) {
            Matcher port = PORT.matcher(line);
            boolean open = port.matches();
            if (open) fp = port.group(2) == null ? "" : port.group(2);
            peer(open ? Integer.parseInt(port.group(1)) : 0);
            return null;
        }
        if (line.startsWith(DUE)) {
            Matcher time = TIME.matcher(line);
            synchronized (this) { if (!ending) watcher.due(time.matches() ? Long.parseLong(time.group(1)) : 0); } // one on its way out names a time too, and whoever ended it takes the alarm away after this
            return null;
        }
        if (line.startsWith(NETS)) { nets(null); return null; } // a hotspot, say: Android reports none, so the runtime asks before it counts on the list
        Program program = Program.of(line);
        if (program != null) { watcher.program(program); return null; }
        Matcher flag = FLAG.matcher(line);
        if (flag.find()) {
            if (flag.group(1).equals("awake")) hold(settingUp, flag.group(2).equals("true"));
            else if (flag.group(1).equals("left")) left.countDown();
            return null;
        }
        String company = null, join = null, why = null; boolean asked = false;
        for (Matcher word = WORD.matcher(line); word.find();) {
            String value = word.group(2) == null ? null : word.group(2).replaceAll("\\\\(.)", "$1");
            switch (word.group(1)) {
                case "company": asked = true; company = value; break;
                case "join": join = value; break;
                default: why = value;
            }
        }
        if (asked && company == null && !machine.own()) {
            String now;
            synchronized (this) { now = code; }
            if (now == null) return new End(Why.CODE, true, 0, 0, null);
            say(Status.of(State.JOINING));
            tell("{\"join\":\"" + now + "\"}");
            return null;
        }
        if ("failed".equals(join)) return new End(Why.JOIN, true, 0, 0, why);
        if (asked || join != null) {
            synchronized (this) { code = null; } // used up, and never needed again
            hold(false, working);
            watcher.joined();
            say(Status.of(State.ON));
        }
        return null;
    }

    /** The switch goes off: the runtime saves and ends, everything stays where it is. */
    void stop() { end(false); }

    /** The phone leaves the company: the company's PCs hear a goodbye first and drop this device. */
    void leave() { end(true); }

    private void end(boolean goodbye) {
        Process now;
        synchronized (this) {
            if (ending) return;
            ending = true;
            now = process;
            if (now == null && thread != null) thread.interrupt(); // in the setup or in a pause
        }
        if (now != null) end(now, goodbye);
    }

    private void end(Process now, boolean goodbye) {
        beside("phonepc-end", () -> {
            try {
                if (goodbye) { tell("{\"leave\":true}"); left.await(GOODBYE, TimeUnit.MILLISECONDS); }
                now.getOutputStream().close(); // the end of its stdin is what the runtime takes as "stop"
                if (now.waitFor(GRACE, TimeUnit.MILLISECONDS)) return;
            } catch (IOException e) { watcher.log("the runtime's input is closed already", e); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            machine.stop(now);
        });
    }

    /** The phone has a network, perhaps another one than before: the runtime connects anew. `gone`: the interface of the one before, or null. */
    void network(String gone) {
        synchronized (this) { online = true; notifyAll(); if (process == null) return; } // the setup reads the name servers itself, and live() tells the networks
        beside("phonepc-network", () -> { synchronized (reading) {
            try { machine.newNames(); } catch (IOException e) { watcher.log("the new network's name servers could not be written", e); }
            String nets = list(gone);
            tell("{\"reconnect\":true" + (nets == null ? "" : ",\"nets\":" + nets) + "}");
        } });
    }

    /** The phone's addresses changed in a way that breaks no connection by itself, or its last network ended (`gone`: that one's interface). */
    void nets(String gone) {
        beside("phonepc-nets", () -> { synchronized (reading) {
            String nets = list(gone);
            if (nets != null) tell("{\"nets\":" + nets + "}");
        } });
    }

    private String list(String gone) {
        EndedNets.Reading now = machine.nets();
        return now == null ? null : ended.json(now, gone);
    }

    /** This phone's app wants its place in the company the runtime holds itself (OwnCompany makes the line); grant() brings the answer. */
    void phone(String line) { tell(line); }

    /** The person wants a plan's program in there; the runtime answers with program lines. */
    void get(String program) { if (Program.known(program)) tell("{\"get\":\"" + program + "\"}"); }

    /** The time the runtime named has come, by Android's clock: its own timer may have stood still. */
    void due() { tell("{\"due\":true}"); }

    /** Waits, or for a network: whichever comes first. */
    private synchronized void pause(long millis, boolean offline) throws InterruptedException {
        long until = System.nanoTime() + millis * 1_000_000L;
        for (long rest = millis; rest > 0 && !ending && !(offline && online); rest = (until - System.nanoTime()) / 1_000_000L) wait(rest);
    }

    private void tell(String line) {
        Process now;
        synchronized (this) { now = process; }
        if (now == null) return;
        try { write(now.getOutputStream(), line); }
        catch (IOException e) { watcher.log("the runtime no longer reads", e); } // without the line: it may hold the code
    }

    private static void write(OutputStream in, String line) throws IOException {
        synchronized (in) { in.write((line + "\n").getBytes(StandardCharsets.UTF_8)); in.flush(); }
    }

    private void peer(int port) {
        if (peer == port) return;
        peer = port;
        watcher.peer(port, fp);
    }

    private void say(Status next) { synchronized (this) { status = next; } watcher.changed(next); }

    private void hold(boolean setup, boolean work) {
        settingUp = setup;
        working = work;
        if (awake == (setup || work)) return;
        awake = !awake;
        watcher.awake(awake);
    }
}
