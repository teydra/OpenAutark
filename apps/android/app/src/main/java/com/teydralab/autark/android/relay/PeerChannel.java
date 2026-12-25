// Owns: the dialing side of Autark's peer handshake (the desktop's shared/link/handshake.ts – ephemeral X25519, both device keys sign the
// transcript, HKDF into one AES-256-GCM key per direction) and the encrypted JSON channel after it (shared/link/channel.ts:
// [u64 counter][ciphertext‖tag], counters strictly increasing), over one Pipe (F29 stage 1): a meeting-server tunnel, or
// this phone's own socket straight to the PC's peer listener – the same handshake and frames either way. Byte for byte as
// the desktop's link core: apps/desktop/test/link-vectors/link-v1.json, checked by test/relay/LinkVectorsTest. identity-sync
// P5 (30.11.2026): the hello carries this phone's signed list row (`rows: [row]`) once it has one (relay/Membership).
// Never: accepts a PC key other than the paired one, or a text frame after the handshake.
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
    }

    private static final int MAX_FRAME = 8 * 1024 * 1024;
    /** How long the device gets for its welcome. */
    static final long HANDSHAKE_MS = 15_000;
    /** The link protocol this phone names in its hello: shared/link/frames.ts FRAMES_PROTOCOL (3, the link carries frames only) – not LINK_PROTOCOL, the PCs' own (4 since 23.1.110); phones are not held to the PC floor. */
    public static final int PROTOCOL = 3;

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
        byte[] pub = Crypto.ed25519Public(seed);
        // "p": the link protocol (shared/link/frames.ts FRAMES_PROTOCOL; identity-sync P2, 30.11.2026) – 3 since P8: this phone
        // speaks the one frame set (PageLink) – a PC from before ignores it
        Map<String, Object> hello = Json.map("t", "hello", "v", 1, "p", PROTOCOL, "id", deviceId, "pub", Crypto.b64url(pub), "eph", Crypto.b64url(eph[1]), "n", Crypto.b64url(nonce));
        if (row != null) hello.put("rows", Collections.singletonList(row));
        tunnel.sendText(Json.write(hello));
        Object reply;
        try { reply = channel.handshake.poll(welcomeMs, TimeUnit.MILLISECONDS); }
        catch (InterruptedException error) { Thread.currentThread().interrupt(); reply = null; }
        if (!(reply instanceof String)) { tunnel.close(); throw reply == null ? new IOException("The device did not answer the handshake.") : new Refused(); }
        Map<String, Object> welcome;
        try { welcome = Json.object((String) reply); } catch (IllegalArgumentException error) { tunnel.close(); throw new IOException("Bad handshake answer."); }
        byte[] pubS = key32(Json.str(welcome, "pub"));
        byte[] ephS = key32(Json.str(welcome, "eph"));
        String sig = Json.str(welcome, "sig");
        if (!"welcome".equals(welcome.get("t")) || pubS == null || ephS == null || sig == null || !Arrays.equals(pubS, pcPublicKey)) {
            tunnel.close();
            throw new IOException("This is not the paired device.");
        }
        byte[] hash = Crypto.sha256(Crypto.concat(Crypto.utf8("wf-peer-v1"), pub, eph[1], nonce, pubS, ephS));
        if (!Crypto.verify(pubS, Crypto.concat(Crypto.utf8("server"), hash), Crypto.fromB64url(sig))) {
            tunnel.close();
            throw new IOException("The device's signature is not valid.");
        }
        long p = Json.num(welcome, "p", 1);
        channel.peerProtocol = p > 0 && p < 1_000 ? (int) p : 1;
        byte[] okm = Crypto.hkdf(Crypto.x25519(eph[0], ephS), hash, "wf-peer-v1 keys", 64);
        channel.sendKey = Arrays.copyOfRange(okm, 0, 32);
        channel.receiveKey = Arrays.copyOfRange(okm, 32, 64);
        channel.ready = true;
        tunnel.sendText(Json.write(Json.map("t", "auth", "sig", Crypto.b64url(Crypto.sign(seed, Crypto.concat(Crypto.utf8("client"), hash))))));
        return channel;
    }

    private static byte[] key32(String value) {
        if (value == null) return null;
        try {
            byte[] raw = Crypto.fromB64url(value);
            return raw.length == 32 ? raw : null;
        } catch (IllegalArgumentException error) { return null; }
    }

    public boolean isClosed() { return closed; }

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

    /** A frame no Autark sends ends the channel. */
    private void refuse() {
        broken = true;
        close();
    }

    @Override public void message(byte[] data, boolean text) {
        if (!ready) {
            if (!text || data.length > 4096) { tunnel.close(); return; }
            handshake.offer(new String(data, StandardCharsets.UTF_8));
            return;
        }
        if (text || data.length < 24 || data.length > MAX_FRAME) { refuse(); return; }
        long counter = 0;
        for (int i = 0; i < 8; i++) counter = (counter << 8) | (data[i] & 0xff);
        if (counter <= receiveCounter) { refuse(); return; }
        byte[] plain = Crypto.open(receiveKey, counter, data, 8, data.length - 8);
        if (plain == null) { refuse(); return; }
        receiveCounter = counter;
        Map<String, Object> message;
        try { message = Json.object(new String(plain, StandardCharsets.UTF_8)); } catch (IllegalArgumentException error) { return; }
        Listener target = listener;
        if (target != null) target.message(message);
    }

    @Override public void closed() {
        if (closed) return;
        closed = true;
        handshake.offer(Boolean.FALSE);
        Listener target = listener;
        if (target != null) target.closed();
    }
}
