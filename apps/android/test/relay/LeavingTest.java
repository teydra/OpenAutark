// Owns: draining replaced direct channels on real loopback sockets. ProbeTest covers when
// PhoneConnection replaces a late socket; here the test controls exactly when a replacement
// takes over, including calls still in flight, a second move, the grace and the hard limit.
package com.teydralab.autark.android.relay;

import java.io.IOException;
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

public final class LeavingTest {
    /** What must come within this, on a loaded machine too; and a grace and a limit no case waits for. */
    private static final long MUST_MS = 15_000, LONG_MS = 60_000;
    private static final String SERVED = "test.served", MADE = "test.made";
    private static int assertions;

    public static void main(String[] args) throws Exception {
        long grace = Leaving.graceMs, limit = Leaving.limitMs;
        try {
            theRuntimesNumbers();
            servedCall();
            madeCall();
            afterTheLastAnswer();
            atTheLimit();
            nothingRuns();
            withinTheGrace();
            movesAgain();
            deviceEndsChannel();
            deviceLetGo();
            connectionStops();
        } finally { Leaving.graceMs = grace; Leaving.limitMs = limit; }
        System.out.println(assertions + " leaving assertions passed.");
    }

    /** The grace is how long a device keeps its own end of a replaced channel; the limit adds how long one waits at most for a phone's answer (a recording), so a call that comes at the end of the grace has its whole time. */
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

    /** The device's call came on the old channel and is answered long after the new channel stands: on the old channel, where the device waits for it. */
    private static void servedCall() throws Exception {
        times(200, LONG_MS);
        try (Try t = new Try()) {
            PageLink.Reply reply = t.serves(7);
            t.move();
            Thread.sleep(800); // the grace is over: the call alone holds the old channel
            reply.result(Json.map("done", true));
            check(until(() -> t.answers().size() == 1), "a call that ran during the move is answered");
            check(Json.map("id", 7, "result", Json.map("done", true)).equals(t.answers().get(0)), "with what the app said: " + t.answers());
            check(answers(t.next.frames).isEmpty(), "on the way it came, nowhere else: " + t.next.frames);
            check(until(() -> t.old.isClosed()), "then the old channel closes");
            check(t.direct() && t.quiet(), "the page moved and heard nothing: " + t.states);
        }
    }

    /** The app's own call went on the old channel; the device answers on its newest channel. */
    private static void madeCall() throws Exception {
        times(200, LONG_MS);
        try (Try t = new Try()) {
            List<String> heard = t.makes();
            Object id = t.first.frames.stream().filter(call -> MADE.equals(call.get("method"))).findFirst().get().get("id");
            t.move();
            Thread.sleep(800);
            check(heard.isEmpty(), "the call the app made goes on during the move: " + heard);
            check(!t.old.isClosed(), "its old channel is still there");
            t.next.say.accept(Json.map("id", id, "result", "done"));
            check(until(() -> heard.equals(Collections.singletonList("result done"))), "and hears its answer: " + heard);
            check(until(() -> t.old.isClosed()), "then the old channel closes");
            Thread.sleep(200);
            check(heard.size() == 1 && t.direct() && t.quiet(), "one answer, and the page heard nothing: " + heard + " " + t.states);
        }
    }

    /** Two calls the app serves and one it made: the old channel stays until the third is answered. */
    private static void afterTheLastAnswer() throws Exception {
        times(200, LONG_MS);
        try (Try t = new Try()) {
            PageLink.Reply first = t.serves(1), second = t.serves(2);
            List<String> heard = t.makes();
            Object id = t.first.frames.stream().filter(call -> MADE.equals(call.get("method"))).findFirst().get().get("id");
            t.move();
            first.result("one");
            t.next.say.accept(Json.map("id", id, "error", Json.map("code", "bad", "message", "No.")));
            check(until(() -> t.answers().size() == 1 && heard.size() == 1), "two of three are answered, a refusal counts: " + heard);
            Thread.sleep(800);
            check(!t.old.isClosed() && second.connected(), "the third holds the old channel");
            second.error("unavailable", "Not now.");
            check(until(() -> t.old.isClosed()), "after its answer the old channel closes");
            check(until(() -> t.answers().size() == 2), "which went out first: " + t.answers());
        }
    }

