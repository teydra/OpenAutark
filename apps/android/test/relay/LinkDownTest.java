// Owns: the phone tells the page's side at once when the channel it rides on is gone (task_avfwcb0x, S9 finding 3.12.2026: the
// network dropped, the phone reached no meeting server, ensureLink() threw and the loop never ran settle(), so PageLink.unlinked()
// – which ends the bubble's call listening and tells the page its link is down – never came; the PC ended the call 68 s later).
// Real PeerChannels (the handshake of link-v1.json) in a PhoneConnection: (1) a channel that ends is reported through its own
// listener at once, no loop needed; (2) the loop reports it too when it fails before settle() – the meeting server is
// unreachable (a refusing stand-in) and the channel's end was not announced; (3) another open channel carries the page: the app
// is not unlinked, but the page hears down and up – it reconnects and reads that PC's name, version and data (#351, S9 10.12.2026:
// Settings kept naming the PC that had restarted); (4) a stopped connection (company switch, forget) never speaks; (5) once per drop;
// (6) Felix' review of 6e72e779: A's end, being reported while B is taken over, never sets B offline afterwards (the report and the
// choice of the page's channel are one step – the page's state call is held mid-report, B's takeover waits behind it or the report
// ends first, never B's "up" followed by A's late "down"); (7) stop() while ensureLink() is still running stays silent when it then fails.
// And one move the page is told of (21.1.69): (8) a ring rung on PC B is answered there – pageTo(B) moves the page from A.
// (9) The meeting server unreachable round after round: the direct channel's probe and watchdog still run, a half-open one ends.
// Never: a network test against the real meeting server, or a claim about how Android's sockets end (a phone does that).
package com.teydralab.autark.android.relay;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.bouncycastle.math.ec.rfc7748.X25519;

public final class LinkDownTest {
    private static int assertions;

    /** A pipe that answers the hello with the vector's welcome; `drop()` is the network ending it under the channel. */
    private static class TestPipe implements Pipe {
        final String welcome;
        Pipe.Listener listener;
        volatile boolean closed;
        int texts;
        TestPipe(String welcome) { this.welcome = welcome; }
        @Override public void listen(Pipe.Listener listener) { this.listener = listener; }
        @Override public boolean isClosed() { return closed; }
        @Override public void sendText(String text) { if (++texts == 1) listener.message(welcome.getBytes(StandardCharsets.UTF_8), true); }
        @Override public void sendBinary(byte[] data) {}
        @Override public void close() { closed = true; }
        void drop() { closed = true; listener.closed(); }
    }

    /** A socket straight to the PC: counts the loop's probes and watchdog checks. `halfOpen`: the PC is gone without a word – the
     *  next check or probe ends it, as DirectPipe's do (65 s without a frame, or no answer to a ping for as long as Probe allows). */
    private static final class DirectTestPipe extends TestPipe {
        final AtomicInteger probes = new AtomicInteger();
        final AtomicInteger checks = new AtomicInteger();
        volatile boolean halfOpen;
        DirectTestPipe(String welcome) { super(welcome); }
        @Override public boolean direct() { return true; }
        @Override public void probe() { probes.incrementAndGet(); if (halfOpen && !closed) drop(); }
        @Override public void checkAlive() { checks.incrementAndGet(); if (halfOpen && !closed) drop(); }
    }

    private static final class TestPage implements PageLink.Page {
        final List<String> states = java.util.Collections.synchronizedList(new ArrayList<>());
        /** Runs at the start of a "down" state call, before it is recorded (a test holds the report mid-way with it). */
        volatile Runnable onDown;
        final List<String> removed = new ArrayList<>();
        @Override public void pcRemoved(String deviceId) { removed.add(deviceId); }
        @Override public void frame(Map<String, Object> frame) {}
        @Override public void state(boolean up, String pc) {
            Runnable hold = onDown;
            if (!up && hold != null) hold.run();
            states.add(up + ":" + pc);
        }
        String last() { synchronized (states) { return states.isEmpty() ? "none" : states.get(states.size() - 1); } }
    }

    /** One phone with a pairing to PC A (the vector's key, a real handshake) and PC B (a name only), its page and a count of "link down". */
    private static final class Rig {
        final Map<String, Object> h;
        final PhoneConnection connection;
        final TestPage page = new TestPage();
        final AtomicInteger down = new AtomicInteger();
        final String fpA;
        final String fpB = "b".repeat(64);
        final List<TestPipe> pipes = new ArrayList<>();

