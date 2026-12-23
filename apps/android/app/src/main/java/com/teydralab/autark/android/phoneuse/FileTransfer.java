// File protocol v1. One sequential, bounded stream per ID, bound to the authenticated channel that opened it.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.*;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.security.*;
import java.util.*;
import java.util.function.BooleanSupplier;
import java.util.function.LongSupplier;

final class FileTransfer {
    static final int CHUNK = 384 * 1024, PAGE = 100;
    static final long MAX_BYTES = 8L * 1024 * 1024 * 1024, IDLE_MS = 120_000;
    static final class Refused extends IOException {
        private static final long serialVersionUID = 1L;
        final String code;
        Refused(String code, String message) { super(message); this.code = code; }
    }
    private final Map<String, Stream> active = new HashMap<>();
    private final LongSupplier now;
    /** A pushed file that just landed in shared storage (6A1: SharedFiles has Android's media scan list it in the gallery). */
    private final java.util.function.Consumer<Path> landed;
    FileTransfer(LongSupplier now) { this(now, file -> {}); }
    FileTransfer(LongSupplier now, java.util.function.Consumer<Path> landed) { this.now = now; this.landed = landed; }

    private static final class Stream {
        Object peer;
        boolean resumable;
        BooleanSupplier connected;
        Path file, part;
        RandomAccessFile io;
        MessageDigest hash = sha256();
        long offset, size, modified, deadline;
        void close(boolean discard) {
            if (io != null) try { io.close(); } catch (IOException ignored) {}
            if ((discard || !resumable) && part != null) try { Files.deleteIfExists(part); } catch (IOException ignored) {}
        }
    }

    /** Whether a copy is under way: only then is there something to sweep. */
    synchronized boolean open() { return !active.isEmpty(); }

    synchronized void sweep() {
        active.values().removeIf(t -> {
            if (t.connected.getAsBoolean() && now.getAsLong() < t.deadline) return false;
            t.close(false);
            return true;
        });
    }

    synchronized void clear(boolean discard) {
        for (Stream t : active.values()) t.close(discard);
        active.clear();
    }

    synchronized Object call(Object peer, Map<String, Object> args, Path storage, Path staging,
                             BooleanSupplier allowed, BooleanSupplier connected) throws IOException {
        requireAccess(allowed);
        sweep();
        String action = str(args, "action");
        if ("list".equals(action)) {
            Object page = list(resolve(storage, str(args, "path")), str(args, "after"));
            requireAccess(allowed);
            return page;
        }
        String id = str(args, "id");
        if (id == null || !id.matches("[0-9a-f]{32}")) throw bad("Invalid transfer id.");
        if ("pull".equals(action) || "push".equals(action)) {
            if (active.containsKey(id) || active.size() >= 4) throw new Refused("conflict", "Another file transfer is still open. Try again shortly.");
            return begin(peer, args, storage, staging, action, id, allowed, connected);
        }
        Stream t = active.get(id);
        if (t == null || peer != t.peer) throw new Refused("not_found", "File transfer is closed. Start the copy again.");
        try {
            t.deadline = now.getAsLong() + IDLE_MS;
            if ("abort".equals(action) || "pause".equals(action)) { drop(id, "abort".equals(action)); return Json.map(); }
            if (number(args, "offset") != t.offset) throw bad("Unexpected chunk offset.");
            if ("chunk".equals(action)) return chunk(t, args, allowed);
            if ("finish".equals(action)) {
                if (t.offset != t.size) throw bad("Transfer is incomplete.");
                String hash = hex(t.hash.digest());
                if (t.part == null) {
                    if (Files.size(t.file) != t.size || Files.getLastModifiedTime(t.file).toMillis() != t.modified)
                        throw new Refused("conflict", "The source file changed during the copy.");
                    requireAccess(allowed);
                } else {
                    if (!hash.equals(str(args, "sha256"))) throw new Refused("conflict", "SHA-256 did not match; the phone saved nothing.");
                    t.io.getFD().sync();
                    t.io.close();
                    requireAccess(allowed);
                    Files.move(t.part, t.file); // no REPLACE_EXISTING
                    try { landed.accept(t.file); } catch (RuntimeException ignored) { /* the copy stands; only the gallery listing waits */ }
                }
                drop(id, true);
                return Json.map("bytes", t.size, "sha256", hash);
            }
            throw bad("Unknown file operation. Update Autark on both devices.");
        } catch (IOException | RuntimeException error) { drop(id, connected.getAsBoolean()); throw error; }
    }