    /** Calls no one answers: the old channel ends at the limit; what the app serves sees it, what it asked hears an error, and an answer after it goes nowhere. */
    private static void atTheLimit() throws Exception {
        times(200, 3_500);
        try (Try t = new Try()) {
            PageLink.Reply reply = t.serves(3);
            List<String> heard = t.makes();
            long before = System.nanoTime();
            t.move();
            Thread.sleep(1_000);
            check(!t.old.isClosed() && reply.connected() && heard.isEmpty(), "before the limit both go on: " + heard);
            check(until(() -> t.old.isClosed()), "at the limit the old channel closes");
            long took = (System.nanoTime() - before) / 1_000_000;
            check(took >= 3_400 && took < 12_000, "at the limit, not before and not much later (" + took + " ms)");
            check(until(() -> !reply.connected() && heard.equals(Collections.singletonList("error unavailable"))), "both calls learn it: " + heard);
            reply.result("late");
            Thread.sleep(200);
            check(t.answers().isEmpty() && t.direct() && t.quiet(), "a late answer goes nowhere, the page heard nothing: " + t.answers() + " " + t.states);
        }
    }

    /** Nothing runs: the old channel closes right after the grace, a call answered before the move included. */
    private static void nothingRuns() throws Exception {
        times(900, LONG_MS);
        try (Try t = new Try()) {
            t.serves(4).result("before");
            check(until(() -> t.answers().size() == 1), "answered before the move");
            long before = System.nanoTime();
            t.move();
            check(until(() -> t.old.isClosed()), "the old channel closes");
            long took = (System.nanoTime() - before) / 1_000_000;
            check(took >= 900 && took < 5_000, "after the grace, long before the limit (" + took + " ms)");
            check(t.direct() && t.quiet(), "the page heard nothing: " + t.states);
        }
    }

    /** Until the device has checked the phone's proof on the new way it goes on sending on the old channel: such a call is served there. */
    private static void withinTheGrace() throws Exception {
        times(3_000, LONG_MS);
        try (Try t = new Try()) {
            t.move();
            PageLink.Reply reply = t.serves(5);
            reply.result("still");
            check(until(() -> t.answers().equals(Collections.singletonList(Json.map("id", 5, "result", "still")))) && t.direct(), "a call that came just after the move is answered: " + t.answers());
            check(!t.old.isClosed(), "and does not end the grace");
            check(until(() -> t.old.isClosed()), "which ends by itself");
        }
    }

    /** Each superseded channel drains independently; new calls go only to the current one. */
    private static void movesAgain() throws Exception {
        times(200, LONG_MS);
        try (Try t = new Try(); FakePeer third = new FakePeer(t.seed)) {
            PageLink.Reply one = t.serves(1);
            t.move();
            PeerChannel middle = t.current;
            PageLink.Reply two = t.serves(t.next, 2);
            t.replace(third);
            t.page.tell(Json.map("method", "new.call"));
            check(until(() -> third.frames.stream().anyMatch(frame -> "new.call".equals(frame.get("method")))), "new call on the newest channel");
            Thread.sleep(500);
            check(one.connected() && two.connected(), "both calls hold their own channel");
            one.result("one");
            check(until(t.old::isClosed) && two.connected(), "only the first closes");
            two.result("two");
            check(until(middle::isClosed), "the second closes too");
            check(until(() -> t.answers().size() == 1 && answers(t.next.frames).size() == 1), "each saw its answer");
            check(t.quiet() && t.direct(), "the page did not reconnect");
        }
    }

    private static void deviceEndsChannel() throws Exception {
        times(LONG_MS, LONG_MS);
        try (Try t = new Try()) {
            PageLink.Reply reply = t.serves(6);
            List<String> heard = t.makes();
            t.move();
            t.first.close();
            check(until(() -> !reply.connected() && heard.equals(Collections.singletonList("error unavailable"))), "the calls end: " + heard);
            check(t.direct() && t.quiet(), "the replacement stays up: " + t.states);
        }
    }

