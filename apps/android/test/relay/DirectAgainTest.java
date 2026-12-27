// Owns: the phone's way back from the tunnel to direct (08.12.2026: the owner's S23 fell to the tunnel at 01:22 after a
// short Wi-Fi drop and stayed there for the night) on a host JVM – DirectAgain's steps, the quick ones before them while a direct
// way is likely and where they end, and when it is (Known.likely); a page on the tunnel moving to a
// direct channel with no resume and no network change (a real pinned handshake against a loopback stand-in of the PC's
// /peer/phone, the tunnel closed after, the page told nothing: no reload for a better way to the same PC), and a call the PC sends the
// moment that channel stands, answered (2.1.121: it was lost, and a synced folder stood still for ten minutes); and the phone's
// own network first in the PC's address list (DirectPipe.nearFirst), so a live LAN address behind six that never answer
// still wins inside the 1.5 s window.
// Never: a test against a real PC, Wi-Fi or mobile data (a phone does that).
package com.teydralab.autark.android.relay;

import java.io.DataInputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.TimeUnit;
import org.bouncycastle.math.ec.rfc7748.X25519;

public final class DirectAgainTest {
    private static int assertions;

    public static void main(String[] args) throws Exception {
        steps();
        soon();
        likely();
        nearFirst();
        liveLanBehindDeadOnes();
        String root = System.getProperty("autark.android");
        Map<String, Object> link = Json.object(new String(Files.readAllBytes(Paths.get(root, "../desktop/test/link-vectors/link-v1.json")), StandardCharsets.UTF_8));
        @SuppressWarnings("unchecked") Map<String, Object> handshake = (Map<String, Object>) link.get("handshake");
        tunnelMovesToDirectWithoutResume(handshake);
        System.out.println(assertions + " direct-again assertions passed.");
    }

    /** 30 s, 1 min, 2 min, then every 5 min while direct keeps failing; a reset (resume, a direct channel) starts over. */
    private static void steps() {
        DirectAgain again = new DirectAgain();
        check(again.waitMs(0) == Long.MAX_VALUE && !again.due(0), "nothing planned before the page rides the tunnel");
        again.onTunnel(1_000);
        check(!again.due(30_999) && again.due(31_000) && again.waitMs(1_000) == 30_000, "the first try 30 s after the tunnel took the page");
        again.onTunnel(20_000);
        check(again.due(31_000), "the loop telling it again does not push the try back");
        long now = 31_000;
        long[] next = { 60_000, 120_000, 300_000, 300_000, 300_000 };
        for (long wait : next) {
            again.failed(now);
            check(!again.due(now + wait - 1) && again.due(now + wait), "a failed try waits " + wait + " ms");
            now += wait;
        }
        again.reset();
        check(again.waitMs(now) == Long.MAX_VALUE, "a reset plans nothing");
        again.onTunnel(now);
        check(again.waitMs(now) == 30_000, "after a reset the steps start over at 30 s");
    }