        Rig(Map<String, Object> handshake, String relay) {
            h = handshake;
            byte[] pcPublic = hex(Json.str(h, "pcPublic"));
            fpA = Crypto.fingerprint(pcPublic);
            List<PhoneConnection.Pc> pcs = Arrays.asList(
                    new PhoneConnection.Pc(fpA, Crypto.b64url(pcPublic), "PC A", "dev_a"),
                    new PhoneConnection.Pc(fpB, Crypto.b64url(Crypto.ed25519Public(Crypto.newSeed())), "PC B", "dev_b"));
            connection = new PhoneConnection(new PhoneConnection.Paired(relay, Crypto.b64url(Crypto.newSeed()), "dev_phone", pcs), (text, connected) -> {});
            connection.pageLink().attach(page);
            connection.pageLink().onUnlinked(down::incrementAndGet);
        }

        /** A real channel to PC A; `announce`: its end reaches the connection through its listener, as openChannel wires it. */
        PeerChannel channelA(boolean announce) throws Exception { return channelA(announce, new TestPipe(Json.str(h, "welcome"))); }

        PeerChannel channelA(boolean announce, TestPipe pipe) throws Exception {
            pipes.add(pipe);
            PeerChannel[] holder = new PeerChannel[1];
            long openedAt = System.currentTimeMillis();
            byte[] eph = hex(Json.str(h, "ephPrivate"));
            holder[0] = PeerChannel.connect(pipe, hex(Json.str(h, "phoneSeed")), Json.str(h, "phoneDeviceId"), hex(Json.str(h, "pcPublic")), new PeerChannel.Listener() {
                @Override public void message(Map<String, Object> message) {}
                @Override public void closed() { if (announce) connection.channelEnded(fpA, holder[0], openedAt); }
            }, new byte[][] { eph, x25519Public(eph) }, hex(Json.str(h, "nonce")));
            connection.adopt(fpA, holder[0]);
            return holder[0];
        }

        /** A channel to PC B: its handshake is not the test's business, only that it is open and ends through the listener. */
        PeerChannel channelB() throws Exception {
            TestPipe pipe = new TestPipe(Json.str(h, "welcome"));
            pipes.add(pipe);
            // the vector's welcome belongs to PC A's key: connect "as A" for the keys, then keep it under B's fingerprint
            PeerChannel[] holder = new PeerChannel[1];
            long openedAt = System.currentTimeMillis();
            byte[] eph = hex(Json.str(h, "ephPrivate"));
            holder[0] = PeerChannel.connect(pipe, hex(Json.str(h, "phoneSeed")), Json.str(h, "phoneDeviceId"), hex(Json.str(h, "pcPublic")), new PeerChannel.Listener() {
                @Override public void message(Map<String, Object> message) {}
                @Override public void closed() { connection.channelEnded(fpB, holder[0], openedAt); }
            }, new byte[][] { eph, x25519Public(eph) }, hex(Json.str(h, "nonce")));
            connection.adopt(fpB, holder[0]);
            return holder[0];
        }
    }

    public static void main(String[] args) throws Exception {
        String root = System.getProperty("autark.android");
        Map<String, Object> link = Json.object(new String(Files.readAllBytes(Paths.get(root, "../desktop/test/link-vectors/link-v1.json")), StandardCharsets.UTF_8));
        @SuppressWarnings("unchecked") Map<String, Object> handshake = (Map<String, Object>) link.get("handshake");
        removedPcIsNotJustDown(handshake);
        endedChannelIsReportedAtOnce(handshake);
        loopReportsWhenItFailsBeforeSettle(handshake);
        anotherChannelCarriesThePage(handshake);
        removedTogether(handshake);
        stoppedConnectionStaysSilent(handshake);
        lateEndOfAIsNotBsDown(handshake);
        stopDuringEnsureLinkStaysSilentWhenItFails(handshake);
        thePageMovesToThePcThatRang(handshake);
        directChannelIsWatchedWhileTheServerIsUnreachable(handshake);
        System.out.println(assertions + " link-down assertions passed.");
    }

