package com.teydralab.autark.android.shell;

// One stream inside the connection: what a command, a file transfer or a forwarded socket reads and writes.
// Owns: its flow control in both directions, its bounded buffers, its end. Two ways of flow control exist: one packet
// under way until the other side says OKAY, or (delayed_ack, when both sides have it) as many bytes as it granted. In the
// first, output that comes while a packet is under way is collected and leaves as one packet, so a long way costs a
// round trip per megabyte and not per line.
// Never: writes to the connection itself (AdbServer's one writer asks next()), knows what the bytes mean.

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayDeque;

final class AdbServerStream {
    /** What we grant with delayed_ack: this much may be under way to us unread. */
    static final int GRANT = 2 * 1024 * 1024;
    /** Without it: up to this much unread, the next packet is asked for before the last one was read. */
    private static final int AHEAD = 1024 * 1024;
    /** With delayed_ack packets stay small, so that a big transfer does not hold up the other streams. */
    private static final int SMALL = 256 * 1024;

    final int id;
    final int peer;
    private final AdbServer server;
    private final boolean delayed;
    private final int most;

    private final ArrayDeque<byte[]> inbox = new ArrayDeque<>();
    private int inboxBytes;
    private int headRead;
    private boolean owed;

    private byte[] outgoing = new byte[0];
    private int outgoingBytes;
    private long credit;
    private boolean mayContinue = true;
    private boolean queued;

    /** Our side has said all; once that has left, the stream closes. */
    private boolean finished;
    /** The other side or the connection is gone. */
    private boolean gone;

    AdbServerStream(AdbServer server, int id, int peer, int maxData, boolean delayed, long credit) {
        this.server = server;
        this.id = id;
        this.peer = peer;
        this.delayed = delayed;
        this.credit = credit;
        this.most = delayed ? Math.min(maxData, SMALL) : maxData;
    }

    // ------------------------------------------------------------------ for the service

    /** Ends when the other side closed the stream and all it had sent is read. */
    final InputStream in = new InputStream() {
        @Override public int read() throws IOException {
            byte[] one = new byte[1];
            return read(one, 0, 1) < 0 ? -1 : one[0] & 0xff;
        }

        @Override public int read(byte[] into, int at, int length) throws IOException {
            return take(into, at, length);
        }
    };

    /** Blocks while its buffer is full; fails once the other side is gone. */
    final OutputStream out = new OutputStream() {
        @Override public void write(int one) throws IOException {
            write(new byte[] {(byte) one}, 0, 1);
        }

        @Override public void write(byte[] from, int at, int length) throws IOException {
            give(from, at, length);
        }
    };

    /** Closes from our side: what was written still arrives, what is unread is dropped. */
    synchronized void finish() {
        finished = true;
        inbox.clear();
        inboxBytes = 0;
        offer();
        notifyAll();
    }

    synchronized boolean isGone() { return gone; }

    private synchronized int take(byte[] into, int at, int length) throws IOException {
        if (length == 0) return 0;
        while (inbox.isEmpty()) {
            if (gone || finished) return -1;
            pause();
        }
        byte[] head = inbox.peek();
        int taken = Math.min(length, head.length - headRead);
        System.arraycopy(head, headRead, into, at, taken);
        headRead += taken;
        inboxBytes -= taken;
        if (headRead == head.length) {
            inbox.poll();
            headRead = 0;
            if (delayed) acknowledge(head.length);
        }
        if (owed && inboxBytes <= AHEAD) {
            owed = false;
            acknowledge(0);
        }
        return taken;
    }

    private synchronized void give(byte[] from, int at, int length) throws IOException {
        while (length > 0) {
            while (outgoingBytes == most && !gone && !finished) pause();
            if (gone || finished) throw new IOException("the other side closed the stream");
            int part = Math.min(length, most - outgoingBytes);
            int needed = outgoingBytes + part;
            if (outgoing.length < needed) {
                byte[] bigger = new byte[Math.min(most, Math.max(needed, outgoing.length * 2))];
                System.arraycopy(outgoing, 0, bigger, 0, outgoingBytes);
                outgoing = bigger;
            }
            System.arraycopy(from, at, outgoing, outgoingBytes, part);
            outgoingBytes = needed;
            at += part;
            length -= part;
            offer();
        }
    }

    private void pause() throws IOException {
        try {
            wait();
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
            throw new IOException("stopped", stopped);
        }
    }

    // ------------------------------------------------------------------ for AdbServer

    /** Data for us (WRTE). */
    synchronized void arrived(byte[] data) {
        if (gone || finished) return;
        if (data.length > 0) inbox.add(data);
        inboxBytes += data.length;
        if (delayed) {
            if (data.length == 0) acknowledge(0);
        } else if (inboxBytes <= AHEAD) acknowledge(0);
        else owed = true;
        notifyAll();
    }

    /** The other side took a packet (OKAY). */
    synchronized void granted(AdbPacket okay) {
        if (delayed && okay.length == 4) credit += AdbPacket.word(okay.data, 0);
        else mayContinue = true;
        offer();
    }

    /** The other side closed, or the connection ended: what arrived can still be read, nothing more leaves. */
    synchronized void lost() {
        gone = true;
        outgoing = new byte[0];
        outgoingBytes = 0;
        notifyAll();
    }

    /** The writer's question: the next packet of this stream, or null. Closing is the last one. */
    synchronized AdbPacket next() {
        queued = false;
        if (gone) return null;
        if (outgoingBytes > 0) {
            if (!open()) return null;
            AdbPacket packet = new AdbPacket(AdbPacket.WRTE, id, peer, outgoing, outgoingBytes);
            if (delayed) credit -= outgoingBytes;
            else mayContinue = false;
            outgoing = new byte[0];
            outgoingBytes = 0;
            notifyAll();
            offer();
            return packet;
        }
        if (!finished) return null;
        gone = true;
        return new AdbPacket(AdbPacket.CLSE, id, peer);
    }

    private boolean open() { return delayed ? credit > 0 : mayContinue; }

    /** Tells the writer when there is something it can send now. */
    private void offer() {
        if (queued || gone || !(outgoingBytes > 0 ? open() : finished)) return;
        queued = true;
        server.ready(this);
    }

    private void acknowledge(int bytes) {
        if (gone || finished) return;
        server.send(okay(bytes));
    }

    AdbPacket okay(int bytes) {
        if (!delayed) return new AdbPacket(AdbPacket.OKAY, id, peer);
        byte[] data = new byte[4];
        AdbPacket.put(data, 0, bytes);
        return new AdbPacket(AdbPacket.OKAY, id, peer, data);
    }
}