    private Object begin(Object peer, Map<String, Object> args, Path storage, Path staging, String action,
                         String id, BooleanSupplier allowed, BooleanSupplier connected) throws IOException {
        Stream t = new Stream();
        t.peer = peer; t.connected = connected;
        t.file = resolve(storage, str(args, "path"));
        if (t.file.equals(storage.toRealPath())) throw bad("Name a file inside shared storage.");
        t.deadline = now.getAsLong() + IDLE_MS;
        try {
            if ("pull".equals(action)) {
                if (!Files.isRegularFile(t.file, LinkOption.NOFOLLOW_LINKS)) throw new Refused("not_found", "No regular file at that path.");
                t.size = Files.size(t.file);
                t.modified = Files.getLastModifiedTime(t.file).toMillis();
                checkSize(t.size);
                requireAccess(allowed);
                t.io = new RandomAccessFile(t.file.toFile(), "r");
                t.offset = args.containsKey("offset") ? number(args, "offset") : 0;
                checkOffset(t.offset, t.size);
                hashPrefix(t, allowed);
            } else {
                t.size = number(args, "size");
                checkSize(t.size);
                if (!Files.isDirectory(t.file.getParent())) throw new Refused("not_found", "The destination folder does not exist.");
                if (Files.exists(t.file, LinkOption.NOFOLLOW_LINKS)) throw new FileAlreadyExistsException("destination");
                if (staging == null) throw new Refused("unavailable", "Shared storage is not mounted.");
                requireAccess(allowed);
                Files.createDirectories(staging);
                String resume = str(args, "resume");
                if (resume != null && !resume.matches("[0-9a-f]{64}")) throw bad("Invalid copy key.");
                t.resumable = resume != null;
                t.part = resume == null ? Files.createTempFile(staging, "part-", ".part") : staging.resolve(resume + ".part");
                for (Stream other : active.values()) {
                    if (t.part.equals(other.part)) { t.part = null; throw new Refused("conflict", "This copy is already open. Try again shortly."); }
                }
                if (Files.exists(t.part, LinkOption.NOFOLLOW_LINKS) && !Files.isRegularFile(t.part, LinkOption.NOFOLLOW_LINKS)) {
                    t.part = null; throw new Refused("forbidden", "That partial file is not a regular file.");
                }
                t.io = new RandomAccessFile(t.part.toFile(), "rw");
                long present = t.io.length();
                t.offset = present == t.size ? present : present / CHUNK * CHUNK;
                checkOffset(t.offset, t.size);
                t.io.setLength(t.offset);
                hashPrefix(t, allowed);
            }
        } catch (IOException | RuntimeException error) { t.close(connected.getAsBoolean()); throw error; }
        active.put(id, t);
        return Json.map("size", t.size, "offset", t.offset);
    }

    private static void checkOffset(long offset, long size) throws Refused {
        if (offset < 0 || offset > size || (offset != size && offset % CHUNK != 0))
            throw new Refused("conflict", "The partial file does not match the source size. Restart the copy.");
    }

    private static void hashPrefix(Stream t, BooleanSupplier allowed) throws IOException {
        byte[] bytes = new byte[CHUNK];
        long left = t.offset;
        while (left > 0) {
            requireAccess(allowed);
            int length = (int) Math.min(bytes.length, left);
            t.io.readFully(bytes, 0, length);
            t.hash.update(bytes, 0, length);
            left -= length;
        }
    }

    private Object chunk(Stream t, Map<String, Object> args, BooleanSupplier allowed) throws IOException {
        int length = (int) Math.min(CHUNK, t.size - t.offset);
        if (length <= 0) throw bad("No more bytes are expected.");
        byte[] bytes;
        if (t.part == null) {
            bytes = new byte[length];
            t.io.readFully(bytes);
            requireAccess(allowed);
        } else {
            String encoded = str(args, "data");
            if (encoded == null || encoded.length() != ((length + 2) / 3) * 4) throw bad("Incorrect chunk size.");
            try { bytes = Base64.getDecoder().decode(encoded); }
            catch (IllegalArgumentException error) { throw bad("Invalid base64 chunk."); }
            if (bytes.length != length) throw bad("Incorrect chunk size.");
            requireAccess(allowed);
            t.io.write(bytes);
        }
        t.hash.update(bytes);
        t.offset += length;
        return t.part == null ? Json.map("data", Base64.getEncoder().encodeToString(bytes), "offset", t.offset)
                             : Json.map("offset", t.offset);
    }