    /**
     * (9) 16.12.2026: the meeting server stays unreachable (ensureLink() fails every round) while the page rides a direct channel.
     * The loop still probes that channel when asked and runs its watchdog every round; a half-open one (the PC gone without a word)
     * ends and the page hears it is down. Before, both sat behind ensureLink(): the dead channel was never checked and kept the page.
     */
    private static void directChannelIsWatchedWhileTheServerIsUnreachable(Map<String, Object> h) throws Exception {
        try (FakeWs server = new FakeWs(FakeWs.Mode.REFUSE)) {
            Rig rig = new Rig(h, server.url());
            rig.connection.front(true); // the FRONT pace: a round every 0.5 … 2 s
            DirectTestPipe pipe = new DirectTestPipe(Json.str(h, "welcome"));
            PeerChannel a = rig.channelA(true, pipe);
            rig.connection.settleNow();
            check(rig.page.last().equals("true:PC A") && a.direct(), "the page rides PC A directly: " + rig.page.states);
            rig.connection.start(0, "gate", new UiFiles(path -> null));
            try {
                for (int i = 0; i < 100 && (server.accepted.get() < 2 || pipe.checks.get() == 0); i++) Thread.sleep(50);
                check(server.accepted.get() >= 2, "the meeting server refuses round after round: " + server.accepted.get());
                check(pipe.checks.get() > 0, "the direct channel's watchdog runs though ensureLink() fails (rounds: " + server.accepted.get() + ")");
                rig.connection.probe();
                for (int i = 0; i < 100 && pipe.probes.get() == 0; i++) Thread.sleep(50);
                check(pipe.probes.get() > 0, "a probe asked for reaches the direct channel though the meeting server is unreachable");
                check(rig.down.get() == 0 && rig.page.last().equals("true:PC A"), "a live direct channel keeps the page meanwhile: " + rig.page.states);
                pipe.halfOpen = true;
                for (int i = 0; i < 100 && rig.down.get() == 0; i++) Thread.sleep(50);
                check(rig.down.get() == 1 && rig.page.last().equals("false:null"), "the half-open direct channel ended and the page hears it is down (reports: " + rig.down.get() + "): " + rig.page.states);
            } finally {
                rig.connection.stop();
            }
        }
    }

    /** A second PC can carry the page while the live voice still belongs to the first, even after its channel broke. */
    private static void removedPcIsNotJustDown(Map<String, Object> h) throws Exception {
        Rig rig = new Rig(h, "ws://127.0.0.1:1/relay");
        PhoneConnection.Pc a = rig.connection.pcs().get(0), b = rig.connection.pcs().get(1);
        rig.channelA(true);
        rig.channelB();
        rig.connection.settleNow();
        rig.pipes.get(0).drop();
        rig.connection.settleNow();
        rig.connection.updatePcs(Arrays.asList(b, a));
        check(rig.page.removed.isEmpty(), "a drop, a move and a new order are no removal");
        rig.connection.updatePcs(Arrays.asList(b));
        rig.connection.updatePcs(Arrays.asList(b));
        check(rig.page.removed.equals(Arrays.asList("dev_a")), "only the removed PC and only once: " + rig.page.removed);
        rig.connection.stop();
        rig.connection.updatePcs(Arrays.asList(a));
        check(rig.page.removed.size() == 1, "an old company says nothing more");
    }

    /** (1) + (5): the channel's end tells the page's side now – on the caller's thread, with no loop running – and only once. */
    private static void endedChannelIsReportedAtOnce(Map<String, Object> h) throws Exception {
        Rig rig = new Rig(h, "ws://127.0.0.1:1/relay");
        rig.channelA(true);
        rig.connection.settleNow();
        check(rig.page.last().equals("true:PC A") && rig.down.get() == 0, "the page is up on PC A: " + rig.page.states);
        rig.pipes.get(0).drop(); // the network ended it
        check(rig.down.get() == 1, "the end of the page's only channel is reported down at once: " + rig.down.get());
        check(rig.page.last().equals("false:null"), "the page hears its link is down at once: " + rig.page.states);
        rig.connection.settleNow(); // the loop's own settle afterwards says nothing more
        check(rig.down.get() == 1, "one drop, one report: " + rig.down.get());
    }

    /** (2): the end was not announced, the meeting server is unreachable: ensureLink() throws before settle() – the loop reports it anyway. */
    private static void loopReportsWhenItFailsBeforeSettle(Map<String, Object> h) throws Exception {
        try (FakeWs server = new FakeWs(FakeWs.Mode.REFUSE)) {
            Rig rig = new Rig(h, server.url());
            rig.connection.front(false);
            rig.channelA(false);
            rig.connection.settleNow();
            check(rig.page.last().equals("true:PC A"), "the page is up on PC A before the drop: " + rig.page.states);
            rig.connection.start(0, "gate", new UiFiles(path -> null));
            try {
                Thread.sleep(300);
                check(rig.down.get() == 0, "an open channel is no drop, though the meeting server refuses: " + rig.down.get());
                rig.pipes.get(0).drop();
                for (int i = 0; i < 100 && rig.down.get() == 0; i++) { rig.connection.nudge(); Thread.sleep(50); }
                check(rig.down.get() == 1, "the loop that fails in ensureLink() still reports the page's drop (reports: " + rig.down.get() + ", tries " + server.accepted.get() + ")");
                check(rig.page.last().equals("false:null"), "the page hears it: " + rig.page.states);
            } finally {
                rig.connection.stop();
            }
        }
    }

