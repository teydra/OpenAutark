package com.teydralab.autark.android.phonepc;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PipedInputStream;
import java.io.PipedOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * A switched-on phone PC with a played runtime: what the switch shows, that the join code travels only over the runtime's stdin, when
 * it starts again and when it does not, and that nothing is left running. Run by apps/android/test.ps1 and .github/workflows/phone-pc.yml;
 * the real runtime at the other end of these lines is apps/desktop test/unit/remote/attended.test.ts.
 */
public final class PcRunTest {
    private static final String CODE = "AJ1-123456789-" + String.join("", java.util.Collections.nCopies(43, "k"));
    private static int checks;

    /** Ends the process itself: a failed check leaves its run waiting on a thread of its own, which kept java alive for good (22 December 2026). */
    public static void main(String[] args) {
        try {
            all();
        } catch (Throwable failed) {
            failed.printStackTrace();
            System.exit(1);
        }
        System.out.println("PcRunTest: " + checks + " checks passed");
        System.exit(0);
    }

    private static void all() throws Exception {
        joins();
        startsAgainWithoutACode();
        noCode();
        refused();
        endsAndComesBack();
        givesUp();
        waitsForANetwork();
        noRoom();
        offInTheSetup();
        goodbye();
        deafRuntime();
        newNetwork();
        programs();
    }

    private static void joins() throws Exception {
        Phone phone = new Phone();
        phone.setup = (progress) -> { progress.at(LinuxHome.Step.DOWNLOAD, 1, 4); progress.at(LinuxHome.Step.DOWNLOAD, 4, 4); };
        PcRun run = phone.on(CODE);
        Runtime runtime = phone.runtime();
        runtime.says("{\"ready\":true,\"port\":40123}");
        check(phone.awake, "the phone stays awake while its Linux is set up and starts");
        runtime.says("{\"company\":null}");
        same("{\"join\":\"" + CODE + "\"}", runtime.hears(), "the code goes to the runtime's stdin");
        same("STARTING, SETUP DOWNLOAD, SETUP DOWNLOAD, STARTING, JOINING", phone.said(5), "what the switch shows on the way");
        check(!phone.joined, "asking is not joining");
        runtime.says("{\"join\":\"joined\"}");
        same("ON", phone.said(1), "joined");
        check(phone.joined, "the next start needs no code");
        phone.sleeps(true);
        runtime.says("{\"awake\":true}");
        phone.sleeps(false);
        runtime.says("{\"awake\":false}");
        phone.sleeps(true);
        run.stop();
        check(runtime.inputEnds(), "off closes the runtime's stdin, which is its order to save and end");
        runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
        check(!phone.log.toString().contains("kkk"), "the code is in no log: " + phone.log);
        same(0, phone.killed, "a runtime that ends by itself is not killed");
    }

