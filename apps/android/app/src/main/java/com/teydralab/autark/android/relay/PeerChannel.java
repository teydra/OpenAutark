// Owns: Autark's peer handshake (the desktop's shared/link/handshake.ts – ephemeral X25519, both device keys sign the
// transcript, HKDF into one AES-256-GCM key per direction) and the encrypted JSON channel after it (shared/link/channel.ts:
// [u64 counter][ciphertext‖tag], counters strictly increasing), over one Pipe (F29 stage 1): a meeting-server tunnel, or
// this phone's own socket straight to the PC's peer listener – the same handshake and frames either way. Byte for byte as
// the desktop's link core: apps/desktop/test/link-vectors/link-v1.json, checked by test/relay/LinkVectorsTest. identity-sync
// P5 (30.11.2026): the hello carries this phone's signed list row (`rows: [row]`) once it has one (relay/Membership).
// A company's link only dials, and its thread waits for the welcome (connect). The devices of My ID also answer each other,
// and no thread of theirs waits (dial, answer).
// Never: accepts a PC key other than the paired one, says a word to a key that `answer` was told not to trust, or takes a
// text frame after the handshake.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.TimeUnit;

public final class PeerChannel implements Pipe.Listener {
    public interface Listener {
        void message(Map<String, Object> message);
        void closed();
        /** A message that is no JSON object: a company's link knows none and drops it; My ID pays for it like for any other. */
        default void other(String text) {}
    }

    /** How a handshake ends that no thread waits for (dial, answer): one of the two, once, on the thread of the pipe's events. */
    public interface Done {
        /** Proven and open. A listener set in here (listen) misses no message. */
        void open(PeerChannel channel);
        /** The pipe is closed: no answer, a bad one, a key that is not the wanted one, or the caller's own close. */
        void failed();
    }

    /** Whether the key that dials here is a known one: asked before the welcome, the first word it would hear. */
    public interface Trust { boolean knows(byte[] key); }

    /** What the next text means while dial or answer run their handshake. */
    private interface Step { void text(String text) throws IOException; }

    private static final int MAX_FRAME = 8 * 1024 * 1024;
    /** How long the device gets for its welcome. */
    static final long HANDSHAKE_MS = 15_000;
    /** The link protocol this phone names in its hello: shared/link/frames.ts FRAMES_PROTOCOL (3, the link carries frames only) – not LINK_PROTOCOL, the PCs' own (4 since 23.1.110); phones are not held to the PC floor. */
    public static final int PROTOCOL = 3;
    /** The close codes of the desktop's shared/link/dial.ts: an unknown key or a signature that is not its own, and this device's own dial come back. */
    public static final int REFUSED_CLOSE = 4003;
    static final int SELF_CLOSE = 4000;

    private final Pipe tunnel;
    private final BlockingQueue<Object> handshake = new ArrayBlockingQueue<>(4);
    private byte[] sendKey;
    private byte[] receiveKey;
    private long sendCounter;
    private long receiveCounter = -1;
    private volatile boolean ready;
    private volatile boolean closed;
    private volatile boolean broken;
    private volatile Listener listener;
    /** The protocol the PC named in its welcome (1 when it named none). */
    private int peerProtocol = 1;
    /** Set while dial or answer run their handshake; connect waits at `handshake` instead. */
    private Step step;
    private Done done;
    private byte[] peer;

    private PeerChannel(Pipe tunnel) { this.tunnel = tunnel; }

    /** The device ended the handshake before its welcome (its silence is a plain IOException). */
    static final class Refused extends IOException {
        private static final long serialVersionUID = 1L;
        Refused() { super("The device did not answer the handshake."); }
    }

    /** Runs the handshake as the dialing side over `tunnel` (a tunnel or a direct pipe); the PC must prove the key `pcPublicKey`. */
    public static PeerChannel connect(Pipe tunnel, byte[] seed, String deviceId, byte[] pcPublicKey, Listener listener) throws IOException {
        return connect(tunnel, seed, deviceId, pcPublicKey, listener, null);
    }

    /** The same with this phone's signed list row in the hello (identity-sync P5: `rows: [row]`, so a PC that has not heard of
     *  this phone takes it; not in the transcript, a PC from before ignores it); null: no `rows` field at all. */
    public static PeerChannel connect(Pipe tunnel, byte[] seed, String deviceId, byte[] pcPublicKey, Listener listener, Map<String, Object> row) throws IOException {
        return connect(tunnel, seed, deviceId, pcPublicKey, listener, row, HANDSHAKE_MS);
    }