    /** (3): PC A's channel ends while PC B's is open – no unlinked(), the page moves and starts a new session on PC B. */
    private static void anotherChannelCarriesThePage(Map<String, Object> h) throws Exception {
        Rig rig = new Rig(h, "ws://127.0.0.1:1/relay");
        rig.channelA(true);
        rig.channelB();
        rig.connection.settleNow();
        check(rig.page.last().equals("true:PC A"), "the page rides PC A: " + rig.page.states);
        rig.pipes.get(0).drop();
        check(rig.down.get() == 0 && rig.page.last().equals("true:PC B"), "PC B already carries the page before the loop resumes: " + rig.page.states);
        rig.connection.settleNow();
        check(rig.down.get() == 0 && rig.page.last().equals("true:PC B"), "the page moved to PC B: " + rig.page.states);
        List<String> moved = rig.page.states.subList(rig.page.states.indexOf("true:PC A") + 1, rig.page.states.size());
        check(moved.equals(Arrays.asList("false:null", "true:PC B")), "the page hears down, then PC B up – else it keeps showing PC A: " + rig.page.states);
        rig.pipes.get(1).drop();
        check(rig.down.get() == 1, "PC B's end was the last channel: reported once");
    }

    /** Both PCs are removed together. A closes first: a pending ring cannot take the page to B before B closes too. */
    private static void removedTogether(Map<String, Object> h) throws Exception {
        Rig rig = new Rig(h, "ws://127.0.0.1:1/relay");
        rig.channelA(true);
        rig.channelB();
        rig.connection.settleNow();
        check(!rig.connection.pageTo("dev_b"), "a ring wants B, but the page is still on A");
        byte[] key = Crypto.ed25519Public(Crypto.newSeed());
        rig.connection.updatePcs(Arrays.asList(new PhoneConnection.Pc(Crypto.fingerprint(key), Crypto.b64url(key), "PC C", "dev_c")));
        check(rig.page.states.equals(Arrays.asList("false:null", "true:PC A", "false:null")) && rig.down.get() == 1,
                "no handover to a PC removed in the same update: " + rig.page.states);
    }

    /** (4): stop() (a company switch, forget) ends the channels, but the next connection owns the page's state then. */
    private static void stoppedConnectionStaysSilent(Map<String, Object> h) throws Exception {
        Rig rig = new Rig(h, "ws://127.0.0.1:1/relay");
        rig.channelA(true);
        rig.connection.settleNow();
        rig.connection.stop();
        check(rig.down.get() == 0, "a stopped connection reports nothing down: " + rig.down.get());
        check(rig.page.last().equals("true:PC A"), "and does not touch the page's state: " + rig.page.states);
    }

    /**
     * (6) Felix' review of 6e72e779: PC A's channel ends, its report "down" is under way (the page's state call is held there), and
     * B is taken over at that moment. The report and the choice of the page's channel are one step: B's takeover waits behind the
     * report and comes after it, so the page ends on B – never B's "up" followed by A's late "down".
     */
    private static void lateEndOfAIsNotBsDown(Map<String, Object> h) throws Exception {
        Rig rig = new Rig(h, "ws://127.0.0.1:1/relay");
        rig.channelA(true);
        rig.connection.settleNow();
        check(rig.page.last().equals("true:PC A"), "the page rides PC A: " + rig.page.states);
        CountDownLatch inReport = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        rig.page.onDown = () -> {
            inReport.countDown();
            try { release.await(10, TimeUnit.SECONDS); } catch (InterruptedException error) { Thread.currentThread().interrupt(); }
        };
        Thread end = new Thread(() -> rig.pipes.get(0).drop(), "end-of-A");
        end.start();
        check(inReport.await(10, TimeUnit.SECONDS), "A's end is being reported (the page's down call is held)");
        Thread takeover = new Thread(() -> {
            try { rig.channelB(); rig.connection.settleNow(); } catch (Exception error) { throw new RuntimeException(error); }
        }, "takeover-of-B");
        takeover.start();
        // B's takeover either waits behind the report (blocked on the gate) or, with nothing serialising it, runs through now
        for (int i = 0; i < 500 && takeover.isAlive() && takeover.getState() != Thread.State.BLOCKED; i++) Thread.sleep(10);
        release.countDown();
        end.join(10_000);
        takeover.join(10_000);
        check(!end.isAlive() && !takeover.isAlive(), "both steps ended");
        check(rig.page.last().equals("true:PC B"), "the page ends on PC B, A's late down never takes it offline: " + rig.page.states);
        check(rig.down.get() == 1, "A's end was reported once: " + rig.down.get());
    }

