// Owns: a runtime's own listener for phones (/peer/phone) on 127.0.0.1, for the host tests: the upgrade, then on each socket the
// real pinned handshake (hello, signed welcome, auth); it reads until the socket ends, keeps what a phone sends, says only what a
// test tells it to, and can drop its phones or fall silent before the upgrade or before the welcome.
// Never: a runtime's checks of who may come in, or anything beyond loopback.
package com.teydralab.autark.android.relay;

import java.io.DataInputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

final class FakePeer implements AutoCloseable {
    final ServerSocket server;
    /** Sockets that came, and those of them that got the upgrade. */
    final AtomicInteger came = new AtomicInteger(), dialed = new AtomicInteger();
    /** False: a phone gets no upgrade, or after it no welcome – its socket stays open and silent. */
    volatile boolean upgrades = true, welcomes = true;
    /** How long it takes for its welcome. */
    volatile long welcomeAfterMs;
    /** Channels that stood, the phones' frames on them, and a frame to the phone whose channel stood last. */
    final AtomicInteger stood = new AtomicInteger();
    final LinkedBlockingQueue<Map<String, Object>> frames = new LinkedBlockingQueue<>();
    /** Each phone's first message, as anyone at this address reads it. */
    final LinkedBlockingQueue<Map<String, Object>> hellos = new LinkedBlockingQueue<>();
    volatile Consumer<Map<String, Object>> say = frame -> {};
    private final List<Socket> open = Collections.synchronizedList(new ArrayList<>());
    private final byte[] seed, pub;

    FakePeer(byte[] seed) throws IOException { this(seed, 0); }

    FakePeer(byte[] seed, int port) throws IOException {
        this.seed = seed;
        this.pub = Crypto.ed25519Public(seed);
        server = new ServerSocket(port, 50, InetAddress.getByName("127.0.0.1"));
        daemon("fake-peer", () -> { for (;;) { Socket socket = server.accept(); open.add(socket); daemon("fake-peer-phone", () -> channel(socket)); } });
    }

    int port() { return server.getLocalPort(); }

    /** Every phone's socket ends; the port stays open. */
    void drop() throws IOException {
        synchronized (open) { for (Socket socket : open) socket.close(); open.clear(); }
    }

    private void channel(Socket socket) throws Exception {
        String key = "";
        for (String line : WebSocketClient.readHead(socket.getInputStream()).split("\r\n")) if (line.toLowerCase(Locale.ROOT).startsWith("sec-websocket-key:")) key = line.substring(18).trim();
        came.incrementAndGet();
        if (!upgrades) return;
        byte[] accept = MessageDigest.getInstance("SHA-1").digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII));
        socket.getOutputStream().write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + Crypto.b64urlStd(accept) + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        dialed.incrementAndGet();
        DataInputStream in = new DataInputStream(socket.getInputStream());
        Map<String, Object> hello = Json.object(new String(FakeWs.read(in, new int[1]), StandardCharsets.UTF_8));
        hellos.offer(hello);
        if (!welcomes) return;
        Thread.sleep(welcomeAfterMs);
        byte[][] mine = Crypto.x25519Pair();
        byte[] hash = Crypto.sha256(Crypto.concat(Crypto.utf8("wf-peer-v1"), Crypto.fromB64url(Json.str(hello, "pub")), Crypto.fromB64url(Json.str(hello, "eph")),
                Crypto.fromB64url(Json.str(hello, "n")), pub, mine[1]));
        FakeWs.send(socket, 0x1, Json.write(Json.map("t", "welcome", "v", 1, "p", PeerChannel.PROTOCOL, "id", "dev_here", "pub", Crypto.b64url(pub), "eph", Crypto.b64url(mine[1]),
                "sig", Crypto.b64url(Crypto.sign(seed, Crypto.concat(Crypto.utf8("server"), hash))))).getBytes(StandardCharsets.UTF_8));
        byte[] okm = Crypto.hkdf(Crypto.x25519(mine[0], Crypto.fromB64url(Json.str(hello, "eph"))), hash, "wf-peer-v1 keys", 64), receive = Arrays.copyOfRange(okm, 0, 32), send = Arrays.copyOfRange(okm, 32, 64);
        int[] proof = new int[1];
        FakeWs.read(in, proof);
        if (proof[0] == 0x8) return; // it left: this is not the device it knows
        long[] sent = new long[1];
        say = frame -> {
            synchronized (sent) {
                byte[] body = Crypto.seal(send, sent[0], Crypto.utf8(Json.write(frame)));
                try { FakeWs.send(socket, 0x2, Crypto.concat(ByteBuffer.allocate(8).putLong(sent[0]++).array(), body)); } catch (IOException gone) { /* the phone left */ }
            }
        };
        stood.incrementAndGet();
        for (;;) {
            int[] op = new int[1];
            byte[] data = FakeWs.read(in, op);
            if (op[0] == 0x2) frames.offer(Json.object(new String(Crypto.open(receive, ByteBuffer.wrap(data).getLong(), data, 8, data.length - 8), StandardCharsets.UTF_8)));
        }
    }

    private interface Work { void run() throws Exception; }

    private static void daemon(String name, Work work) {
        Thread thread = new Thread(() -> { try { work.run(); } catch (Exception over) { /* its socket ended */ } }, name);
        thread.setDaemon(true);
        thread.start();
    }

    @Override public void close() throws IOException { server.close(); drop(); }
}