    /** The same with `welcomeMs` for the device's welcome. */
    static PeerChannel connect(Pipe tunnel, byte[] seed, String deviceId, byte[] pcPublicKey, Listener listener, Map<String, Object> row, long welcomeMs) throws IOException {
        return connect(tunnel, seed, deviceId, pcPublicKey, listener, Crypto.x25519Pair(), Crypto.random(16), row, welcomeMs);
    }

    /** With a given ephemeral pair ([0] private, [1] public) and nonce (the link vectors: test/relay/LinkVectorsTest, CompanyVectorsTest). */
    static PeerChannel connect(Pipe tunnel, byte[] seed, String deviceId, byte[] pcPublicKey, Listener listener, byte[][] eph, byte[] nonce) throws IOException {
        return connect(tunnel, seed, deviceId, pcPublicKey, listener, eph, nonce, null);
    }

    static PeerChannel connect(Pipe tunnel, byte[] seed, String deviceId, byte[] pcPublicKey, Listener listener, byte[][] eph, byte[] nonce, Map<String, Object> row) throws IOException {
        return connect(tunnel, seed, deviceId, pcPublicKey, listener, eph, nonce, row, HANDSHAKE_MS);
    }

    private static PeerChannel connect(Pipe tunnel, byte[] seed, String deviceId, byte[] pcPublicKey, Listener listener, byte[][] eph, byte[] nonce, Map<String, Object> row, long welcomeMs) throws IOException {
        PeerChannel channel = new PeerChannel(tunnel);
        channel.listener = listener;
        tunnel.listen(channel);
        if (tunnel.isClosed()) throw new IOException("The tunnel closed.");
        DeviceKey self = DeviceKey.of(seed);
        tunnel.sendText(hello(self, deviceId, eph, nonce, row));
        Object reply;
        try { reply = channel.handshake.poll(welcomeMs, TimeUnit.MILLISECONDS); }
        catch (InterruptedException error) { Thread.currentThread().interrupt(); reply = null; }
        if (!(reply instanceof String)) { tunnel.close(); throw reply == null ? new IOException("The device did not answer the handshake.") : new Refused(); }
        try { channel.welcomed((String) reply, self, pcPublicKey, eph, nonce); }
        catch (IOException error) { tunnel.close(); throw error; }
        return channel;
    }

    /** The dialing side's first text. */
    private static String hello(DeviceKey self, String deviceId, byte[][] eph, byte[] nonce, Map<String, Object> row) {
        // "p": the link protocol (shared/link/frames.ts FRAMES_PROTOCOL; identity-sync P2, 30.11.2026) – 3 since P8: this phone
        // speaks the one frame set (PageLink) – a PC from before ignores it
        Map<String, Object> hello = Json.map("t", "hello", "v", 1, "p", PROTOCOL, "id", deviceId, "pub", Crypto.b64url(self.pub()), "eph", Crypto.b64url(eph[1]), "n", Crypto.b64url(nonce));
        if (row != null) hello.put("rows", Collections.singletonList(row));
        return Json.write(hello);
    }

    /** The answer to the hello: it must be the wanted device's own; then the keys stand and this side proves its key. When this throws, the pipe is the caller's to close. */
    private void welcomed(String reply, DeviceKey self, byte[] wanted, byte[][] eph, byte[] nonce) throws IOException {
        Map<String, Object> welcome;
        try { welcome = Json.object(reply); } catch (IllegalArgumentException error) { throw new IOException("Bad handshake answer."); }
        byte[] pubS = key32(Json.str(welcome, "pub"));
        byte[] ephS = key32(Json.str(welcome, "eph"));
        String sig = Json.str(welcome, "sig");
        if (!"welcome".equals(welcome.get("t")) || pubS == null || ephS == null || sig == null || !Arrays.equals(pubS, wanted)) throw new IOException("This is not the paired device.");
        byte[] hash = transcript(self.pub(), eph[1], nonce, pubS, ephS);
        if (!signed(pubS, "server", hash, sig)) throw new IOException("The device's signature is not valid.");
        peerProtocol = protocolOf(welcome);
        byte[] okm = Crypto.hkdf(Crypto.x25519(eph[0], ephS), hash, "wf-peer-v1 keys", 64);
        sendKey = Arrays.copyOfRange(okm, 0, 32);
        receiveKey = Arrays.copyOfRange(okm, 32, 64);
        peer = pubS;
        ready = true;
        tunnel.sendText(Json.write(Json.map("t", "auth", "sig", Crypto.b64url(self.sign(Crypto.concat(Crypto.utf8("client"), hash))))));
    }

