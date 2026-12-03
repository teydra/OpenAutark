// Owns: the phone tells the page's side at once when the channel it rides on is gone (task_avfwcb0x, S9 finding 3.12.2026: the
// network dropped, the phone reached no meeting server, ensureLink() threw and the loop never ran settle(), so PageLink.unlinked()
// – which ends the bubble's call listening and tells the page its link is down – never came; the PC ended the call 68 s later).
// Real PeerChannels (the handshake of link-v1.json) in a PhoneConnection: (1) a channel that ends is reported through its own
// listener at once, no loop needed; (2) the loop reports it too when it fails before settle() – the meeting server is
// unreachable (a refusing stand-in) and the channel's end was not announced; (3) another open channel carries the page: nothing
// is reported down, the page moves; (4) a stopped connection (company switch, forget) never speaks; (5) once per drop.
// Never: a network test against the real meeting server, or a claim about how Android's sockets end (a phone does that).
package com.teydralab.autark.android.relay;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.bouncycastle.math.ec.rfc7748.X25519;

public final class LinkDownTest {
    private static int assertions;

    /** A pipe that answers the hello with the vector's welcome; `drop()` is the network ending it under the channel. */
    private static final class TestPipe implements Pipe {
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

    private static final class TestPage implements PageLink.Page {
        final List<String> states = new ArrayList<>();
        @Override public void frame(Map<String, Object> frame) {}
        @Override public void state(boolean up, String pc) { states.add(up + ":" + pc); }
        String last() { return states.isEmpty() ? "none" : states.get(states.size() - 1); }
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
        PeerChannel channelA(boolean announce) throws Exception {
            TestPipe pipe = new TestPipe(Json.str(h, "welcome"));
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
        endedChannelIsReportedAtOnce(handshake);
        loopReportsWhenItFailsBeforeSettle(handshake);
        anotherChannelCarriesThePage(handshake);
        stoppedConnectionStaysSilent(handshake);
        System.out.println(assertions + " link-down assertions passed.");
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

    /** (3): PC A's channel ends while PC B's is open – the page is not told its link is down; it moves. */
    private static void anotherChannelCarriesThePage(Map<String, Object> h) throws Exception {
        Rig rig = new Rig(h, "ws://127.0.0.1:1/relay");
        rig.channelA(true);
        rig.channelB();
        rig.connection.settleNow();
        check(rig.page.last().equals("true:PC A"), "the page rides PC A: " + rig.page.states);
        rig.pipes.get(0).drop();
        check(rig.down.get() == 0, "PC B still carries the page: nothing reported down");
        rig.connection.settleNow();
        check(rig.down.get() == 0 && rig.page.last().equals("true:PC B"), "the page moved to PC B: " + rig.page.states);
        rig.pipes.get(1).drop();
        check(rig.down.get() == 1, "PC B's end was the last channel: reported once");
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
