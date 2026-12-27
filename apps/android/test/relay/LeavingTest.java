// Owns: the calls that run while the phone moves from a device's tunnel to a direct way (24.12.2026, Leaving), on a host JVM over real
// sockets: a pretend meeting server with a device behind it (FakeMeeting) and that device's own port (FakePeer). A call the app
// serves and one it made, on both ways to a direct channel (an address, a port asked for): each is answered after the move, and the
// page hears nothing; the tunnel closes after the last answer, at the limit, or right after the grace when nothing runs; what comes
// on the tunnel within the grace still counts; the direct channel ends meanwhile, a second move, the device ends the old tunnel
// itself, the device is let go, the connection stops. The two numbers are the runtime's. The log says why a channel, and the link to
// the meeting server, ended (Ended).
// Never: a real phone or the runtime's end of the move (two emulators do that).
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;

public final class LeavingTest {
    /** What must come within this, on a loaded machine too; and a grace and a limit no case waits for. */
    private static final long MUST_MS = 15_000, LONG_MS = 60_000;
    private static final String SERVED = "test.served", MADE = "test.made";
    private static int assertions;

    public static void main(String[] args) throws Exception {
        long[] steps = DirectAgain.steps;
        long grace = Leaving.graceMs, limit = Leaving.limitMs, calm = Door.calmMs;
        Supplier<List<int[]>> nets = Door.nets;
        DirectAgain.steps = new long[] { 150, 150, 150, 150 }; // the real ones are 30 s … 5 min
        try {
            theRuntimesNumbers();
            for (boolean asks : new boolean[] { false, true }) {
                servedCall(asks);
                madeCall(asks);
            }
            for (Case one : new Case[] { LeavingTest::afterTheLastAnswer, LeavingTest::atTheLimit, LeavingTest::nothingRuns, LeavingTest::withinTheGrace, LeavingTest::directEndsAndMovesAgain,
                    LeavingTest::deviceEndsTheTunnel, LeavingTest::deviceLetGo, LeavingTest::connectionStops }) one.run();
        } finally { DirectAgain.steps = steps; Leaving.graceMs = grace; Leaving.limitMs = limit; Door.calmMs = calm; Door.nets = nets; }
        System.out.println(assertions + " leaving assertions passed.");
    }

    private interface Case { void run() throws Exception; }

    /** The grace is how long a device keeps its own end of a replaced tunnel; the limit adds how long one waits at most for a phone's answer (a recording), so a call that comes at the end of the grace has its whole time. */
    private static void theRuntimesNumbers() throws Exception {
        String record = source("../secrets/input-sequence.ts");
        check(record.contains("const RECORD_SECONDS = 90;") && record.contains("const RECORD_WAIT_MS = (2 * RECORD_SECONDS + 20) * 1000;")
            && Leaving.LIMIT_MS == Leaving.GRACE_MS + (2 * 90 + 20) * 1000, "the limit is the grace and the runtime's RECORD_WAIT_MS");
        check(source("phones/link.ts").contains("return Math.min(Math.max(CALL_MS, deadlineMs), RECORD_WAIT_MS);"), "and no call to a phone waits longer");
        check(source("mesh-direct.ts").contains("const GRACE_MS = 15_000;") && Leaving.GRACE_MS == 15_000, "the grace is the runtime's GRACE_MS");
        check(Leaving.graceMs == Leaving.GRACE_MS && Leaving.limitMs == Leaving.LIMIT_MS, "and both are in use");
        check(source("../../ui/lib/rpc-way.ts").contains("OLD_WAY_MS = 215_000;") && Leaving.LIMIT_MS == 215_000, "the page waits as long as the app keeps the old way");
    }

