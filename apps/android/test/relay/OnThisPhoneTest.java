// Owns: a company whose PC runs on this phone itself (OnThisPhone) on a host JVM – the real PhoneConnection loop against a
// loopback stand-in of the runtime's /peer/phone: it is dialed at 127.0.0.1 with the port the runtime named, with the
// meeting server away or blocked, at the new port after a restart, never without a port, and never trusted without the
// pinned key.
// Never: a real runtime (the emulator proof of phone-pc.yml), or anything beyond loopback.
package com.teydralab.autark.android.relay;

import java.io.DataInputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;

public final class OnThisPhoneTest {
    /** For what has to happen: only a fault reaches it, a PC that is short of memory does not (23.12.2026: 5 s were too few). */
    private static final long MUST_MS = 30_000;
    /** Below the 15 s a silent meeting server is waited for: longer, and a page that did wait for it would pass. */
    private static final long BLOCKED_MS = 10_000;
    private static int assertions;

    public static void main(String[] args) throws Exception {
        theHolder();
        meetingServerAway();
        meetingServerBlocked();
        anotherKeyOnThePort();
        System.out.println("OnThisPhoneTest: " + assertions + " assertions passed.");
    }

    private static void theHolder() {
        List<String> kept = Arrays.asList("http://192.168.1.20:47812");
        int[] woken = { 0 };
        Runnable wake = () -> woken[0]++;
        OnThisPhone.listen(wake);
        check(!OnThisPhone.up("aa") && OnThisPhone.addresses("aa", kept) == kept, "nothing runs here: the kept addresses stay");
        OnThisPhone.at("aa", 0);
        check(!OnThisPhone.up("aa") && OnThisPhone.addresses("aa", kept) == kept && OnThisPhone.waiting(Arrays.asList("bb", "aa")).contains("starting"), "without a port it is starting and not dialed");
        check(OnThisPhone.waiting(Arrays.asList("bb")) == null, "a company without this phone's PC hears nothing of it");
        OnThisPhone.at("aa", 40123);
        check(OnThisPhone.up("aa") && OnThisPhone.waiting(Arrays.asList("aa")) == null, "with a port it is up");
        check(OnThisPhone.addresses("aa", kept).equals(Arrays.asList("http://127.0.0.1:40123", "http://192.168.1.20:47812")), "its own port is dialed first");
        check(!OnThisPhone.up("bb") && OnThisPhone.addresses("bb", kept) == kept, "another PC of the company is not here");
        int before = woken[0];
        OnThisPhone.at("aa", 40123);
        check(woken[0] == before, "the same news wakes nobody");
        OnThisPhone.at("aa", 70000);
        check(!OnThisPhone.up("aa"), "a port that is none is not dialed");
        OnThisPhone.stopped("aa", "No space.");
        check(!OnThisPhone.up("aa") && OnThisPhone.waiting(Arrays.asList("aa")).equals("No space."), "stopped, it says why");
        OnThisPhone.gone();
        check(woken[0] == before + 3 && OnThisPhone.waiting(Arrays.asList("aa")) == null, "each change wakes the connections");
        OnThisPhone.quiet(wake);
        OnThisPhone.at("aa", 1);
        OnThisPhone.gone();
        check(woken[0] == before + 3, "a stopped connection hears nothing more");
    }

    /** No meeting server at all (flight mode): starting, up at its port, gone, up again at another port. */
    private static void meetingServerAway() throws Exception {
        byte[] seed = Crypto.newSeed(), pub = Crypto.ed25519Public(seed);
        String fp = Crypto.fingerprint(pub);
        int nobody;
        try (ServerSocket free = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) { nobody = free.getLocalPort(); }
        List<String> said = Collections.synchronizedList(new ArrayList<>());
        PhoneConnection connection = connection("ws://127.0.0.1:" + nobody + "/relay", fp, pub, said);
        OnThisPhone.at(fp, 0);
        connection.start();
        try {
            check(until(MUST_MS, () -> said.contains("false Autark is starting on this phone…")), "while it has no port the phone says that it starts: " + said);
            check(connection.used() == null, "nothing is dialed without a port");
            Runtime first = new Runtime(seed);
            OnThisPhone.at(fp, first.port());
            check(until(MUST_MS, () -> connection.used() != null), "the runtime's port is dialed without a meeting server: " + said);
            check(connection.used().direct() && fp.equals(connection.usedPc()), "the page rides a direct channel to it");
            check(until(MUST_MS, () -> said.contains("true Connected to This phone directly.")), "the page hears it: " + said);
            int then = said.size();
            Thread.sleep(2_500); // the loop goes on trying the meeting server meanwhile
            check(said.size() == then, "the tries towards the meeting server do not take the page's connection away: " + said);

            OnThisPhone.at(fp, 0); // the runtime ended and starts again
            first.close();
            check(until(MUST_MS, () -> connection.used() == null), "its channel ended with it");
            OnThisPhone.stopped(fp, "Not enough space on this phone.");
            check(until(MUST_MS, () -> said.contains("false Not enough space on this phone.")), "when it stopped for good the person reads why: " + said);
            Runtime second = new Runtime(seed);
            OnThisPhone.at(fp, second.port());
            check(until(MUST_MS, () -> connection.used() != null), "after a restart it is dialed at its new port: " + said);
            second.close();
        } finally { connection.stop(); OnThisPhone.gone(); }
    }

