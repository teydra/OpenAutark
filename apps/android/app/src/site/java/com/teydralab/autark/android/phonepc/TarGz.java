package com.teydralab.autark.android.phonepc;

import java.io.EOFException;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPInputStream;

/**
 * Reads a .tar.gz entry by entry. Android's own tar command leaves out symbolic links on some versions and refuses some flags,
 * and the Linux base is mostly links, so this reads the format itself.
 * Owns: headers (ustar, pax paths, GNU long names), the checksum, and the guard: no entry leaves the folder it is unpacked into.
 * Never: writes a file – the Sink does – or creates devices and pipes (an app may not, and /dev is the phone's own).
 */
final class TarGz {
    /** Where the entries go. Paths are relative, without "." or "..", and never empty. */
    interface Sink {
        void directory(String path, int mode) throws IOException;
        void file(String path, int mode, long size, InputStream content) throws IOException;
        void symlink(String path, String target) throws IOException;
        /** A second name for a file that came before in the same archive. */
        void sameFile(String path, String earlier) throws IOException;
    }

    private static final int BLOCK = 512;
    private static final int LONGEST_NAME = 64 * 1024;

    static void read(InputStream gz, Sink sink) throws IOException {
        InputStream in = new GZIPInputStream(gz, 64 * 1024);
        byte[] header = new byte[BLOCK];
        Map<String, String> pax = new HashMap<>();
        while (true) {
            fill(in, header);
            if (empty(header)) return; // the end is marked by zero blocks
            checkSum(header);
            long size = octal(header, 124, 12);
            if (size < 0) throw new IOException("bad size");
            char type = (char) (header[156] & 0xff);
            if (type == 'x' || type == 'L' || type == 'K' || type == 'g') {
                if (size > LONGEST_NAME) throw new IOException("name record too long");
                byte[] body = new byte[(int) size];
                fill(in, body);
                skip(in, padding(size));
                if (type == 'x') pax.putAll(records(body));
                else if (type == 'L') pax.put("path", text(body, 0, body.length));
                else if (type == 'K') pax.put("linkpath", text(body, 0, body.length));
                continue;
            }
            String prefix = text(header, 345, 155);
            String name = pax.containsKey("path") ? pax.get("path") : (prefix.isEmpty() || !text(header, 257, 5).equals("ustar") ? "" : prefix + "/") + text(header, 0, 100);
            String target = pax.containsKey("linkpath") ? pax.get("linkpath") : text(header, 157, 100);
            if (pax.containsKey("size")) size = decimal(pax.get("size"));
            pax.clear();
            int mode = (int) octal(header, 100, 8) & 0777;
            String path = safe(name);
            Part content = new Part(in, size);
            if (path.isEmpty()) { /* the folder itself */ }
            else if (type == '0' || type == 0 || type == '7') sink.file(path, mode, size, content);
            else if (type == '5') sink.directory(path, mode);
            else if (type == '2') sink.symlink(path, target);
            else if (type == '1') sink.sameFile(path, safe(target));
            content.drain();
            skip(in, padding(size));
        }
    }

    /** The path inside the folder: no leading "/" or "./", no ".." anywhere. */
    static String safe(String name) throws IOException {
        List<String> parts = new ArrayList<>();
        for (String part : name.split("/")) {
            if (part.isEmpty() || part.equals(".")) continue;
            if (part.equals("..") || part.indexOf('\0') >= 0) throw new IOException("path leaves the folder: " + name);
            parts.add(part);
        }
        return String.join("/", parts);
    }

    private static Map<String, String> records(byte[] body) throws IOException {
        Map<String, String> found = new HashMap<>();
        int at = 0;
        while (at < body.length) {
            int space = at;
            while (space < body.length && body[space] != ' ') space++;
            int length;
            try { length = Integer.parseInt(new String(body, at, space - at, StandardCharsets.US_ASCII)); }
            catch (NumberFormatException e) { throw new IOException("bad pax record"); }
            if (length <= space - at + 1 || at + length > body.length) throw new IOException("bad pax record");
            String record = new String(body, space + 1, length - (space - at) - 2, StandardCharsets.UTF_8);
            int equals = record.indexOf('=');
            if (equals > 0) found.put(record.substring(0, equals), record.substring(equals + 1));
            at += length;
        }
        return found;
    }

    private static void checkSum(byte[] header) throws IOException {
        long sum = 0;
        for (int i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? ' ' : header[i] & 0xff;
        if (sum != octal(header, 148, 8)) throw new IOException("not a tar header");
    }

    private static long octal(byte[] from, int at, int length) throws IOException {
        if ((from[at] & 0x80) != 0) { // GNU's binary form for sizes above 8 GB
            long value = from[at] & 0x7f;
            for (int i = at + 1; i < at + length; i++) value = value << 8 | from[i] & 0xff;
            return value;
        }
        String digits = text(from, at, length).trim();
        try { return digits.isEmpty() ? 0 : Long.parseLong(digits, 8); }
        catch (NumberFormatException e) { throw new IOException("bad number in a tar header"); }
    }

    /** A pax size: digits only, because a negative one would read as "nothing left" and take the entries out of step. */
    private static long decimal(String digits) throws IOException {
        if (!digits.matches("[0-9]{1,18}")) throw new IOException("bad size");
        return Long.parseLong(digits);
    }

    private static String text(byte[] from, int at, int length) {
        int end = at;
        while (end < at + length && from[end] != 0) end++;
        return new String(from, at, end - at, StandardCharsets.UTF_8);
    }

    private static boolean empty(byte[] block) { for (byte b : block) if (b != 0) return false; return true; }
    private static long padding(long size) { return (BLOCK - size % BLOCK) % BLOCK; }

    private static void fill(InputStream in, byte[] into) throws IOException {
        for (int at = 0; at < into.length;) {
            int read = in.read(into, at, into.length - at);
            if (read < 0) throw new EOFException("the archive ends too early");
            at += read;
        }
    }

    private static void skip(InputStream in, long count) throws IOException {
        byte[] waste = new byte[8192];
        while (count > 0) {
            int read = in.read(waste, 0, (int) Math.min(waste.length, count));
            if (read < 0) throw new EOFException("the archive ends too early");
            count -= read;
        }
    }

    /** One entry's bytes; the sink may read fewer, never more. */
    private static final class Part extends FilterInputStream {
        private long left;
        Part(InputStream in, long size) { super(in); left = size; }
        @Override public int read() throws IOException { byte[] one = new byte[1]; int read = read(one, 0, 1); return read < 0 ? -1 : one[0] & 0xff; }
        @Override public int read(byte[] into, int at, int length) throws IOException {
            if (left == 0) return -1;
            int read = in.read(into, at, (int) Math.min(length, left));
            if (read < 0) throw new EOFException("the archive ends too early");
            left -= read;
            return read;
        }
        @Override public long skip(long count) throws IOException { long want = Math.min(count, left); TarGz.skip(in, want); left -= want; return want; }
        @Override public int available() { return 0; }
        @Override public boolean markSupported() { return false; }
        @Override public void close() { /* the archive goes on */ }
        void drain() throws IOException { TarGz.skip(in, left); left = 0; }
    }

    private TarGz() { }
}