    private static String source(String file) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/src/runtime/devices", file)), StandardCharsets.UTF_8);
    }

    /** The device's call came on the tunnel and is answered long after the direct channel stands: on the tunnel, where the device waits for it. */
    private static void servedCall(boolean asks) throws Exception {
        times(200, LONG_MS);
        try (Try t = new Try(asks)) {
            t.tunnel();
            PageLink.Reply reply = t.serves(7);
            t.move();
            Thread.sleep(800); // the grace is over: the call alone holds the tunnel
            reply.result(Json.map("done", true));
            check(until(() -> t.answers().size() == 1), "a call that ran during the move is answered (" + t.way + ")");
            check(Json.map("id", 7, "result", Json.map("done", true)).equals(t.answers().get(0)), "with what the app said: " + t.answers());
            check(answers(t.port.frames).isEmpty(), "on the way it came, nowhere else: " + t.port.frames);
            check(until(() -> t.meeting.closed.get() == 1), "then the tunnel closes");
            check(t.direct() && t.quiet(), "the page moved and heard nothing: " + t.states);
        }
    }

    /** The app's own call went on the tunnel; the device answers on its newest channel, the direct one. */
    private static void madeCall(boolean asks) throws Exception {
        times(200, LONG_MS);
        try (Try t = new Try(asks)) {
            t.tunnel();
            List<String> heard = t.makes();
            Object id = t.pc.calls.stream().filter(call -> MADE.equals(call.get("method"))).findFirst().get().get("id");
            t.move();
            Thread.sleep(800);
            check(heard.isEmpty(), "the call the app made goes on during the move (" + t.way + "): " + heard);
            check(t.meeting.closed.get() == 0, "its tunnel is still there");
            t.port.say.accept(Json.map("id", id, "result", "done"));
            check(until(() -> heard.equals(Collections.singletonList("result done"))), "and hears its answer (" + t.way + "): " + heard);
            check(until(() -> t.meeting.closed.get() == 1), "then the tunnel closes");
            Thread.sleep(200);
            check(heard.size() == 1 && t.direct() && t.quiet(), "one answer, and the page heard nothing: " + heard + " " + t.states);
        }
    }

    /** Two calls the app serves and one it made: the tunnel stays until the third is answered. */
    private static void afterTheLastAnswer() throws Exception {
        times(200, LONG_MS);
        try (Try t = new Try(false)) {
            t.tunnel();
            PageLink.Reply first = t.serves(1), second = t.serves(2);
            List<String> heard = t.makes();
            Object id = t.pc.calls.stream().filter(call -> MADE.equals(call.get("method"))).findFirst().get().get("id");
            t.move();
            first.result("one");
            t.port.say.accept(Json.map("id", id, "error", Json.map("code", "bad", "message", "No.")));
            check(until(() -> t.answers().size() == 1 && heard.size() == 1), "two of three are answered, a refusal counts: " + heard);
            Thread.sleep(800);
            check(t.meeting.closed.get() == 0 && second.connected(), "the third holds the tunnel");
            second.error("unavailable", "Not now.");
            check(until(() -> t.meeting.closed.get() == 1), "after its answer the tunnel closes");
            check(t.answers().size() == 2, "which went out first: " + t.answers());
        }
    }

    /** Calls no one answers: the tunnel ends at the limit; what the app serves sees it, what it asked hears an error, and an answer after it goes nowhere. */
    private static void atTheLimit() throws Exception {
        times(200, 3_500);
        try (Try t = new Try(false)) {
            t.tunnel();
            PageLink.Reply reply = t.serves(3);
            List<String> heard = t.makes();
            long before = System.nanoTime();
            t.move();
            Thread.sleep(1_000);
            check(t.meeting.closed.get() == 0 && reply.connected() && heard.isEmpty(), "before the limit both go on: " + heard);
            check(until(() -> t.meeting.closed.get() == 1), "at the limit the tunnel closes");
            long took = (System.nanoTime() - before) / 1_000_000;
            check(took >= 3_400 && took < 12_000, "at the limit, not before and not much later (" + took + " ms)");
            check(until(() -> !reply.connected() && heard.equals(Collections.singletonList("error unavailable"))), "both calls learn it: " + heard);
            reply.result("late");
            Thread.sleep(200);
            check(t.answers().isEmpty() && t.direct() && t.quiet(), "a late answer goes nowhere, the page heard nothing: " + t.answers() + " " + t.states);
        }
    }

    /** Nothing runs: the tunnel closes right after the grace, a call answered before the move included. */
    private static void nothingRuns() throws Exception {
        times(900, LONG_MS);
        try (Try t = new Try(false)) {
            t.tunnel();
            t.serves(4).result("before");
            check(until(() -> t.answers().size() == 1), "answered before the move");
            t.move();
            long before = System.nanoTime();
            check(until(() -> t.meeting.closed.get() == 1), "the tunnel closes");
            long took = (System.nanoTime() - before) / 1_000_000;
            check(took < 5_000, "after the grace, long before the limit (" + took + " ms)");
            check(until(() -> t.ended("tunnel: closed here")), "the log says that the phone closed it: " + t.said);
            check(t.direct() && t.quiet(), "the page heard nothing: " + t.states);
        }
    }

    /** Until the device has checked the phone's proof on the new way it goes on sending on the tunnel: such a call is served there. */
    private static void withinTheGrace() throws Exception {
        times(3_000, LONG_MS);
        try (Try t = new Try(false)) {
            t.tunnel();
            t.move();
            PageLink.Reply reply = t.serves(5); // FakeMeeting speaks on the tunnel
            reply.result("still");
            check(until(() -> t.answers().equals(Collections.singletonList(Json.map("id", 5, "result", "still")))) && t.direct(), "a call that came just after the move is answered: " + t.answers());
            check(t.meeting.closed.get() == 0, "and does not end the grace");
            check(until(() -> t.meeting.closed.get() == 1), "which ends by itself");
        }
    }

    /** The direct channel ends while a tunnel is held: the page gets a new tunnel, the held one goes on for its call; the next move holds the second beside it. */
    private static void directEndsAndMovesAgain() throws Exception {
        times(200, LONG_MS);
        long calm = Door.calmMs;
        Door.calmMs = 0; // the short link counts as one that held, so the next question comes at once
        try (Try t = new Try(true)) {
            t.tunnel();
            PageLink.Reply first = t.serves(1);
            t.move();
            Door.nets = Collections::emptyList;
            t.port.close();
            check(until(() -> t.meeting.tunnels.get() == 2 && t.tunnelled()), "a new tunnel stands: " + t.said);
            check(until(() -> t.states.equals(Arrays.asList("false", "true", "false", "true"))), "the page's link went down and up once: " + t.states);
            check(first.connected() && t.meeting.closed.get() == 0, "the held tunnel goes on for its call");
            check(until(() -> t.ended("direct: (connection (ended|reset|aborted)|send failed)")), "the log says how the direct channel ended: " + t.said);
            check(until(() -> t.pc.channels.get() == 2), "the device has the second channel");
            PageLink.Reply second = t.serves(2);
            t.move();
            Thread.sleep(800);
            check(first.connected() && second.connected() && t.meeting.closed.get() == 0, "after the second move both tunnels are held");
            first.result("one");
            check(until(() -> t.meeting.closed.get() == 1) && second.connected(), "each ends after its own call");
            second.result("two");
            check(until(() -> t.meeting.closed.get() == 2), "the second too");
            check(t.answers().size() == 2 && t.direct() && t.meeting.tunnels.get() == 2, "both were answered: " + t.answers());
        } finally { Door.calmMs = calm; }
    }

    /** A device that ends the old channel itself when a newer one stands (none does today): its calls end as they did before, the page hears nothing. */
    private static void deviceEndsTheTunnel() throws Exception {
        times(200, LONG_MS);
        try (Try t = new Try(false)) {
            t.tunnel();
            PageLink.Reply reply = t.serves(6);
            List<String> heard = t.makes();
            t.move();
            t.meeting.cut(t.pc);
            check(until(() -> !reply.connected() && heard.equals(Collections.singletonList("error unavailable"))), "the calls on it end: " + heard);
            check(until(() -> t.ended("tunnel: meeting server: closed")), "the log says who ended it: " + t.said);
            Thread.sleep(500);
            check(t.direct() && t.quiet() && t.meeting.tunnels.get() == 1, "the page stays on the direct channel: " + t.states);
        }
    }

    /** The phone lets a device go while its tunnel is held: the tunnel does not outlive the device's place in the order. */
    private static void deviceLetGo() throws Exception {
        times(LONG_MS, LONG_MS);
        try (Try t = new Try(false)) {
            t.tunnel();
            PeerChannel old = t.connection.used();
            t.move();
            Leaving held = new Leaving(t.connection.pageLink());
            held.hold(t.pc.fp, old);
            held.prune(Arrays.asList("another", t.pc.fp));
            check(!old.isClosed(), "a device that stays keeps its tunnel");
            held.prune(Collections.singletonList("another"));
            check(old.isClosed() && until(() -> t.meeting.closed.get() == 1), "one that is let go does not");
            check(t.direct(), "its other channels are not this list's");
        }
        try (Try t = new Try(false)) {
            t.tunnel();
            PeerChannel old = t.connection.used();
            t.move();
            Leaving held = new Leaving(t.connection.pageLink());
            held.hold(t.pc.fp, old);
            held.drop("another");
            check(!old.isClosed(), "another device taken off the list: this one keeps its tunnel");
            held.drop(t.pc.fp);
            check(old.isClosed(), "taken off the list itself: it does not");
        }
    }

    /** The connection stops (another company, signed out): a held tunnel ends with it. */
    private static void connectionStops() throws Exception {
        times(200, LONG_MS);
        try (Try t = new Try(false)) {
            t.tunnel();
            PageLink.Reply reply = t.serves(8);
            t.move();
            Thread.sleep(500);
            check(reply.connected(), "held");
            t.connection.stop();
            check(until(() -> !reply.connected()), "and gone with the connection");
            check(until(() -> t.linkEnded("closed here")), "the log says in its own words why the link to the meeting server ended: " + t.said);
        }
    }

    // ------------------------------------------------------------------ the pieces

    private static void times(long grace, long limit) { Leaving.graceMs = grace; Leaving.limitMs = limit; }

    /** One phone with a page, a meeting server, and a device behind it that the phone reaches directly once a case says so: under its
     *  address, where nothing listens before, or (`asks`) under a port the device opens when asked. */
    private static final class Try implements AutoCloseable {
        final FakeMeeting meeting = new FakeMeeting();
        final FakeMeeting.Pc pc = new FakeMeeting.Pc(Crypto.newSeed());
        final List<String> said = Collections.synchronizedList(new ArrayList<>()), states = Collections.synchronizedList(new ArrayList<>());
        final Map<Long, PageLink.Reply> serving = new ConcurrentHashMap<>();
        final PhoneConnection connection;
        final boolean asks;
        final String way;
        private final int address;
        volatile FakePeer port;

        Try(boolean asks) throws Exception {
            this.asks = asks;
            way = asks ? "a port asked for" : "an address";
            Route.forget();
            Door.nets = Collections::emptyList;
            address = freePort();
            pc.answers = call -> MADE.equals(call.get("method")) ? null
                    : Door.METHOD.equals(call.get("method")) ? Json.map("result", Json.map("addresses", Collections.singletonList("http://127.0.0.1:" + port.port()), "forMs", 20_000))
                    : Json.map("result", Json.map("ok", true));
            meeting.online(pc);
            List<String> addresses = asks ? Collections.emptyList() : Collections.singletonList("http://127.0.0.1:" + address);
            connection = new PhoneConnection(new PhoneConnection.Paired(meeting.url(), Crypto.b64url(Crypto.newSeed()), "dev_phone",
                    Collections.singletonList(new PhoneConnection.Pc(pc.fp, pc.pub, "Phone A", "dev_a", addresses))), new PhoneConnection.Status() {
                @Override public void changed(String text, boolean connected) { said.add(connected + " " + text); }
                @Override public void log(String line) { said.add(line); }
            });
            connection.pageLink().attach(new PageLink.Page() {
                @Override public void frame(Map<String, Object> frame) {}
                @Override public void state(boolean up, String name) { states.add(String.valueOf(up)); }
            });
            connection.pageLink().serve(SERVED, (params, reply) -> serving.put(((Number) params.get("n")).longValue(), reply));
        }

        /** The page is up, on the tunnel, and the device can speak on it. */
        void tunnel() throws Exception {
            connection.start();
            check(until(() -> tunnelled() && pc.channels.get() == 1 && quiet()), "the page starts on the tunnel: " + said);
        }

        /** The device calls the app on the tunnel that stood last; the call runs until its reply is used. */
        PageLink.Reply serves(long id) throws Exception {
            pc.say.accept(Json.map("id", id, "method", SERVED, "params", Json.map("n", id)));
            check(until(() -> serving.containsKey(id)), "the app serves the device's call " + id);
            return serving.get(id);
        }

        /** The app calls the device on the tunnel, which does not answer; what the call hears. */
        List<String> makes() throws Exception {
            List<String> heard = Collections.synchronizedList(new ArrayList<>());
            connection.pageLink().appCall(MADE, Json.map(), new PageLink.Answer() {
                @Override public void result(Object result) { heard.add("result " + result); }
                @Override public void error(String message, String code) { heard.add("error " + code); }
            });
            check(until(() -> pc.calls.stream().anyMatch(call -> MADE.equals(call.get("method")))), "the device has the app's call");
            return heard;
        }

        /** The direct way opens, and the page moves to it. The phone's channel is direct a moment before the page has it: a tunnel cut in
         *  between is still the page's own, and it rightly hears down and up. So this waits for the app's word, then for the end of that step (settleNow: one gate). */
        void move() throws Exception {
            int before = said.size();
            port = new FakePeer(pc.seed, asks ? 0 : address);
            Door.nets = () -> Collections.singletonList(new int[] { DirectPipe.ipv4("http://127.0.0.1:1"), 24 });
            check(until(() -> direct() && port.stood.get() == 1 && saidDirectly(before)), "the page moves to the direct way (" + way + "): " + said);
            connection.settleNow();
        }

        /** What the device got back on its tunnels, in order. */
        List<Map<String, Object>> answers() { return LeavingTest.answers(pc.frames); }

        /** The log holds the end of a channel, with its way and why. */
        boolean ended(String how) {
            synchronized (said) { return said.stream().anyMatch(line -> line.matches("channel to .+ ended \\d+ ms after its handshake, " + how)); }
        }

        /** The log holds the end of the link to the meeting server, and why. */
        boolean linkEnded(String how) {
            synchronized (said) { return said.stream().anyMatch(line -> line.matches("meeting-server link ended \\d+ ms after it registered: " + how)); }
        }

        /** The app said, after its first `from` lines, that it is connected directly. */
        private boolean saidDirectly(int from) {
            synchronized (said) { return said.subList(from, said.size()).stream().anyMatch(line -> line.startsWith("true Connected to Phone A directly")); }
        }

        boolean direct() { PeerChannel used = connection.used(); return used != null && used.direct(); }

        boolean tunnelled() { PeerChannel used = connection.used(); return used != null && !used.direct() && !used.isClosed(); }

        /** The page heard one start and nothing since. */
        boolean quiet() { return states.equals(Arrays.asList("false", "true")); }

        @Override public void close() throws IOException { connection.stop(); meeting.close(); if (port != null) port.close(); }
    }

    /** The answers among `frames`, their ids as a test writes them. */
    private static List<Map<String, Object>> answers(Collection<Map<String, Object>> frames) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> frame : frames) {
            if (!(frame.get("id") instanceof Number) || frame.get("method") != null) continue;
            Map<String, Object> one = Json.map();
            one.putAll(frame);
            one.put("id", ((Number) frame.get("id")).intValue());
            out.add(one);
        }
        return out;
    }

    private static int freePort() throws IOException {
        try (ServerSocket probe = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) { return probe.getLocalPort(); }
    }

    private static boolean until(BooleanSupplier done) throws InterruptedException {
        long end = System.nanoTime() + MUST_MS * 1_000_000;
        while (!done.getAsBoolean()) {
            if (System.nanoTime() > end) return false;
            Thread.sleep(15);
        }
        return true;
    }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
