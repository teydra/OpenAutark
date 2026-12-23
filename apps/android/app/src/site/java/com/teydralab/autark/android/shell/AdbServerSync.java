package com.teydralab.autark.android.shell;

// File transfer: `adb push`, `adb pull`, `adb ls` and `adb sync` (AOSP adb, docs/dev/sync.md and file_sync_protocol.h).
// Owns: the requests, their answers and the words of their errors, which adb prints as they are.
// Never: holds more of a file than one piece of 64 KB. Compression (sendrecv_v2) is not offered: Java has none of the
// three methods adb knows, and the link compresses nothing twice.

import com.teydralab.autark.android.shell.AdbServerSystem.Failure;
import com.teydralab.autark.android.shell.AdbServerSystem.Stat;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

final class AdbServerSync {
    private static final int STAT = id("STAT"), STA2 = id("STA2"), LST2 = id("LST2"), LIST = id("LIST"), LIS2 = id("LIS2"),
        DENT = id("DENT"), DNT2 = id("DNT2"), SEND = id("SEND"), RECV = id("RECV"), DATA = id("DATA"), DONE = id("DONE"),
        OKAY = id("OKAY"), FAIL = id("FAIL"), QUIT = id("QUIT");
    private static final int PIECE = 64 * 1024;
    private static final int LONGEST_NAME = 1024;

    private final AdbServerSystem system;
    private final InputStream in;
    private final OutputStream out;
    /** A head of eight bytes and one piece of a file, so both leave together. */
    private final byte[] buffer = new byte[8 + PIECE];

    AdbServerSync(AdbServerSystem system, InputStream in, OutputStream out) {
        this.system = system;
        this.in = in;
        this.out = out;
    }

    /** One request after the other until the PC quits, leaves, or an upload failed. */
    void run() throws IOException {
        byte[] head = new byte[8];
        while (true) {
            int first = in.read();
            if (first < 0) return;
            head[0] = (byte) first;
            AdbPacket.fill(in, head, 1, 7);
            int id = AdbPacket.word(head, 0);
            int length = AdbPacket.word(head, 4);
            if (length < 0 || length > LONGEST_NAME) {
                fail("path too long");
                return;
            }
            byte[] name = new byte[length];
            AdbPacket.fill(in, name, 0, length);
            String path = new String(name, StandardCharsets.UTF_8);
            if (id == STAT) stat(path);
            else if (id == STA2 || id == LST2) statNew(id, path);
            else if (id == LIST || id == LIS2) list(path, id == LIS2);
            else if (id == RECV) receive(path);
            else if (id == SEND) {
                if (!send(path)) return;
            } else {
                if (id != QUIT) fail(String.format("unknown command %08x", id));
                return;
            }
        }
    }

    // ------------------------------------------------------------------ what is there

    private void stat(String path) throws IOException {
        byte[] answer = new byte[16];
        AdbPacket.put(answer, 0, STAT);
        try {
            old(answer, 4, system.stat(path, false));
        } catch (Failure none) {
            // All zero says it.
        }
        out.write(answer);
    }

    private void statNew(int id, String path) throws IOException {
        byte[] answer = new byte[72];
        AdbPacket.put(answer, 0, id);
        entry(answer, path, id == STA2);
        out.write(answer);
    }

    private void list(String path, boolean modern) throws IOException {
        int size = modern ? 76 : 20;
        for (String name : system.list(path)) {
            byte[] text = name.getBytes(StandardCharsets.UTF_8);
            byte[] answer = new byte[size + text.length];
            AdbPacket.put(answer, 0, modern ? DNT2 : DENT);
            boolean known = entry(modern ? answer : null, path + "/" + name, false);
            if (!modern) {
                if (!known) continue;
                old(answer, 4, last);
            }
            AdbPacket.put(answer, size - 4, text.length);
            System.arraycopy(text, 0, answer, size, text.length);
            out.write(answer);
        }
        byte[] end = new byte[size];
        AdbPacket.put(end, 0, DONE);
        out.write(end);
    }

    private Stat last;

