// Owns: one meeting-server tunnel exactly as the desktop's shared/link/tunnel.ts frames it – [u32 tunnel id][flags][≤ 60 KiB chunk],
// flag MORE joins chunks, text (handshake) frames sealed to the other device with the counter cipher of shared/link/seal.ts. A Pipe
// (F29): the fallback when no direct address of the PC answers (Route).
// Never: decides trust (the peer handshake does) or holds more than one message being joined.
package com.teydralab.autark.android.relay;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;

public final class Tunnel implements Pipe {
    interface Link {
        void send(byte[] frame);
        void close(int tid);
        /** A shared link ends all its tunnels before the first of their individual callbacks. */
        default boolean down() { return false; }
    }

    static final int HEADER = 5;
    static final int CHUNK = 60 * 1024;
    private static final int TEXT = 1;
    private static final int MORE = 2;
    private static final int MAX_MESSAGE = 8 * 1024 * 1024 + 1024;
    /** What sealing a text adds to it. */
    private static final int TAG = 16;

    final int tid;
    final String peer;
    private final Link link;
    private final byte[] sendKey;
    private final byte[] receiveKey;
    /** Between a person's own devices (My ID): small until proved, as DirectPipe is. */
    private final boolean bounded;
    private long sent;
    private long received;
    private final ByteArrayOutputStream parts = new ByteArrayOutputStream();
    private volatile Pipe.Listener listener;
    private volatile boolean closed;
    private volatile String why = Ended.HERE;
    /** The server's `held: "quota"` at its opening (RelayLink.open). */
    volatile boolean small;

    Tunnel(int tid, String peer, Link link, byte[] sendKey, byte[] receiveKey) { this(tid, peer, link, sendKey, receiveKey, false); }

    Tunnel(int tid, String peer, Link link, byte[] sendKey, byte[] receiveKey, boolean bounded) {
        this.bounded = bounded;
        this.tid = tid;
        this.peer = peer;
        this.link = link;
        this.sendKey = sendKey;
        this.receiveKey = receiveKey;
    }

    @Override public void listen(Pipe.Listener listener) { this.listener = listener; }

    @Override public boolean isClosed() { return closed; }

    @Override public boolean linkDown() { return link.down(); }

    @Override public boolean small() { return small; }

    @Override public String why() { return why; }

    @Override public synchronized void sendText(String text) {
        byte[] sealed = Crypto.seal(sendKey, sent++, text.getBytes(StandardCharsets.UTF_8));
        frames(sealed, true);
    }

    @Override public synchronized void sendBinary(byte[] data) { frames(data, false); }

    private void frames(byte[] body, boolean text) {
        if (closed) return;
        int offset = 0;
        do {
            int length = Math.min(CHUNK, body.length - offset);
            boolean more = offset + length < body.length;
            byte[] frame = new byte[HEADER + length];
            frame[0] = (byte) (tid >>> 24); frame[1] = (byte) (tid >>> 16); frame[2] = (byte) (tid >>> 8); frame[3] = (byte) tid;
            frame[4] = (byte) ((text ? TEXT : 0) | (more ? MORE : 0));
            System.arraycopy(body, offset, frame, HEADER, length);
            link.send(frame);
            offset += length;
        } while (offset < body.length);
    }

    /** A binary frame from the server for this tunnel (called on the reader thread). */
    void receive(byte[] frame) {
        if (closed || frame.length < HEADER) return;
        int flags = frame[4];
        if (bounded && !takes(parts.size() + frame.length - HEADER - ((flags & TEXT) != 0 ? TAG : 0))) { close(Ended.BROKEN); return; }
        parts.write(frame, HEADER, frame.length - HEADER);
        if (parts.size() > MAX_MESSAGE) { close(Ended.BROKEN); return; }
        if ((flags & MORE) != 0) return;
        byte[] whole = parts.toByteArray();
        parts.reset();
        boolean text = (flags & TEXT) != 0;
        if (text) {
            whole = Crypto.open(receiveKey, received, whole, 0, whole.length);
            if (whole == null) { close(Ended.BROKEN); return; }
            received++;
        }
        Listener target = listener;
        if (target != null) target.message(whole, text);
    }

    private boolean takes(long bytes) {
        Listener target = listener;
        return bytes <= UNPROVED || (target != null && target.takes(bytes));
    }

    @Override public void close() { close(Ended.HERE); }

    private void close(String why) {
        if (closed) return;
        try { link.close(tid); } catch (RuntimeException ignored) { /* relay gone */ }
        ended(why);
    }

    /** The server or the connection ended the tunnel; why is one of Ended's kinds. */
    void ended(String why) {
        if (closed) return;
        this.why = why;
        closed = true;
        Listener target = listener;
        if (target != null) target.closed();
    }
}