    private static Object list(Path dir, String after) throws IOException {
        if (!Files.isDirectory(dir)) throw new Refused("not_found", "No folder at that path.");
        TreeMap<String, Path> page = new TreeMap<>();
        try (DirectoryStream<Path> entries = Files.newDirectoryStream(dir)) {
            for (Path entry : entries) {
                String name = entry.getFileName().toString();
                if (Files.isSymbolicLink(entry) || (after != null && name.compareTo(after) <= 0)
                    || (dir.getFileName() != null && "Android".equalsIgnoreCase(dir.getFileName().toString()) && privateDir(name))) continue;
                page.put(name, entry);
                if (page.size() > PAGE + 1) page.pollLastEntry();
            }
        }
        String next = null;
        if (page.size() > PAGE) { page.pollLastEntry(); next = page.lastKey(); }
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map.Entry<String, Path> entry : page.entrySet()) {
            try {
                BasicFileAttributes info = Files.readAttributes(entry.getValue(), BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
                if (info.isRegularFile() || info.isDirectory()) rows.add(Json.map("name", entry.getKey(),
                    "size", info.isDirectory() ? 0L : info.size(), "modified", info.lastModifiedTime().toMillis(), "isDir", info.isDirectory()));
            } catch (NoSuchFileException vanished) { /* folder changed during listing */ }
        }
        return Json.map("entries", rows, "next", next);
    }

    static Path resolve(Path storage, String name) throws IOException {
        if (name == null || name.length() > 1024 || name.startsWith("/") || name.contains("\\") || name.contains("\0"))
            throw bad("Use a path relative to the phone's shared storage, like DCIM/Camera.");
        Path root = storage.toRealPath(), result = root;
        if (name.isEmpty() || ".".equals(name)) return root;
        String[] parts = name.split("/", -1);
        if (parts.length >= 2 && "Android".equalsIgnoreCase(parts[0]) && privateDir(parts[1]))
            throw new Refused("forbidden", "That folder belongs to apps and is not shared.");
        for (String part : parts) {
            if (part.isEmpty() || ".".equals(part) || "..".equals(part)) throw bad("Use a clean path relative to shared storage.");
            result = result.resolve(part);
            if (Files.isSymbolicLink(result)) throw new Refused("forbidden", "File sharing does not follow links.");
        }
        return result;
    }

    private static boolean privateDir(String name) { return "data".equalsIgnoreCase(name) || "obb".equalsIgnoreCase(name); }
    private void drop(String id, boolean discard) { Stream t = active.remove(id); if (t != null) t.close(discard); }
    private static void requireAccess(BooleanSupplier allowed) throws Refused {
        if (!allowed.getAsBoolean()) throw new Refused("off", "Files are off. Ask the person to approve Shared files in Autark on this phone.");
    }
    private static Refused bad(String text) { return new Refused("bad_request", text); }
    private static String str(Map<String, Object> args, String key) {
        Object value = args.get(key);
        return value instanceof String ? (String) value : null;
    }
    private static long number(Map<String, Object> args, String key) throws Refused {
        Object value = args.get(key);
        if (!(value instanceof Number) || ((Number) value).longValue() != ((Number) value).doubleValue()) throw bad("Expected an integer for " + key + ".");
        return ((Number) value).longValue();
    }
    private static void checkSize(long size) throws Refused {
        if (size < 0 || size > MAX_BYTES) throw bad("Files must be at most 8 GiB.");
    }
    private static MessageDigest sha256() {
        try { return MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException impossible) { throw new AssertionError(impossible); }
    }
    private static String hex(byte[] bytes) {
        StringBuilder text = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) { int n = b & 255; text.append(Character.forDigit(n >>> 4, 16)).append(Character.forDigit(n & 15, 16)); }
        return text.toString();
    }
}