    /** Fills the newer, longer form from byte 4 on (null: only looks). False: `answer` holds the error instead. */
    private boolean entry(byte[] answer, String path, boolean follow) {
        try {
            last = system.stat(path, follow);
        } catch (Failure failure) {
            if (answer != null) AdbPacket.put(answer, 4, failure.errno);
            return false;
        }
        if (answer == null) return true;
        put(answer, 8, last.dev);
        put(answer, 16, last.ino);
        AdbPacket.put(answer, 24, last.mode);
        AdbPacket.put(answer, 28, last.nlink);
        AdbPacket.put(answer, 32, last.uid);
        AdbPacket.put(answer, 36, last.gid);
        put(answer, 40, last.size);
        put(answer, 48, last.atime);
        put(answer, 56, last.mtime);
        put(answer, 64, last.ctime);
        return true;
    }

    private static void old(byte[] answer, int at, Stat stat) {
        AdbPacket.put(answer, at, stat.mode);
        AdbPacket.put(answer, at + 4, (int) stat.size);
        AdbPacket.put(answer, at + 8, (int) stat.mtime);
    }

    // ------------------------------------------------------------------ adb pull

    private void receive(String path) throws IOException {
        InputStream file;
        try {
            file = system.open(path);
        } catch (Failure failure) {
            fail("open failed: " + failure.getMessage());
            return;
        }
        try (InputStream from = file) {
            while (true) {
                int read;
                try {
                    read = from.read(buffer, 8, PIECE);
                } catch (Failure failure) {
                    fail("read failed: " + failure.getMessage());
                    return;
                }
                if (read < 0) break;
                AdbPacket.put(buffer, 0, DATA);
                AdbPacket.put(buffer, 4, read);
                out.write(buffer, 0, 8 + read);
            }
        }
        say(DONE, 0);
    }

    // ------------------------------------------------------------------ adb push

    /** False: it failed, and as adbd does the stream closes after the reason. */
    private boolean send(String request) throws IOException {
        int comma = request.lastIndexOf(',');
        if (comma < 0) return fail("missing , in ID_SEND_V1");
        String path = request.substring(0, comma);
        int mode;
        try {
            mode = Integer.decode(request.substring(comma + 1).trim());
        } catch (NumberFormatException wrong) {
            return fail("bad mode");
        }
        boolean link = (mode & Stat.TYPE) == Stat.LINK;
        boolean replace;
        try {
            Stat there = system.stat(path, false);
            // Never a folder or a device: only what a push would have made itself.
            replace = there.is(Stat.REGULAR) || there.is(Stat.LINK) && !link;
        } catch (Failure none) {
            replace = true;
        }
        if (replace) remove(path);
        if (link) return sendLink(path);
        // What the owner may, everybody may: Windows and Linux agree on nothing else.
        int user = mode & 0777;
        user |= user >> 3 & 0070;
        user |= user >> 3 & 0007;
        return sendFile(path, user, replace);
    }

    private boolean sendFile(String path, int mode, boolean remove) throws IOException {
        OutputStream file;
        try {
            file = create(path, mode);
        } catch (Failure failure) {
            return refuse(failure.getMessage(), path, remove);
        }
        byte[] head = new byte[8];
        long changed;
        try (OutputStream to = file) {
            while (true) {
                AdbPacket.fill(in, head, 0, 8);
                int length = AdbPacket.word(head, 4);
                if (AdbPacket.word(head, 0) == DONE) {
                    changed = length & 0xffffffffL;
                    break;
                }
                if (AdbPacket.word(head, 0) != DATA) return refuse("invalid data message", path, remove);
                if (length < 0 || length > PIECE) return refuse("oversize data message", path, remove);
                AdbPacket.fill(in, buffer, 0, length);
                try {
                    to.write(buffer, 0, length);
                } catch (Failure failure) {
                    return refuse("write failed: " + failure.getMessage(), path, remove);
                }
            }
        } catch (Failure failure) {
            // Some file systems say only when closing that there was no room. All data has come already.
            if (remove) remove(path);
            return fail("write failed: " + failure.getMessage());
        } catch (IOException left) {
            if (remove) remove(path);
            throw left;
        }
        system.touch(path, changed);
        say(OKAY, 0);
        return true;
    }

