// Owns: a meeting server with PCs behind it, on 127.0.0.1, for the leave tests (2.1.118): it registers phones (one device
// key once, a second registration ends the first, as services/remote-relay does), shows each the PCs that are online,
// opens tunnels, and lets a PC do the real handshake (wf-peer-v1), hear the phone's frames, answer its calls as a test
// says, speak first (a courier's {t:'left'}), or turn a phone away. PCs come and go while phones are connected. It can be
// busy for a while, and lose its phones' sockets without a word.
// Never: the server's own checks (budgets, protocol versions), or anything beyond loopback.
package com.teydralab.autark.android.relay;

import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;

final class FakeMeeting implements AutoCloseable {
    /** A PC of the company: its key, and what it does with a phone. */
    static final class Pc {
        final byte[] seed;
        final byte[] key;
        final String pub, fp;
        final byte[][] box = Crypto.x25519Pair();
        /** A device of the company the phone does not pin shows its certificate to the server. */
        volatile Map<String, Object> cert;
        /** Its answer to a call {id, method, params}: {result: …} or {error: …}; null: none comes. */
        volatile Function<Map<String, Object>, Map<String, Object>> answers = call -> Json.map("result", Json.map("ok", true));
        /** Said on each channel once it stands. */
        volatile Map<String, Object> says;
        /** Its answer to the phone's {t:'companies', offers}; null: it knows no such question. */
        volatile Map<String, Object> companies;
        /** It ends the handshake, as for a phone it removed. */
        volatile boolean turnsAway;
        /** It takes the tunnel and never answers the handshake. */
        volatile boolean silent;
        /** The phones' calls (`id` and `method`) and their other frames. */
        final LinkedBlockingQueue<Map<String, Object>> calls = new LinkedBlockingQueue<>(), frames = new LinkedBlockingQueue<>();
        /** Says a frame on the channel that stood last, on its own (a late answer). */
        volatile java.util.function.Consumer<Map<String, Object>> say = frame -> {};
        /** Channels that stood, and handshakes it ended. */
        final AtomicInteger channels = new AtomicInteger(), turned = new AtomicInteger();

        Pc(byte[] seed) { this.seed = seed; key = Crypto.ed25519Public(seed); pub = Crypto.b64url(key); fp = Crypto.fingerprint(key); }

        PhoneConnection.Pc pinned() { return new PhoneConnection.Pc(fp, pub, "PC " + fp.substring(0, 4), "dev_" + fp.substring(0, 20)); }

        private Map<String, Object> entry() {
            String mine = Crypto.b64url(box[1]);
            Map<String, Object> out = Json.map("fp", fp, "box", mine, "boxSig", Crypto.b64url(Crypto.sign(seed, Crypto.utf8("wf-relay-v1|box|" + mine))));
            if (cert != null) { out.put("pub", pub); out.put("cert", cert); }
            return out;
        }
    }

    final ServerSocket server;
    /** Registrations so far, and how often one ended another of the same key. */
    final AtomicInteger registered = new AtomicInteger(), replaced = new AtomicInteger();
    /** The PCs the newest registration named, and what a test does when one came: before the answer, and right after it. */
    volatile List<Object> peers = Collections.emptyList();
    volatile Runnable came = () -> {}, answered = () -> {};
    /** Tunnels opened, and those a phone closed. */
    final AtomicInteger tunnels = new AtomicInteger(), closed = new AtomicInteger();
    /** Each tunnel opened from now on is the small one, and the reason the server gives: the daily total is spent, or 'off' – its tunnels are switched off. */
    volatile boolean small;
    volatile String why = "quota";
    private final List<Pc> pcs = Collections.synchronizedList(new ArrayList<>());
    private final Map<String, Phone> phones = new ConcurrentHashMap<>();
    private final AtomicInteger tids = new AtomicInteger();
    /** Until then (System.currentTimeMillis) it does nothing at all, for the phones it has and for new ones. */
    private volatile long busyUntil;
    /** Phones whose socket was lost on the way: nothing comes through any more, and neither end closes it. */
    private final java.util.Set<Phone> lost = ConcurrentHashMap.newKeySet();