    /**
     * (7) stop() came while ensureLink() was still making the link (the meeting server holds the socket open without a word); the
     * link then fails. The loop's failure branch is silent: it does not tell the page it is down (the next connection owns the page),
     * though the stopped connection's own channel ended with it.
     */
    private static void stopDuringEnsureLinkStaysSilentWhenItFails(Map<String, Object> h) throws Exception {
        try (FakeWs server = new FakeWs(FakeWs.Mode.UPGRADE_ONLY)) {
            Rig rig = new Rig(h, server.url());
            rig.connection.front(false);
            rig.channelA(true);
            rig.connection.settleNow();
            check(rig.page.last().equals("true:PC A"), "the page rides PC A: " + rig.page.states);
            rig.connection.start(0, "gate", new UiFiles(path -> null));
            Thread worker = workerOf();
            for (int i = 0; i < 400 && (server.accepted.get() == 0 || worker.getState() != Thread.State.TIMED_WAITING); i++) Thread.sleep(25);
            check(server.accepted.get() >= 1 && worker.getState() == Thread.State.TIMED_WAITING, "ensureLink() is waiting for the meeting server: " + worker.getState());
            rig.connection.stop();
            server.last.close(); // the server goes away: ensureLink() fails now, after stop()
            worker.join(20_000);
            check(!worker.isAlive(), "the loop ended");
            check(rig.down.get() == 0, "a stopped connection's failed link reports nothing down: " + rig.down.get());
            check(rig.page.last().equals("true:PC A"), "and leaves the page's state alone: " + rig.page.states);
        }
    }

    /** (8): the page rides PC A, a ring rang on PC B: the page moves to B and hears so; a PC this phone has no pin of moves nothing. */
    private static void thePageMovesToThePcThatRang(Map<String, Object> h) throws Exception {
        Rig rig = new Rig(h, "ws://127.0.0.1:1/relay");
        rig.channelA(true);
        rig.connection.settleNow();
        check(rig.connection.pageTo("dev_a"), "the page is on that PC already");
        check(!rig.connection.knows("dev_unknown") && !rig.connection.pageTo("dev_unknown"), "no such PC on this phone: nothing to move to, it answers where it is");
        check(rig.connection.knows("dev_b") && !rig.connection.pageTo("dev_b"), "PC B has no channel yet: not there");
        rig.connection.settleNow();
        check(rig.page.last().equals("true:PC A"), "a pin never blocks the page: it stays on A while B has no channel: " + rig.page.states);
        rig.channelB();
        rig.connection.settleNow();
        check(rig.connection.pageTo("dev_b"), "B's channel opened within the pin: the page is on PC B");
        List<String> states = rig.page.states;
        check(states.subList(states.size() - 2, states.size()).equals(Arrays.asList("false:null", "true:PC B")), "the page hears a new session on PC B: " + states);
        check(rig.down.get() == 0, "a move is no drop");
        // the link flaps on the ringing PC's channel: the page rides A meanwhile and returns when B's channel is back (not stuck on A)
        rig.pipes.get(1).drop();
        rig.connection.settleNow();
        check(rig.page.last().equals("true:PC A") && !rig.connection.pageTo("dev_b"), "B's channel dropped: the page rides A meanwhile: " + rig.page.states);
        rig.channelB();
        rig.connection.settleNow();
        check(rig.connection.pageTo("dev_b") && rig.page.last().equals("true:PC B"), "B's channel is back within the pin: the page returns to PC B: " + rig.page.states);
    }

    private static Thread workerOf() {
        Thread newest = null;
        for (Thread thread : Thread.getAllStackTraces().keySet()) { // an earlier test's loop may still be ending: the newest is this one's
            if (thread.getName().equals("autark-connection") && thread.isAlive() && (newest == null || thread.getId() > newest.getId())) newest = thread;
        }
        if (newest == null) throw new AssertionError("the connection's loop did not start");
        return newest;
    }
    private static byte[] x25519Public(byte[] secret) { byte[] out = new byte[32]; X25519.generatePublicKey(secret, 0, out, 0); return out; }

    private static byte[] hex(String text) {
        byte[] out = new byte[text.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