    /** While a direct way is likely: 5 s, 10 s, 20 s, and then the steps as ever. The three do not come back by themselves. */
    private static void soon() {
        boolean[] likely = { true };
        DirectAgain again = new DirectAgain(() -> likely[0]);
        long now = 1_000;
        again.onTunnel(now);
        for (long wait : new long[] { 5_000, 10_000, 20_000, 60_000, 120_000, 300_000, 300_000 }) {
            check(again.waitMs(now) == wait, "the next try after " + wait + " ms: " + again.waitMs(now));
            now += wait;
            check(again.begin(now), "it is due");
            again.failed(now);
        }
        for (int i = 0; i < 3; i++) { again.reset(); again.onTunnel(now); }
        check(again.waitMs(now) == 30_000, "a direct channel that breaks at once, each time, brings no more quick tries");
        again.reset();
        again.stood();
        again.onTunnel(now);
        check(again.waitMs(now) == 5_000, "one that had stood does");
        again.startOver();
        check(again.begin(now), "something new: a try at once");
        again.failed(now);
        check(again.waitMs(now) == 10_000, "and then the quick ones that are left");
        again.now();
        check(again.begin(now), "a check(): a try at once");
        again.now();
        again.failed(now);
        check(again.begin(now), "one that came during the try is not lost");
        again.failed(now);
        check(again.waitMs(now) == 5_000, "and all quick ones");
        again.fromTheTop(now + 100);
        check(again.waitMs(now) == 5_000, "a new server link right after a try leaves the next one where it is, and uses no quick one up: " + again.waitMs(now));
        now += 5_000;
        check(again.begin(now), "it is due then");
        again.failed(now);
        check(again.waitMs(now) == 10_000, "and the second quick one follows");
        again.now();
        again.fromTheTop(now);
        check(again.begin(now), "nor does it take a check() its try");
        likely[0] = false;
        for (int i = 0; i < 4; i++) again.failed(now);
        again.fromTheTop(now);
        check(again.waitMs(now) == 30_000, "after long misses the steps start over at 30 s: " + again.waitMs(now));
        again.now();
        check(again.begin(now), "away from the PC a check() has its try too");
        again.failed(now);
        check(again.waitMs(now) == 60_000, "but no quick ones after it: " + again.waitMs(now));
    }

    /** On the PC's own network, or for a while after a direct channel that had stood; never for a device without an address. */
    private static void likely() {
        java.util.function.Supplier<List<int[]>> nets = Door.nets;
        try {
            Known known = new Known(fp -> fp.equals("none") ? Collections.<String>emptyList() : Collections.singletonList("http://10.0.0.91:60983"));
            Door.nets = () -> Collections.singletonList(new int[] { DirectPipe.ipv4("http://10.0.0.103:1"), 24 });
            check(known.likely("pc") && !known.likely("none") && !known.likely(null), "in the PC's Wi-Fi");
            Door.nets = Collections::emptyList;
            check(!known.likely("pc"), "not on mobile data");
            check(!known.ended("pc", true, 59_999) && !known.ended("pc", false, 3_600_000) && !known.likely("pc"), "a direct channel that broke soon, or a tunnel, says nothing");
            check(known.ended("pc", true, 60_000) && known.likely("pc"), "a direct one that had stood does");
            check(known.ended("none", true, 60_000) && !known.likely("none"), "without an address there is nothing to dial");
        } finally { Door.nets = nets; }
    }

    /** The phone's own networks go first, the rest keeps the PC's order; names and IPv6 are never "near". */
    private static void nearFirst() {
        List<String> pc = Arrays.asList("http://100.111.101.27:60983", "http://10.0.0.91:60983", "http://172.22.192.1:60983", "http://172.18.0.1:60983", "http://[2001:db8::7]:60983", "https://desk.tail.ts.net");
        int home = DirectPipe.ipv4("http://10.0.0.103:1");
        List<String> ordered = DirectPipe.nearFirst(pc, Collections.singletonList(new int[] { home, 24 }));
        check(ordered.get(0).equals("http://10.0.0.91:60983") && ordered.subList(1, ordered.size()).equals(Arrays.asList("http://100.111.101.27:60983", "http://172.22.192.1:60983", "http://172.18.0.1:60983", "http://[2001:db8::7]:60983", "https://desk.tail.ts.net")), "the home LAN's address first, the rest in the PC's order: " + ordered);
        check(DirectPipe.nearFirst(pc, Collections.<int[]>emptyList()).equals(pc), "no own networks known: the PC's order");
        check(DirectPipe.nearFirst(pc, Collections.singletonList(new int[] { home, 0 })).equals(pc), "a /0 network matches nothing");
        // a PC on this phone itself: its loopback address stays before one on this phone's own network, and no interface is read for it
        List<int[]> real = DirectPipe.ownNets();
        int own = real.isEmpty() ? home : real.get(0)[0];
        List<String> here = Arrays.asList("http://127.0.0.1:40123", "http://" + (own >>> 24) + "." + (own >> 16 & 255) + "." + (own >> 8 & 255) + "." + (own & 255) + ":47812");
        check(DirectPipe.nearFirst(here, DirectPipe.ownNets(here)).equals(here), "this phone's own PC is dialed at its loopback address first: " + here);
        check(DirectPipe.ownNets(here).isEmpty() && DirectPipe.ownNets(here.subList(1, 2)).isEmpty() && DirectPipe.ownNets(Collections.<String>emptyList()).isEmpty(), "networks that change no order are not read");
        check(DirectPipe.ownNets(pc).size() == real.size(), "several addresses of another PC are ordered by this phone's networks");
        check(DirectPipe.ipv4("http://300.1.1.1:1") == null && DirectPipe.ipv4("http://desk:1") == null && DirectPipe.ipv4("http://[::1]:1") == null, "only IPv4 literals are compared");
    }