    private static void deviceLetGo() throws Exception {
        times(LONG_MS, LONG_MS);
        for (boolean drop : new boolean[] { false, true }) {
            try (Try t = new Try()) {
                t.move();
                if (drop) t.held.drop("another");
                else t.held.prune(Arrays.asList("another", t.fp));
                check(!t.old.isClosed(), "a device that stays keeps its channel");
                if (drop) t.held.drop(t.fp);
                else t.held.prune(Collections.singletonList("another"));
                check(t.old.isClosed() && t.direct(), "only the held channel ends");
            }
        }
    }

    private static void connectionStops() throws Exception {
        times(200, LONG_MS);
        try (Try t = new Try()) {
            PageLink.Reply reply = t.serves(8);
            t.move();
            Thread.sleep(500);
            check(reply.connected(), "held");
            t.held.closeAll();
            check(!reply.connected() && t.old.isClosed(), "gone even with an outstanding reply");
        }
    }

    private static void times(long grace, long limit) { Leaving.graceMs = grace; Leaving.limitMs = limit; }

    private static final class Try implements AutoCloseable {
        final byte[] seed = Crypto.newSeed(), phone = Crypto.newSeed(), key = Crypto.ed25519Public(seed);
        final String fp = Crypto.fingerprint(key);
        final FakePeer first = new FakePeer(seed), next = new FakePeer(seed);
        final List<String> states = Collections.synchronizedList(new ArrayList<>());
        final Map<Long, PageLink.Reply> serving = new ConcurrentHashMap<>();
        volatile PeerChannel current;
        final PageLink page = new PageLink(() -> current, PageLink.background());
        final Leaving held = new Leaving(page);
        final PeerChannel old;

        Try() throws Exception {
            page.attach(new PageLink.Page() {
                @Override public void frame(Map<String, Object> frame) {}
                @Override public void state(boolean up, String name) { states.add(String.valueOf(up)); }
            });
            page.serve(SERVED, (params, reply) -> serving.put(((Number) params.get("n")).longValue(), reply));
            old = current = connect(first);
            page.linked(old, fp, true);
        }

        private PeerChannel connect(FakePeer peer) throws Exception {
            DirectPipe pipe = DirectPipe.open(DirectPipe.url("http://127.0.0.1:" + peer.port(), fp));
            PeerChannel channel = PeerChannel.connect(pipe, phone, "dev_phone", key, null);
            channel.listen(new PeerChannel.Listener() {
                @Override public void message(Map<String, Object> frame) { page.fromPc(channel, frame); }
                @Override public void closed() { held.ended(channel); page.channelClosed(channel); }
            });
            check(channel.direct() && until(() -> peer.stood.get() == 1), "direct handshake completed");
            return channel;
        }

        void move() throws Exception { replace(next); }

        void replace(FakePeer peer) throws Exception {
            PeerChannel previous = current;
            current = connect(peer);
            page.linked(current, fp, false);
            held.hold(fp, previous);
        }

        PageLink.Reply serves(long id) throws Exception { return serves(first, id); }

        PageLink.Reply serves(FakePeer peer, long id) throws Exception {
            peer.say.accept(Json.map("id", id, "method", SERVED, "params", Json.map("n", id)));
            check(until(() -> serving.containsKey(id)), "the app serves the device's call " + id);
            return serving.get(id);
        }

        List<String> makes() throws Exception {
            List<String> heard = Collections.synchronizedList(new ArrayList<>());
            page.appCall(MADE, Json.map(), new PageLink.Answer() {
                @Override public void result(Object result) { heard.add("result " + result); }
                @Override public void error(String message, String code) { heard.add("error " + code); }
            });
            check(until(() -> first.frames.stream().anyMatch(call -> MADE.equals(call.get("method")))), "the device has the app's call");
            return heard;
        }

        List<Map<String, Object>> answers() { return LeavingTest.answers(first.frames); }

        boolean direct() { return current != old && current.direct() && !current.isClosed(); }

        boolean quiet() { return states.equals(Arrays.asList("false", "true")); }

        @Override public void close() throws IOException {
            held.closeAll();
            current.close();
            first.close();
            next.close();
        }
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