    private OutputStream create(String path, int mode) throws Failure {
        try {
            try {
                return system.create(path, mode);
            } catch (Failure failure) {
                if (failure.errno != Failure.ENOENT) throw failure;
            }
            folders(path, "secure_mkdirs() failed");
            return system.create(path, mode);
        } catch (Failure failure) {
            if (failure.getMessage().startsWith("secure_mkdirs")) throw failure;
            throw new Failure(failure.errno, "couldn't create file: " + failure.getMessage());
        }
    }

    /** All folders above `path`; those that exist stay as they are. */
    private void folders(String path, String words) throws Failure {
        for (int slash = path.indexOf('/', 1); slash > 0; slash = path.indexOf('/', slash + 1)) {
            if (path.charAt(slash - 1) == '/') continue;
            try {
                system.mkdir(path.substring(0, slash), 0775);
            } catch (Failure failure) {
                if (failure.errno != Failure.EEXIST) throw new Failure(failure.errno, words + ": " + failure.getMessage());
            }
        }
    }

    private boolean sendLink(String path) throws IOException {
        byte[] head = new byte[8];
        AdbPacket.fill(in, head, 0, 8);
        int length = AdbPacket.word(head, 4);
        if (AdbPacket.word(head, 0) != DATA) return fail("invalid data message: expected ID_DATA");
        if (length < 0 || length > PIECE) return fail("oversize data message");
        byte[] text = new byte[length];
        AdbPacket.fill(in, text, 0, length);
        while (length > 0 && text[length - 1] == 0) length--;
        String target = new String(text, 0, length, StandardCharsets.UTF_8);
        try {
            link(target, path);
        } catch (Failure failure) {
            return fail(failure.getMessage());
        }
        AdbPacket.fill(in, head, 0, 8);
        if (AdbPacket.word(head, 0) != DONE) return fail("invalid data message: expected ID_DONE");
        say(OKAY, 0);
        return true;
    }

    private void link(String target, String path) throws Failure {
        try {
            if (system.readlink(path).equals(target)) return;
        } catch (Failure none) {
            // Then it is made now.
        }
        remove(path);
        try {
            try {
                system.symlink(target, path);
            } catch (Failure failure) {
                if (failure.errno != Failure.ENOENT) throw failure;
                folders(path, "secure_mkdirs failed");
                system.symlink(target, path);
            }
        } catch (Failure failure) {
            if (failure.getMessage().startsWith("secure_mkdirs")) throw failure;
            throw new Failure(failure.errno, "symlink failed: " + failure.getMessage());
        }
    }

    private void remove(String path) {
        try {
            system.remove(path);
        } catch (Failure none) {
            // What matters shows when the new one is made.
        }
    }

    // ------------------------------------------------------------------ answers

    /** Says why, reads on until the PC has stopped sending, then takes the half file away. */
    private boolean refuse(String reason, String path, boolean remove) throws IOException {
        fail(reason);
        try {
            byte[] head = new byte[8];
            while (true) {
                AdbPacket.fill(in, head, 0, 8);
                int length = AdbPacket.word(head, 4);
                if (AdbPacket.word(head, 0) != DATA || length < 0 || length > PIECE) break;
                AdbPacket.fill(in, buffer, 0, length);
            }
        } finally {
            if (remove) remove(path);
        }
        return false;
    }

    private boolean fail(String reason) throws IOException {
        byte[] text = reason.getBytes(StandardCharsets.UTF_8);
        byte[] answer = new byte[8 + text.length];
        AdbPacket.put(answer, 0, FAIL);
        AdbPacket.put(answer, 4, text.length);
        System.arraycopy(text, 0, answer, 8, text.length);
        out.write(answer);
        return false;
    }

    private void say(int id, int number) throws IOException {
        byte[] answer = new byte[8];
        AdbPacket.put(answer, 0, id);
        AdbPacket.put(answer, 4, number);
        out.write(answer);
    }

    private static void put(byte[] to, int at, long value) {
        AdbPacket.put(to, at, (int) value);
        AdbPacket.put(to, at + 4, (int) (value >>> 32));
    }

    private static int id(String word) { return AdbPacket.word(word.getBytes(StandardCharsets.US_ASCII), 0); }
}
