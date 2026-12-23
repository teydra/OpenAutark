package com.teydralab.autark.android.shell;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.SocketException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/**
 * adb's packets, and one shell command at a time over them.
 * Written from AOSP packages/modules/adb (Apache-2.0): docs/dev/protocol.md and adb.h (packets), shell_protocol.h (the frames that keep
 * output and exit code apart).
 * Owns: framing, the stream of the running command, the cap on its output. Never: sockets, TLS or time limits (AdbClient), or Android
 * classes, so that host tests run it.
 */
final class AdbWire {
    static final int CNXN = 0x4e584e43, STLS = 0x534c5453, OPEN = 0x4e45504f, OKAY = 0x59414b4f, WRTE = 0x45545257, CLSE = 0x45534c43;
    /** From this version on nobody checks the sum any more. */
    static final int VERSION = 0x01000001;
    static final int STLS_VERSION = 0x01000000;
    static final int LONGEST = 1024 * 1024;
    /** More output than this is read and thrown away. */
    static final int KEPT = 1024 * 1024;
    private static final int STDOUT = 1, STDERR = 2, EXIT = 3, CLOSE_STDIN = 4;

    static final class Packet {
        final int command, first, second;
        final byte[] data;
        Packet(int command, int first, int second, byte[] data) { this.command = command; this.first = first; this.second = second; this.data = data; }
        String name() { return new String(Spake2.littleEndian(java.math.BigInteger.valueOf(command), 4), StandardCharsets.US_ASCII); }
    }

    /** What a command said (output and errors in the order they came), and how it ended. */
    static final class Answer {
        final String text;
        final int exit;
        final boolean cut;
        Answer(String text, int exit, boolean cut) { this.text = text; this.exit = exit; this.cut = cut; }
    }

    /** Called before each read: the owner of the socket sets the time that is left, or throws. */
    interface Clock { void beforeRead() throws IOException; }

    private final DataInputStream in;
    private final OutputStream out;
    private int lastStream;

    AdbWire(InputStream in, OutputStream out) { this.in = new DataInputStream(in); this.out = out; }

    void send(int command, int first, int second, byte[] data) throws IOException {
        int sum = 0;
        for (byte b : data) sum += b & 0xff;
        out.write(ByteBuffer.allocate(24 + data.length).order(ByteOrder.LITTLE_ENDIAN)
            .putInt(command).putInt(first).putInt(second).putInt(data.length).putInt(sum).putInt(~command).put(data).array());
        out.flush();
    }

    /** Reads exactly one packet and not a byte more: after STLS the next byte belongs to TLS. */
    Packet read() throws IOException {
        byte[] bytes = new byte[24];
        in.readFully(bytes);
        ByteBuffer header = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        int command = header.getInt(), first = header.getInt(), second = header.getInt(), length = header.getInt();
        header.getInt();
        if (header.getInt() != ~command || length < 0 || length > LONGEST) throw new AdbFailure(AdbFailure.Kind.PROTOCOL, "no adb packet came");
        byte[] data = new byte[length];
        in.readFully(data);
        return new Packet(command, first, second, data);
    }

    /** Says hello and agrees on TLS. False: adbd hung up before its first word, so nothing was asked and nothing was refused. */
    boolean asksForTls() throws IOException {
        Packet asked;
        try {
            send(CNXN, VERSION, LONGEST, "host::features=shell_v2,cmd".getBytes(StandardCharsets.US_ASCII));
            asked = read();
        } catch (EOFException | SocketException hungUp) {
            return false;
        }
        if (asked.command != STLS) throw new AdbFailure(AdbFailure.Kind.PROTOCOL, "adbd answered " + asked.name() + " instead of asking for TLS");
        send(STLS, STLS_VERSION, 0, new byte[0]);
        return true;
    }

    /** Runs one command in adbd's shell and waits for its end. Not for two threads at once. */
    Answer run(String command, Clock clock) throws IOException {
        int mine = ++lastStream;
        int theirs = 0;
        send(OPEN, mine, 0, ("shell,v2,raw:" + command + "\0").getBytes(StandardCharsets.UTF_8));
        Frames frames = new Frames();
        while (true) {
            clock.beforeRead();
            Packet packet = read();
            if (packet.second != mine) continue; // left over from a stream that is closed
            if (packet.command == OKAY) {
                if (theirs != 0) continue;
                theirs = packet.first;
                send(WRTE, mine, theirs, new byte[] {CLOSE_STDIN, 0, 0, 0, 0}); // a command that reads input ends instead of waiting for it
            } else if (packet.command == WRTE && theirs != 0) {
                frames.add(packet.data);
                send(OKAY, mine, theirs, new byte[0]);
            } else if (packet.command == CLSE) {
                if (theirs == 0) throw new AdbFailure(AdbFailure.Kind.PROTOCOL, "adbd refused to open a shell");
                send(CLSE, mine, theirs, new byte[0]);
                if (frames.exit < 0) throw new AdbFailure(AdbFailure.Kind.PROTOCOL, "the shell ended without an exit code", new EOFException());
                return new Answer(frames.kept.toString("UTF-8"), frames.exit, frames.cut);
            } else {
                throw new AdbFailure(AdbFailure.Kind.PROTOCOL, "unexpected " + packet.name());
            }
        }
    }

    /** The shell's frames: one byte what it is, four bytes how long, then the data; a frame may be spread over several packets. */
    private static final class Frames {
        final ByteArrayOutputStream kept = new ByteArrayOutputStream();
        boolean cut;
        int exit = -1;
        private final byte[] head = new byte[5];
        private int headed, left;

        void add(byte[] data) {
            int at = 0;
            while (at < data.length) {
                if (headed < 5) {
                    head[headed++] = data[at++];
                    if (headed == 5) left = ByteBuffer.wrap(head, 1, 4).order(ByteOrder.LITTLE_ENDIAN).getInt();
                } else {
                    int now = Math.min(left, data.length - at);
                    take(head[0], Arrays.copyOfRange(data, at, at + now));
                    at += now;
                    left -= now;
                }
                if (headed == 5 && left <= 0) headed = 0;
            }
        }

        private void take(int id, byte[] part) {
            if (id == EXIT && part.length > 0) exit = part[0] & 0xff;
            if (id != STDOUT && id != STDERR) return;
            int room = Math.min(part.length, KEPT - kept.size());
            kept.write(part, 0, room);
            if (room < part.length) cut = true;
        }
    }
}
