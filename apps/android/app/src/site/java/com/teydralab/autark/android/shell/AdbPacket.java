package com.teydralab.autark.android.shell;

// One packet of Android's debug bridge: 24 bytes of header (six little-endian words) and its data (AOSP adb,
// docs/dev/protocol.md).
// Owns: the words of the protocol, reading one packet, writing one packet.
// Never: what a packet means (AdbServer.java, AdbClient.java), Android classes.

import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

final class AdbPacket {
    static final int CNXN = 0x4e584e43;
    static final int AUTH = 0x48545541;
    static final int STLS = 0x534c5453;
    static final int OPEN = 0x4e45504f;
    static final int OKAY = 0x59414b4f;
    static final int CLSE = 0x45534c43;
    static final int WRTE = 0x45545257;

    /** From this version on nobody looks at the checksum any more (December 2017). */
    static final int VERSION = 0x01000001;
    /** The most data one packet carries. */
    static final int MAX_DATA = 1024 * 1024;

    private static final int HEADER = 24;
    private static final byte[] NOTHING = new byte[0];

    final int command;
    final int arg0;
    final int arg1;
    final byte[] data;
    /** How much of `data` counts; the array may be longer. */
    final int length;

    AdbPacket(int command, int arg0, int arg1, byte[] data, int length) {
        this.command = command;
        this.arg0 = arg0;
        this.arg1 = arg1;
        this.data = data;
        this.length = length;
    }

    AdbPacket(int command, int arg0, int arg1, byte[] data) {
        this(command, arg0, arg1, data, data.length);
    }

    AdbPacket(int command, int arg0, int arg1) {
        this(command, arg0, arg1, NOTHING, 0);
    }

    /** The data as text; service names come with a closing NUL. */
    String text() {
        int end = length;
        while (end > 0 && data[end - 1] == 0) end--;
        return new String(data, 0, end, StandardCharsets.UTF_8);
    }

    /** The next packet, or null when the other side ended between two packets. */
    static AdbPacket read(InputStream in) throws IOException {
        byte[] head = new byte[HEADER];
        int first = in.read();
        if (first < 0) return null;
        head[0] = (byte) first;
        fill(in, head, 1, HEADER - 1);
        int command = word(head, 0);
        int length = word(head, 12);
        if (word(head, 20) != ~command) throw new IOException("not an adb packet");
        if (length < 0 || length > MAX_DATA) throw new IOException("an adb packet of " + (length & 0xffffffffL) + " bytes");
        byte[] data = length == 0 ? NOTHING : new byte[length];
        fill(in, data, 0, length);
        return new AdbPacket(command, word(head, 4), word(head, 8), data, length);
    }

    /** `checksum`: for a peer older than VERSION, and in the first packet, before the versions are known. */
    void write(OutputStream out, boolean checksum) throws IOException {
        // A small packet leaves in one piece, so the link makes one frame of it; a big one is not copied again.
        boolean whole = length <= 16 * 1024;
        byte[] head = new byte[whole ? HEADER + length : HEADER];
        put(head, 0, command);
        put(head, 4, arg0);
        put(head, 8, arg1);
        put(head, 12, length);
        int sum = 0;
        if (checksum) for (int i = 0; i < length; i++) sum += data[i] & 0xff;
        put(head, 16, sum);
        put(head, 20, ~command);
        if (whole) System.arraycopy(data, 0, head, HEADER, length);
        out.write(head);
        if (!whole) out.write(data, 0, length);
        out.flush();
    }

    static int word(byte[] from, int at) {
        return (from[at] & 0xff) | (from[at + 1] & 0xff) << 8 | (from[at + 2] & 0xff) << 16 | (from[at + 3] & 0xff) << 24;
    }

    static void put(byte[] to, int at, int value) {
        for (int i = 0; i < 4; i++) to[at + i] = (byte) (value >>> 8 * i);
    }

    static void fill(InputStream in, byte[] into, int at, int length) throws IOException {
        while (length > 0) {
            int read = in.read(into, at, length);
            if (read < 0) throw new EOFException();
            at += read;
            length -= read;
        }
    }
}