    FakeMeeting() throws IOException {
        server = new ServerSocket();
        server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0));
        start("fake-meeting", () -> { try { for (;;) { Socket next = server.accept(); start("fake-meeting-phone", new Phone(next)); } } catch (IOException over) { /* closed */ } });
    }

    String url() { return "ws://127.0.0.1:" + server.getLocalPort() + "/relay"; }

    void busy(long ms) { busyUntil = System.currentTimeMillis() + ms; }

    private void rest() throws InterruptedException { long left = busyUntil - System.currentTimeMillis(); if (left > 0) Thread.sleep(left); }

    /** Every phone's socket so far is lost; new ones are served. */
    void lose() { lost.addAll(phones.values()); }

    void online(Pc pc) {
        pcs.add(pc);
        Map<String, Object> frame = pc.entry();
        frame.put("t", "presence");
        frame.put("online", true);
        for (Phone phone : phones.values()) phone.say(frame);
    }

    void offline(Pc pc) {
        pcs.remove(pc);
        for (Phone phone : phones.values()) { phone.end(pc); phone.say(Json.map("t", "presence", "fp", pc.fp, "online", false)); }
    }

    /** Its tunnels end, and it stays online. */
    void cut(Pc pc) { for (Phone phone : phones.values()) phone.end(pc); }

    @Override public void close() throws IOException {
        server.close();
        for (Phone phone : phones.values()) phone.socket.close();
        for (Phone phone : lost) phone.socket.close();
    }

    private static void start(String name, Runnable task) {
        Thread thread = new Thread(task, name);
        thread.setDaemon(true);
        thread.start();
    }

    /** One connected phone and its tunnels. */
    private final class Phone implements Runnable {
        final Socket socket;
        final Map<Integer, Tunnel> tunnels = new ConcurrentHashMap<>();
        final Map<Integer, Pc> owners = new ConcurrentHashMap<>();
        String key;

        Phone(Socket socket) { this.socket = socket; }

        void say(Map<String, Object> frame) { send(0x1, Crypto.utf8(Json.write(frame))); }

        private void send(int opcode, byte[] body) { if (!lost.contains(this)) try { FakeWs.send(socket, opcode, body); } catch (IOException gone) { /* the phone left */ } }

        void end(Pc pc) { for (Map.Entry<Integer, Pc> one : owners.entrySet()) if (one.getValue() == pc) end(one.getKey()); }

        private void end(int tid) {
            Tunnel tunnel = tunnels.remove(tid);
            if (owners.remove(tid) != null) say(Json.map("t", "closed", "tid", tid, "code", "closed"));
            if (tunnel != null) tunnel.ended(Ended.HERE);
        }

        @Override public void run() {
            try {
                String head = WebSocketClient.readHead(socket.getInputStream()), ws = "";
                for (String line : head.split("\r\n")) if (line.toLowerCase(Locale.ROOT).startsWith("sec-websocket-key:")) ws = line.substring(18).trim();
                rest();
                String accept = Crypto.b64urlStd(java.security.MessageDigest.getInstance("SHA-1").digest((ws + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII)));
                OutputStream out = socket.getOutputStream();
                out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                out.flush();
                say(Json.map("t", "challenge", "n", "n1", "max", 2));
                DataInputStream in = new DataInputStream(socket.getInputStream());
                for (;;) {
                    int[] op = new int[1];
                    byte[] body = FakeWs.read(in, op);
                    rest();
                    if (lost.contains(this)) return;
                    if (op[0] == 0x1) text(Json.object(new String(body, StandardCharsets.UTF_8)));
                    else if (op[0] == 0x2) { Tunnel tunnel = tunnels.get(java.nio.ByteBuffer.wrap(body).getInt()); if (tunnel != null) tunnel.receive(body); }
                    else if (op[0] == 0x9) send(0xA, body);
                    else if (op[0] == 0x8) break;
                }
            } catch (Exception over) { /* the phone or the test ended it */ }
            if (key != null) phones.remove(key, this);
            for (Integer tid : new ArrayList<>(owners.keySet())) end(tid);
            try { socket.close(); } catch (IOException ignored) { /* closed */ }
        }

        private void text(Map<String, Object> frame) throws IOException {
            if ("hello".equals(frame.get("t"))) {
                key = Json.str(frame, "pub");
                if (frame.get("peers") instanceof List) peers = new ArrayList<>((List<?>) frame.get("peers"));
                registered.incrementAndGet();
                came.run();
                Phone before = phones.put(key, this);
                if (before != null) { replaced.incrementAndGet(); if (!lost.contains(before)) before.socket.close(); }
                List<Object> online = new ArrayList<>();
                for (Pc pc : new ArrayList<>(pcs)) online.add(pc.entry());
                say(Json.map("t", "ready", "online", online));
                answered.run();
            } else if ("open".equals(frame.get("t"))) open(frame);
            else if ("close".equals(frame.get("t"))) { closed.incrementAndGet(); int tid = (int) Json.num(frame, "tid", -1); owners.remove(tid); Tunnel tunnel = tunnels.remove(tid); if (tunnel != null) tunnel.ended(Ended.HERE); }
        }

        private void open(Map<String, Object> frame) {
            Pc pc = null;
            for (Pc one : new ArrayList<>(pcs)) if (one.fp.equals(frame.get("to"))) pc = one;
            if (pc == null) { say(Json.map("t", "error", "ref", frame.get("ref"), "code", "offline")); return; }
            int tid = tids.incrementAndGet();
            byte[] eph = Crypto.fromB64url(Json.str(frame, "e"));
            byte[] okm = Crypto.hkdf(Crypto.x25519(pc.box[0], eph), Crypto.concat(eph, pc.box[1]), RelayLink.TUNNEL_INFO, 64);
            Tunnel tunnel = new Tunnel(tid, "phone", new Tunnel.Link() {
                @Override public void send(byte[] data) { Phone.this.send(0x2, data); }
                @Override public void close(int id) { end(id); }
            }, Arrays.copyOfRange(okm, 32, 64), Arrays.copyOfRange(okm, 0, 32));
            tunnel.listen(new Channel(pc, tunnel));
            tunnels.put(tid, tunnel);
            owners.put(tid, pc);
            FakeMeeting.this.tunnels.incrementAndGet();
            Map<String, Object> opened = Json.map("t", "opened", "ref", frame.get("ref"), "tid", tid);
            if (small) opened.put("held", why);
            say(opened);
        }
    }

    /** The PC's end of one channel: the accepting side of the handshake, then its encrypted frames. */
    private static final class Channel implements Pipe.Listener {
        private final Pc pc;
        private final Tunnel tunnel;
        private byte[] phone, hash, receive, send;
        private long sent;

        Channel(Pc pc, Tunnel tunnel) { this.pc = pc; this.tunnel = tunnel; }

        @Override public void closed() {}

        @Override public void message(byte[] data, boolean text) {
            CompanyHeard.took(data);
            if (hash == null) hello(Json.object(new String(data, StandardCharsets.UTF_8)));
            else if (text) auth(Json.object(new String(data, StandardCharsets.UTF_8)));
            else frame(Json.object(new String(CompanyHeard.took(Crypto.open(receive, java.nio.ByteBuffer.wrap(data).getLong(), data, 8, data.length - 8)), StandardCharsets.UTF_8)));
        }

        private void hello(Map<String, Object> hello) {
            if (pc.turnsAway) { pc.turned.incrementAndGet(); tunnel.close(); return; }
            if (pc.silent) return;
            phone = Crypto.fromB64url(Json.str(hello, "pub"));
            byte[] eph = Crypto.fromB64url(Json.str(hello, "eph"));
            byte[][] mine = Crypto.x25519Pair();
            hash = Crypto.sha256(Crypto.concat(Crypto.utf8("wf-peer-v1"), phone, eph, Crypto.fromB64url(Json.str(hello, "n")), pc.key, mine[1]));
            byte[] okm = Crypto.hkdf(Crypto.x25519(mine[0], eph), hash, "wf-peer-v1 keys", 64);
            receive = Arrays.copyOfRange(okm, 0, 32);
            send = Arrays.copyOfRange(okm, 32, 64);
            tunnel.sendText(Json.write(Json.map("t", "welcome", "v", 1, "p", PeerChannel.PROTOCOL, "id", "dev_pc", "pub", pc.pub, "eph", Crypto.b64url(mine[1]),
                    "sig", Crypto.b64url(Crypto.sign(pc.seed, Crypto.concat(Crypto.utf8("server"), hash))))));
        }

        private void auth(Map<String, Object> auth) {
            if (!Crypto.verify(phone, Crypto.concat(Crypto.utf8("client"), hash), Crypto.fromB64url(Json.str(auth, "sig")))) { tunnel.close(); return; }
            pc.say = this::say;
            pc.channels.incrementAndGet();
            if (pc.says != null) say(pc.says);
        }

        private void frame(Map<String, Object> message) {
            if (!(message.get("method") instanceof String)) {
                pc.frames.offer(message);
                if ("companies".equals(message.get("t")) && pc.companies != null) say(pc.companies);
                return;
            }
            pc.calls.offer(message);
            Map<String, Object> answer = pc.answers.apply(message);
            if (answer == null) return;
            Map<String, Object> reply = Json.map("id", message.get("id"));
            reply.putAll(answer);
            say(reply);
        }

        private synchronized void say(Map<String, Object> message) {
            byte[] body = Crypto.seal(send, sent, Crypto.utf8(Json.write(message)));
            tunnel.sendBinary(Crypto.concat(java.nio.ByteBuffer.allocate(8).putLong(sent++).array(), body));
        }
    }
}