    /** The meeting server takes the connection and never answers: nothing waits for it. */
    private static void meetingServerBlocked() throws Exception {
        byte[] seed = Crypto.newSeed(), pub = Crypto.ed25519Public(seed);
        String fp = Crypto.fingerprint(pub);
        try (ServerSocket silent = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")); Runtime runtime = new Runtime(seed)) {
            OnThisPhone.at(fp, runtime.port());
            PhoneConnection connection = connection("ws://127.0.0.1:" + silent.getLocalPort() + "/relay", fp, pub, new ArrayList<>());
            connection.start();
            try {
                check(until(BLOCKED_MS, () -> connection.used() != null), "the page is up while the meeting server still has not answered");
            } finally { connection.stop(); OnThisPhone.gone(); }
        }
    }

    /** Another app answers on that port: the handshake refuses it like any address with a wrong key. */
    private static void anotherKeyOnThePort() throws Exception {
        byte[] pub = Crypto.ed25519Public(Crypto.newSeed()), stranger = Crypto.newSeed();
        String fp = Crypto.fingerprint(pub);
        try (FakeWs relay = new FakeWs(FakeWs.Mode.REFUSE); Runtime other = new Runtime(stranger)) {
            OnThisPhone.at(fp, other.port());
            List<String> said = Collections.synchronizedList(new ArrayList<>());
            PhoneConnection connection = connection(relay.url(), fp, pub, said);
            connection.start();
            try {
                check(until(MUST_MS, () -> other.dialed.get() > 0), "the port was dialed");
                Thread.sleep(1_500);
                check(connection.used() == null && said.stream().noneMatch(line -> line.startsWith("true")), "a wrong key on the port carries nothing: " + said);
            } finally { connection.stop(); OnThisPhone.gone(); }
        }
    }

    private static PhoneConnection connection(String relay, String fp, byte[] pub, List<String> said) {
        List<PhoneConnection.Pc> pcs = Collections.singletonList(new PhoneConnection.Pc(fp, Crypto.b64url(pub), "This phone", "dev_here", Collections.<String>emptyList()));
        return new PhoneConnection(new PhoneConnection.Paired(relay, Crypto.b64url(Crypto.newSeed()), "dev_phone", pcs), (text, connected) -> said.add(connected + " " + text));
    }

    /** The runtime's peer listener: the upgrade, then on each socket hello → signed welcome → auth; it reads until the socket ends. */
    private static final class Runtime implements AutoCloseable {
        final ServerSocket server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        final AtomicInteger dialed = new AtomicInteger();
        private final List<Socket> open = Collections.synchronizedList(new ArrayList<>());
        private final byte[] seed, pub;

        Runtime(byte[] seed) throws IOException {
            this.seed = seed;
            this.pub = Crypto.ed25519Public(seed);
            daemon("fake-runtime", () -> { for (;;) { Socket socket = server.accept(); open.add(socket); daemon("fake-runtime-phone", () -> channel(socket)); } });
        }

        int port() { return server.getLocalPort(); }

        private void channel(Socket socket) throws Exception {
            String key = "";
            for (String line : WebSocketClient.readHead(socket.getInputStream()).split("\r\n")) if (line.toLowerCase(Locale.ROOT).startsWith("sec-websocket-key:")) key = line.substring(18).trim();
            byte[] accept = MessageDigest.getInstance("SHA-1").digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII));
            socket.getOutputStream().write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + Crypto.b64urlStd(accept) + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            dialed.incrementAndGet();
            DataInputStream in = new DataInputStream(socket.getInputStream());
            Map<String, Object> hello = Json.object(new String(FakeWs.read(in, new int[1]), StandardCharsets.UTF_8));
            byte[][] mine = Crypto.x25519Pair();
            byte[] hash = Crypto.sha256(Crypto.concat(Crypto.utf8("wf-peer-v1"), Crypto.fromB64url(Json.str(hello, "pub")), Crypto.fromB64url(Json.str(hello, "eph")),
                    Crypto.fromB64url(Json.str(hello, "n")), pub, mine[1]));
            FakeWs.send(socket, 0x1, Json.write(Json.map("t", "welcome", "v", 1, "p", PeerChannel.PROTOCOL, "id", "dev_here", "pub", Crypto.b64url(pub), "eph", Crypto.b64url(mine[1]),
                    "sig", Crypto.b64url(Crypto.sign(seed, Crypto.concat(Crypto.utf8("server"), hash))))).getBytes(StandardCharsets.UTF_8));
            for (;;) FakeWs.read(in, new int[1]);
        }

        private interface Work { void run() throws Exception; }

        private static void daemon(String name, Work work) {
            Thread thread = new Thread(() -> { try { work.run(); } catch (Exception over) { /* its socket ended */ } }, name);
            thread.setDaemon(true);
            thread.start();
        }

        @Override public void close() throws IOException {
            server.close();
            synchronized (open) { for (Socket socket : open) socket.close(); }
        }
    }
    private static boolean until(long ms, BooleanSupplier done) throws InterruptedException {
        long end = System.currentTimeMillis() + ms;
        while (!done.getAsBoolean()) {
            if (System.currentTimeMillis() > end) return false;
            Thread.sleep(20);
        }
        return true;
    }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