    /**
     * Six addresses that take the connection and never answer (a tailnet the phone is not on, Hyper-V switches), the PC's live
     * LAN address last: in the PC's order it is never dialed inside DIRECT_MS; with the phone's own network first it wins.
     */
    private static void liveLanBehindDeadOnes() throws Exception {
        List<ServerSocket> dead = new ArrayList<>();
        List<Socket> held = Collections.synchronizedList(new ArrayList<>());
        try (FakeWs live = new FakeWs(FakeWs.Mode.UPGRADE_ONLY)) {
            List<String> addresses = new ArrayList<>();
            for (int i = 2; i <= 7; i++) {
                ServerSocket silent = new ServerSocket();
                silent.bind(new InetSocketAddress(InetAddress.getByName("127.0.0." + i), 0));
                dead.add(silent);
                Thread holder = new Thread(() -> { try { for (;;) held.add(silent.accept()); } catch (IOException closing) { /* test ends */ } }, "silent-pc");
                holder.setDaemon(true);
                holder.start();
                addresses.add("http://127.0.0." + i + ":" + silent.getLocalPort());
            }
            addresses.add("http://127.0.0.1:" + live.server.getLocalPort());
            java.security.MessageDigest.getInstance("SHA-1").digest(new byte[1]); // warm: the stand-in's upgrade answer stays quick on a busy machine
            Route.forget();
            long start = System.currentTimeMillis();
            Pipe before = Route.first(DirectPipe.openers(addresses), Route.DIRECT_MS);
            check(before == null, "in the PC's order the live address starts too late for the window (" + (System.currentTimeMillis() - start) + " ms)");
            int acceptedBefore = live.accepted.get();
            Route.forget();
            List<int[]> nets = Collections.singletonList(new int[] { DirectPipe.ipv4("http://127.0.0.1:1"), 32 });
            start = System.currentTimeMillis();
            Pipe after = Route.first(DirectPipe.openers(addresses, null, DirectPipe.CONNECT_MS, nets), Route.DIRECT_MS);
            long took = System.currentTimeMillis() - start;
            check(after != null && live.accepted.get() == acceptedBefore + 1 && took < 1_000, "the phone's own network first: the live address wins at once (" + took + " ms)");
            if (after != null) after.close();
        } finally {
            for (ServerSocket silent : dead) silent.close();
            for (Socket socket : held) socket.close();
            Route.forget();
        }
    }