    /** What both device keys sign: who dialed, who answered, and what each of them drew for this one connection. */
    private static byte[] transcript(byte[] pubC, byte[] ephC, byte[] nonce, byte[] pubS, byte[] ephS) {
        return Crypto.sha256(Crypto.concat(Crypto.utf8("wf-peer-v1"), pubC, ephC, nonce, pubS, ephS));
    }

    private static boolean signed(byte[] pub, String side, byte[] hash, String sig) {
        try { return sig.length() <= 200 && Crypto.verify(pub, Crypto.concat(Crypto.utf8(side), hash), Crypto.fromB64url(sig)); }
        catch (IllegalArgumentException error) { return false; }
    }

    private static int protocolOf(Map<String, Object> said) {
        long p = Json.num(said, "p", 1);
        return p > 0 && p < 1_000 ? (int) p : 1;
    }

    private static byte[] key32(String value) {
        if (value == null) return null;
        try {
            byte[] raw = Crypto.fromB64url(value);
            return raw.length == 32 ? raw : null;
        } catch (IllegalArgumentException error) { return null; }
    }

    // ------------------------------------------------------------------ the handshake no thread waits for (My ID)

    /** The dialing side. The channel comes back at once, so that the caller can close it when its time is up. */
    public static PeerChannel dial(Pipe pipe, DeviceKey self, String id, byte[] wanted, Done done) {
        PeerChannel channel = new PeerChannel(pipe);
        byte[][] eph = Crypto.x25519Pair();
        byte[] nonce = Crypto.random(16);
        channel.begin(done, text -> { channel.welcomed(text, self, wanted, eph, nonce); channel.opened(); });
        if (!channel.closed) channel.attempt(ignored -> pipe.sendText(hello(self, id, eph, nonce, null)), null);
        return channel;
    }

    /** The dialed side: a key that `trust` does not know hears nothing but the close with REFUSED_CLOSE. */
    public static PeerChannel answer(Pipe pipe, DeviceKey self, String id, Trust trust, Done done) {
        PeerChannel channel = new PeerChannel(pipe);
        channel.begin(done, text -> channel.greeted(text, self, id, trust));
        return channel;
    }

    private void begin(Done done, Step first) {
        this.done = done;
        step = first;
        tunnel.listen(this);
        if (tunnel.isClosed()) closed();
    }

    /** What goes wrong inside a step closes the pipe; `done` hears that it failed. */
    private void attempt(Step now, String text) {
        try { now.text(text); } catch (IOException | RuntimeException error) { close(); }
    }

    private void opened() {
        Done then = done;
        step = null;
        done = null;
        if (then != null) then.open(this);
    }

    /** The first text of whoever dials here. */
    private void greeted(String text, DeviceKey self, String id, Trust trust) throws IOException {
        Map<String, Object> hello = Json.object(text);
        byte[] pubC = key32(Json.str(hello, "pub"));
        byte[] ephC = key32(Json.str(hello, "eph"));
        String n = Json.str(hello, "n");
        byte[] nonce = n == null || n.length() > 64 ? new byte[0] : Crypto.fromB64url(n);
        if (!"hello".equals(hello.get("t")) || Json.num(hello, "v", 0) != 1 || Json.str(hello, "id") == null || pubC == null || ephC == null || nonce.length != 16) throw new IOException("Bad hello.");
        if (Arrays.equals(pubC, self.pub())) { refuse(SELF_CLOSE); return; }
        if (!trust.knows(pubC)) { refuse(REFUSED_CLOSE); return; }
        byte[][] eph = Crypto.x25519Pair();
        byte[] hash = transcript(pubC, ephC, nonce, self.pub(), eph[1]);
        byte[] okm = Crypto.hkdf(Crypto.x25519(eph[0], ephC), hash, "wf-peer-v1 keys", 64);
        peerProtocol = protocolOf(hello);
        step = next -> {
            if (next.equals(text)) return; // a second copy of the hello that crossed the welcome
            Map<String, Object> auth = Json.object(next);
            String sig = Json.str(auth, "sig");
            if (!"auth".equals(auth.get("t")) || sig == null || !signed(pubC, "client", hash, sig)) { refuse(REFUSED_CLOSE); return; }
            sendKey = Arrays.copyOfRange(okm, 32, 64);
            receiveKey = Arrays.copyOfRange(okm, 0, 32);
            peer = pubC;
            ready = true;
            opened();
        };
        tunnel.sendText(Json.write(Json.map("t", "welcome", "p", PROTOCOL, "id", id, "pub", Crypto.b64url(self.pub()), "eph", Crypto.b64url(eph[1]),
                "sig", Crypto.b64url(self.sign(Crypto.concat(Crypto.utf8("server"), hash))))));
    }