    private static void startsAgainWithoutACode() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null);
        phone.runtime().says("{\"company\":\"123456789\"}");
        same("STARTING, STARTING, ON", phone.said(3), "a phone that is in its company goes straight on");
        run.stop();
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
    }

    private static void noCode() throws Exception {
        for (String code : new String[] { null, "AJ1-1\"}\n{\"leave\":true", "" }) {
            Phone phone = new Phone();
            phone.on(code);
            phone.runtime().says("{\"company\":null}");
            check(phone.runtime.inputEnds(), "without a code there is nothing to ask, so the runtime ends");
            phone.runtime.ends(0);
            same("STARTING, STARTING, FAILED CODE", phone.said(3), "only the person can bring a new code");
            phone.over();
            same(1, phone.starts, "it does not try again by itself");
        }
    }

    private static void refused() throws Exception {
        Phone phone = new Phone();
        phone.on(CODE);
        phone.runtime().says("{\"company\":null}");
        phone.runtime.says("{\"join\":\"failed\",\"why\":\"This code \\\"has\\\" expired\"}");
        phone.runtime.hears();
        check(phone.runtime.inputEnds(), "a refused runtime ends");
        phone.runtime.ends(0);
        same("STARTING, STARTING, JOINING, FAILED JOIN (This code \"has\" expired)", phone.said(4), "with the company's reason");
        phone.over();
        same(1, phone.starts, "a refused code is not tried twice");
        check(!phone.joined, "refused is not joined");
    }

    private static void endsAndComesBack() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null, 20, 60_000);
        phone.runtime().says("{\"company\":\"1\"}");
        phone.runtime.says("{\"awake\":true}");
        phone.sleeps(false);
        phone.runtime.ends(137); // Android ended it
        same("STARTING, STARTING, ON, AGAIN ENDED", phone.said(4), "it says so");
        phone.sleeps(true);
        phone.runtime().says("{\"company\":\"1\"}");
        same("STARTING, STARTING, ON", phone.said(3), "and is back by itself after the first pause");
        phone.runtime.ends(1);
        same("AGAIN ENDED", phone.said(1), "again");
        same(60_000L, run.status().pause, "the next pause is longer");
        run.stop();
        same("OFF", phone.said(1), "off ends a pause at once");
        phone.over();
        same(2, phone.starts, "and nothing starts after it");
    }

    /** A runtime that ends each time is not started for good: every pause once, then only the person can go on. */
    private static void givesUp() throws Exception {
        Phone phone = new Phone();
        phone.on(null, 5, 10);
        for (int at = 0; at < 2; at++) {
            phone.runtime().says("{\"company\":\"1\"}");
            phone.runtime.ends(1);
            same("STARTING, STARTING, ON, AGAIN ENDED", phone.said(4), "end " + (at + 1));
        }
        phone.runtime().ends(1);
        same("STARTING, STARTING, FAILED ENDED", phone.said(3), "every pause is used up: it stops and says so");
        phone.over();
        same(3, phone.starts, "and nothing starts after it");

        Phone away = new Phone();
        away.setup = (progress) -> { if (away.setups++ < 6) throw new LinuxFailure(LinuxFailure.Reason.OFFLINE, "no connection", null); };
        PcRun run = away.on(null, 5, 10);
        for (int at = 0; at < 6; at++) same("STARTING, AGAIN OFFLINE", away.said(2), "without a network it waits on");
        away.runtime().says("{\"company\":\"1\"}");
        same("STARTING, STARTING, ON", away.said(3), "and is there once the network is");
        run.stop();
        away.runtime.ends(0);
        same("OFF", away.said(1), "off");
        away.over();
    }

    private static void waitsForANetwork() throws Exception {
        Phone phone = new Phone();
        phone.setup = (progress) -> { if (phone.starts == 0 && phone.setups++ == 0) throw new LinuxFailure(LinuxFailure.Reason.OFFLINE, "no connection", null); };
        PcRun run = phone.on(null, 60_000);
        same("STARTING, AGAIN OFFLINE", phone.said(2), "no network");
        phone.sleeps(true);
        run.network();
        phone.runtime().says("{\"company\":\"1\"}");
        same("STARTING, STARTING, ON", phone.said(3), "a network ends the pause");
        run.stop();
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
    }

    private static void noRoom() throws Exception {
        Phone phone = new Phone();
        phone.setup = (progress) -> { throw new LinuxFailure(LinuxFailure.Reason.SPACE, "full", null, 350, 20); };
        PcRun run = phone.on(CODE);
        same("STARTING, FAILED SPACE", phone.said(2), "no room");
        phone.over();
        same("350 20", run.status().needed + " " + run.status().free, "with what is needed and what is there");
        same(1, phone.setupCalls, "room does not come by itself");
    }

    private static void offInTheSetup() throws Exception {
        Phone phone = new Phone();
        CountDownLatch there = new CountDownLatch(1);
        phone.setup = (progress) -> { there.countDown(); Thread.sleep(60_000); };
        PcRun run = phone.on(CODE);
        there.await();
        run.stop();
        same("STARTING, OFF", phone.said(2), "off in the middle of a download");
        phone.over();
        same(0, phone.starts, "nothing was started");
        check(!phone.awake, "and the phone may sleep");

        Phone late = new Phone();
        PcRun never = new PcRun(late, late, CODE);
        never.stop();
        never.run();
        same("OFF", late.said(1), "off before it began");
        same(0, late.setupCalls, "it does not begin at all");
    }

    private static void goodbye() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null);
        phone.runtime().says("{\"company\":\"1\"}");
        phone.said(3);
        run.leave();
        same("{\"leave\":true}", phone.runtime.hears(), "the company hears a goodbye first");
        check(!phone.runtime.closed.await(200, TimeUnit.MILLISECONDS), "the runtime has the time to send it");
        phone.runtime.says("{\"left\":true}");
        check(phone.runtime.inputEnds(), "then it ends");
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "gone");
        phone.over();
    }

    /** A runtime that hears nothing any more: ended by force, not waited for. */
    private static void deafRuntime() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null);
        phone.runtime().says("{\"company\":\"1\"}");
        phone.said(3);
        phone.runtime.ends = false;
        run.stop();
        same("OFF", phone.said(1), "off");
        phone.over();
        same(1, phone.killed, "a runtime that does not end is ended");
    }

    private static void newNetwork() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null);
        phone.runtime().says("{\"company\":\"1\"}");
        phone.said(3);
        run.network();
        same("{\"reconnect\":true}", phone.runtime.hears(), "another network: the runtime connects anew");
        same(1, phone.names, "and asks that network's name servers");
        run.stop();
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
    }

    /** Claude Code and Codex in there: each line reaches the page, a tap reaches the runtime, and nothing else gets into its stdin. */
    private static void programs() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null);
        phone.runtime().says("{\"company\":\"1\"}");
        phone.said(3);
        phone.runtime.says("{\"program\":\"claude\",\"state\":\"missing\",\"fetchMb\":160,\"keepMb\":330}");
        PcRun.Program claude = phone.programs.poll(5, TimeUnit.SECONDS);
        same("claude missing 160 330", claude.name + " " + claude.state + " " + claude.fetchMb + " " + claude.keepMb, "what is not there says what it takes");
        run.get("claude");
        same("{\"get\":\"claude\"}", phone.runtime.hears(), "the person's tap");
        phone.runtime.says("{\"program\":\"claude\",\"state\":\"downloading\",\"done\":40000000,\"total\":160000000}");
        same(25L, phone.programs.poll(5, TimeUnit.SECONDS).percent(), "how far it is");
        phone.runtime.says("{\"program\":\"claude\",\"state\":\"failed\",\"error\":\"It said \\\"state\\\":\\\"there\\\", but no.\"}");
        PcRun.Program failed = phone.programs.poll(5, TimeUnit.SECONDS);
        same("failed It said \"state\":\"there\", but no.", failed.state + " " + failed.error, "a reason's own words change nothing else");
        phone.runtime.says("{\"program\":\"other\",\"state\":\"there\"}");
        run.get("other\"}\n{\"leave\":true");
        run.network();
        same("{\"reconnect\":true}", phone.runtime.hears(), "a name it does not know never reaches the runtime");
        same(null, phone.programs.poll(), "nor the page");
        run.stop();
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
    }

    private interface Setup { void run(LinuxHome.Progress progress) throws LinuxFailure, InterruptedException; }

    private static final class Phone implements PcRun.Machine, PcRun.Watcher {
        final LinkedBlockingQueue<String> said = new LinkedBlockingQueue<>();
        final LinkedBlockingQueue<Runtime> started = new LinkedBlockingQueue<>();
        final LinkedBlockingQueue<PcRun.Program> programs = new LinkedBlockingQueue<>();
        final StringBuffer log = new StringBuffer();
        volatile boolean awake, joined;
        volatile int starts, setups, setupCalls, killed, names;
        Setup setup = (progress) -> { };
        Runtime runtime;
        private Thread thread;

        PcRun on(String code, long... pauses) {
            PcRun run = pauses.length == 0 ? new PcRun(this, this, code) : new PcRun(this, this, code, pauses);
            thread = new Thread(run::run);
            thread.start();
            return run;
        }
        Runtime runtime() throws InterruptedException { runtime = started.poll(5, TimeUnit.SECONDS); if (runtime == null) throw new AssertionError("no runtime was started; " + said); return runtime; }
        String said(int count) throws InterruptedException {
            List<String> all = new ArrayList<>();
            for (int at = 0; at < count; at++) { String one = said.poll(5, TimeUnit.SECONDS); all.add(one == null ? "nothing" : one); }
            return String.join(", ", all);
        }
        void sleeps(boolean may) throws InterruptedException {
            for (int at = 0; at < 500 && awake == may; at++) Thread.sleep(10);
            check(awake != may, may ? "the phone may sleep now" : "the phone stays awake while an agent works");
        }
        void over() throws InterruptedException {
            thread.join(15_000);
            check(!thread.isAlive(), "the run is over");
            check(!awake, "and holds the phone awake no longer");
            same(null, said.poll(), "nothing more is said");
        }

        @Override public void prepare(LinuxHome.Progress progress) throws LinuxFailure, InterruptedException { setupCalls++; setup.run(progress); }
        @Override public Process start() throws IOException { starts++; Runtime next = new Runtime(); started.add(next); return next; }
        @Override public void stop(Process process) { killed++; ((Runtime) process).kill(); }
        @Override public void newNames() { names++; }
        @Override public void changed(PcRun.Status status) { said.add(status.toString()); }
        @Override public void awake(boolean on) { awake = on; }
        @Override public void joined() { joined = true; }
        @Override public void program(PcRun.Program now) { programs.add(now); }
        @Override public void log(String line, Throwable why) { log.append(line).append(why == null ? "" : " " + why).append('\n'); }
    }

    /** The other end of the lines. */
    private static final class Runtime extends Process {
        final CountDownLatch closed = new CountDownLatch(1), over = new CountDownLatch(1);
        volatile boolean ends = true;
        private volatile int exit;
        private final LinkedBlockingQueue<String> heard = new LinkedBlockingQueue<>();
        private final PipedOutputStream out = new PipedOutputStream();
        private final PipedInputStream output;
        private final OutputStream input = new OutputStream() {
            private final StringBuilder line = new StringBuilder();
            @Override public synchronized void write(int one) { if (one == '\n') { heard.add(line.toString()); line.setLength(0); } else line.append((char) one); }
            @Override public void close() { closed.countDown(); }
        };
        Runtime() throws IOException { output = new PipedInputStream(out, 8192); }

        void says(String line) throws IOException { out.write((line + "\n").getBytes(StandardCharsets.UTF_8)); out.flush(); }
        String hears() throws InterruptedException { String line = heard.poll(5, TimeUnit.SECONDS); return line == null ? "nothing" : line; }
        boolean inputEnds() throws InterruptedException { return closed.await(5, TimeUnit.SECONDS); }
        void ends(int code) throws IOException { exit = code; over.countDown(); out.close(); }
        void kill() { try { ends(137); } catch (IOException e) { throw new java.io.UncheckedIOException(e); } }

        @Override public OutputStream getOutputStream() { return input; }
        @Override public InputStream getInputStream() { return output; }
        @Override public InputStream getErrorStream() { return InputStream.nullInputStream(); }
        @Override public int waitFor() throws InterruptedException { over.await(); return exit; }
        @Override public boolean waitFor(long time, TimeUnit unit) throws InterruptedException { return over.await(ends ? time : 100, ends ? unit : TimeUnit.MILLISECONDS); }
        @Override public int exitValue() { if (over.getCount() > 0) throw new IllegalThreadStateException(); return exit; }
        @Override public void destroy() { kill(); }
    }

    private static void check(boolean right, String what) { checks++; if (!right) throw new AssertionError(what); }
    private static void same(Object expected, Object actual, String what) { checks++; if (!java.util.Objects.equals(expected, actual)) throw new AssertionError(what + ": expected " + expected + ", got " + actual); }
}