    /**
     * The page rides PC A through the tunnel; PC A's LAN address answers. With the app behind and no network change – no
     * check() – the loop tries direct on its own, the pinned handshake passes, the page moves to the direct channel and the
     * tunnel closes.
     */
    private static void tunnelMovesToDirectWithoutResume(Map<String, Object> h) throws Exception {
        long[] steps = DirectAgain.steps;
        long grace = Leaving.graceMs;
        DirectAgain.steps = new long[] { 300, 300, 300, 300 }; // the real ones are 30 s … 5 min
        Leaving.graceMs = 200; // the real one is 15 s (LeavingTest)
        byte[] pcSeed = hex(Json.str(h, "pcSeed")), pcPub = hex(Json.str(h, "pcPublic"));
        String fp = Crypto.fingerprint(pcPub);
        try (FakeWs relay = new FakeWs(FakeWs.Mode.RELAY_ANSWERS); FakeWs pcLan = new FakeWs(FakeWs.Mode.UPGRADE_ONLY)) {
            BlockingQueue<String> seen = new ArrayBlockingQueue<>(4);
            Thread pc = new Thread(() -> { try { seen.offer(pcSide(pcLan, pcSeed, pcPub)); } catch (Exception error) { seen.offer("pc failed: " + error); } }, "fake-pc-lan");
            pc.setDaemon(true);
            pc.start();
            List<PhoneConnection.Pc> pcs = Collections.singletonList(new PhoneConnection.Pc(fp, Crypto.b64url(pcPub), "PC A", "dev_a", Collections.singletonList("http://127.0.0.1:" + pcLan.server.getLocalPort())));
            PhoneConnection connection = new PhoneConnection(new PhoneConnection.Paired(relay.url(), Crypto.b64url(Crypto.newSeed()), "dev_phone", pcs), (text, connected) -> {});
            TunnelPipe tunnelPipe = new TunnelPipe(Json.str(h, "welcome"));
            byte[] eph = hex(Json.str(h, "ephPrivate"));
            PeerChannel tunnel = PeerChannel.connect(tunnelPipe, hex(Json.str(h, "phoneSeed")), Json.str(h, "phoneDeviceId"), pcPub, new PeerChannel.Listener() {
                @Override public void message(Map<String, Object> message) {}
                @Override public void closed() {}
            }, new byte[][] { eph, x25519Public(eph) }, hex(Json.str(h, "nonce")));
            connection.adopt(fp, tunnel);
            List<String> states = Collections.synchronizedList(new ArrayList<>());
            connection.pageLink().attach(new PageLink.Page() {
                @Override public void frame(Map<String, Object> frame) {}
                @Override public void state(boolean up, String name) { states.add(up + ":" + name); }
            });
            BlockingQueue<Object> served = new ArrayBlockingQueue<>(4);
            connection.pageLink().serve("phoneUse.request", (params, reply) -> { served.offer(String.valueOf(params.get("op"))); reply.result(Json.map("ok", true)); });
            connection.settleNow();
            check(connection.used() == tunnel && !tunnel.direct(), "the page rides the tunnel");
            connection.front(false);
            connection.start(0, "gate", new UiFiles(path -> null));
            try {
                // the page takes the new channel a moment before the tunnel is closed: wait for both
                for (int i = 0; i < 200 && (connection.used() == null || !connection.used().direct() || !tunnelPipe.closed); i++) Thread.sleep(50);
                PeerChannel used = connection.used();
                check(used != null && used.direct() && !used.isClosed(), "without a resume the page moved to a direct channel (" + used + ")");
                for (int i = 0; i < 100 && !tunnelPipe.closed; i++) Thread.sleep(50); // the tunnel closes just after the page moves: a loaded runner is slower than the loop above
                check(tunnelPipe.closed, "the tunnel closed once the direct channel passed its handshake");
                Thread.sleep(300); // anything the loop still tells the page after the move would be here by now
                check(states.equals(Arrays.asList("false:null", "true:PC A")), "a better way to the same PC says nothing to the page – no reload: " + states);
                check("ok".equals(seen.poll(5, TimeUnit.SECONDS)), "the PC's LAN listener ran the pinned handshake");
                check("files".equals(served.poll(2, TimeUnit.SECONDS)), "a call the PC sends the moment the channel stands is served, not lost");
            } finally {
                connection.stop();
                DirectAgain.steps = steps;
                Leaving.graceMs = grace;
            }
        }
    }