    private void refuse(int code) {
        tunnel.close(code);
        closed();
    }

    /** Who hears the messages from now on. */
    public void listen(Listener listener) { this.listener = listener; }

    /** The other device's proven key (null before the handshake is done). */
    public byte[] peer() { return peer; }

    // ------------------------------------------------------------------ the open channel

    public boolean isClosed() { return closed; }

    /** Not a route for the page, even while the link is still telling another tunnel it ended. */
    boolean lost() { return closed || tunnel.linkDown(); }

    /** identity-sync P8: the PC's link protocol from its welcome – below PROTOCOL it speaks no frames (an older Autark). */
    public int peerProtocol() { return peerProtocol; }

    /** True while this channel runs straight to the PC (not through the meeting server). */
    public boolean direct() { return tunnel.direct(); }

    /** True while it runs over the small tunnel (Pipe.small). */
    boolean small() { return tunnel.small(); }

    /** Once closed: why, as one of Ended's kinds. */
    String why() { return broken ? Ended.BROKEN : tunnel.why(); }

    /** A direct pipe pings now and ends when nothing answers (a tunnel's server link is probed by RelayLink). */
    public void probe() { tunnel.probe(); }

    /** A direct pipe that owes the answer to that ping (Pipe.late). */
    boolean late() { return tunnel.late(); }

    /** A direct pipe silent past its PC's pings ends (the loop calls it after each pause). */
    public void checkAlive() { tunnel.checkAlive(); }

    public synchronized void send(Map<String, Object> message) {
        if (closed) return;
        byte[] body = Crypto.seal(sendKey, sendCounter, Json.write(message).getBytes(StandardCharsets.UTF_8));
        byte[] frame = new byte[8 + body.length];
        for (int i = 0; i < 8; i++) frame[i] = (byte) (sendCounter >>> (56 - 8 * i));
        System.arraycopy(body, 0, frame, 8, body.length);
        sendCounter++;
        tunnel.sendBinary(frame);
    }

    public void close() {
        tunnel.close();
        closed();
    }

    /** Long messages are for a device that has proved its key; whoever asks does so on the thread the handshake runs on. */
    @Override public boolean takes(long bytes) { return ready || bytes <= Pipe.UNPROVED; }

    /** A frame no Autark sends ends the channel. */
    private void refuse() {
        broken = true;
        close();
    }

    @Override public void message(byte[] data, boolean text) {
        if (!ready) {
            if (!text || data.length > Pipe.UNPROVED) { close(); return; }
            Step now = step;
            String next = new String(data, StandardCharsets.UTF_8);
            if (now != null) attempt(now, next);
            else handshake.offer(next);
            return;
        }
        if (text || data.length < 24 || data.length > MAX_FRAME) { refuse(); return; }
        long counter = 0;
        for (int i = 0; i < 8; i++) counter = (counter << 8) | (data[i] & 0xff);
        if (counter <= receiveCounter) { refuse(); return; }
        byte[] plain = Crypto.open(receiveKey, counter, data, 8, data.length - 8);
        if (plain == null) { refuse(); return; }
        receiveCounter = counter;
        String said = new String(plain, StandardCharsets.UTF_8);
        Listener target = listener;
        Map<String, Object> message;
        try { message = Json.object(said); }
        catch (IllegalArgumentException error) { if (target != null) target.other(said); return; }
        if (target != null) target.message(message);
    }

    @Override public void closed() {
        if (closed) return;
        closed = true;
        handshake.offer(Boolean.FALSE);
        Done then = done;
        step = null;
        done = null;
        if (then != null) then.failed();
        Listener target = listener;
        if (target != null) target.closed();
    }
}