    /** pcSideNow, while the phone's thread that dialed is held where Route notes the address: the PC's first call arrives before that thread has the channel. */
    private static String pcSide(FakeWs server, byte[] pcSeed, byte[] pcPub) throws Exception {
        java.lang.reflect.Field won = Route.class.getDeclaredField("WON");
        won.setAccessible(true);
        return pcSideNow(server, pcSeed, pcPub, won.get(null));
    }

    /** The PC's /peer/phone: hello → signed welcome (protocol 3), auth checked, one call at once; then it keeps the socket open. */
    private static String pcSideNow(FakeWs server, byte[] pcSeed, byte[] pcPub, Object dialing) throws Exception {
        for (int i = 0; i < 400 && server.last == null; i++) Thread.sleep(25);
        Socket socket = server.last;
        if (socket == null) return "no socket";
        Thread.sleep(100); // FakeWs's thread wrote the upgrade answer and leaves the socket to this side
        DataInputStream in = new DataInputStream(socket.getInputStream());
        int[] op = new int[1];
        Map<String, Object> hello = Json.object(new String(FakeWs.read(in, op), StandardCharsets.UTF_8));
        if (op[0] != 0x1 || !"hello".equals(hello.get("t"))) return "no hello";
        byte[] pub = Crypto.fromB64url(Json.str(hello, "pub"));
        byte[] eph = Crypto.fromB64url(Json.str(hello, "eph"));
        byte[] nonce = Crypto.fromB64url(Json.str(hello, "n"));
        byte[][] mine = Crypto.x25519Pair();
        byte[] hash = Crypto.sha256(Crypto.concat(Crypto.utf8("wf-peer-v1"), pub, eph, nonce, pcPub, mine[1]));
        String welcome = Json.write(Json.map("t", "welcome", "v", 1, "p", PeerChannel.PROTOCOL, "id", "dev_a", "pub", Crypto.b64url(pcPub), "eph", Crypto.b64url(mine[1]), "sig", Crypto.b64url(Crypto.sign(pcSeed, Crypto.concat(Crypto.utf8("server"), hash)))));
        synchronized (dialing) {
            FakeWs.send(socket, 0x1, welcome.getBytes(StandardCharsets.UTF_8));
            Map<String, Object> auth = Json.object(new String(FakeWs.read(in, op), StandardCharsets.UTF_8));
            if (!Crypto.verify(pub, Crypto.concat(Crypto.utf8("client"), hash), Crypto.fromB64url(Json.str(auth, "sig")))) return "bad auth";
            byte[] toPhone = Arrays.copyOfRange(Crypto.hkdf(Crypto.x25519(mine[0], eph), hash, "wf-peer-v1 keys", 64), 32, 64);
            byte[] call = Json.write(Json.map("id", 1, "method", "phoneUse.request", "params", Json.map("op", "files"))).getBytes(StandardCharsets.UTF_8);
            FakeWs.send(socket, 0x2, Crypto.concat(new byte[8], Crypto.seal(toPhone, 0, call)));
            Thread.sleep(300); // it is there, and the phone's own thread still is not
        }
        Thread drain = new Thread(() -> { try { for (;;) FakeWs.read(in, new int[1]); } catch (IOException closing) { /* test ends */ } }, "fake-pc-drain");
        drain.setDaemon(true);
        drain.start();
        return "ok";
    }

    /** The tunnel as the channel sees it: answers the hello with the vector's welcome, never direct. */
    private static final class TunnelPipe implements Pipe {
        final String welcome;
        Pipe.Listener listener;
        volatile boolean closed;
        int texts;
        TunnelPipe(String welcome) { this.welcome = welcome; }
        @Override public void listen(Pipe.Listener listener) { this.listener = listener; }
        @Override public boolean isClosed() { return closed; }
        @Override public boolean direct() { return false; }
        @Override public void sendText(String text) { if (++texts == 1) listener.message(welcome.getBytes(StandardCharsets.UTF_8), true); }
        @Override public void sendBinary(byte[] data) {}
        @Override public void close() { closed = true; }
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
