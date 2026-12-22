// The steps of a synced folder in shared storage, asked by the linked PC that keeps it in step (desktop: devices/folders/
// phone-source.ts). No content is ever lost, whatever happens in between: a file is moved only when it is exactly what was
// expected, it goes aside into .autark-sync instead of being overwritten or deleted, and a new one is put only where nothing is.
// For good goes only what lies in .autark-sync itself: unfinished parts and the oldest days of the trash.
// Owns: these steps below one folder. Never: decides which version is right, follows a link, or asks for the permission (SharedFiles).
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.FileTime;
import java.security.*;
import java.text.Normalizer;
import java.util.*;
import java.util.function.BooleanSupplier;

final class FolderFiles {
    private static final String OWN = ".autark-sync";
    /** Room that stays free. */
    private static final long SPARE = 256L * 1024 * 1024;
    /** A file changed this shortly ago is hashed again: its time may not move with the next change. */
    private static final long FRESH_MS = 3_000;
    /** About the most characters of one listing's answer. */
    private static final int PAGE = 300_000;
    private static final int MAX_PATH = 1_000;
    private static final String ATTRIBUTES = "size,lastModifiedTime,isRegularFile,isDirectory,isSymbolicLink";
    private static final boolean UNIX = FileSystems.getDefault().supportedFileAttributeViews().contains("unix");
    /** One step at a time, also when a link ended in the middle of one and the next link asks already. */
    private static final Object TURN = new Object();

    /** Why a path cannot take the file; `code` names the sentence in source.ts WHY. */
    private static final class Problem extends IOException {
        private static final long serialVersionUID = 1L;
        final String code;
        Problem(String code) { super(code); this.code = code; }
    }

    private static final class Info {
        char kind;
        long size, at, changed;
        boolean same(Info other) { return other != null && kind == other.kind && size == other.size && at == other.at; }
        boolean untouched(Info other) { return same(other) && changed == other.changed; }
        List<Object> entry() { return Arrays.asList(size, at, changed); }
    }

    private final Path storage, root;
    private final String place;
    private final Map<String, Object> args;

    private FolderFiles(Map<String, Object> args, Path storage) throws IOException {
        this.args = args;
        this.storage = storage;
        place = text("path");
        root = FileTransfer.resolve(storage, place);
        if (root.equals(storage.toRealPath())) throw bad("Name a folder inside the phone's shared storage, like DCIM/Camera, not all of it.");
        for (String part : place.split("/")) if (part.equalsIgnoreCase(OWN)) throw bad("That folder belongs to a synced folder.");
        if (place.split("/")[0].equalsIgnoreCase("Android")) throw new FileTransfer.Refused("forbidden", "The folder Android belongs to apps and cannot be synced.");
    }

    static Object call(Map<String, Object> args, Path storage, BooleanSupplier allowed) throws IOException {
        synchronized (TURN) {
            if (!allowed.getAsBoolean()) throw new FileTransfer.Refused("off", "The phone link closed, or synced folders were turned off on the phone.");
            return new FolderFiles(args, storage).run();
        }
    }

    private Object run() throws IOException {
        switch (String.valueOf(Json.str(args, "do"))) {
            case "root": return root(Boolean.TRUE.equals(args.get("make")));
            case "mark": return mark();
            case "setMark": return setMark(text("text"));
            case "list": return list(strings("dirs"), (int) number("at"), Json.str(args, "after"));
            case "state": return state();
            case "kinds": return kinds(strings("paths"));
            case "hash": return hash(text("rel"));
            case "read": return read(text("rel"), number("offset"));
            case "put": return put(text("rel"), text("expect"), text("sha"), number("at"), text("aside"), Json.str(args, "from"));
            case "back": return back(text("rel"), text("aside"), text("sha"));
            case "held": return held(text("sha"), number("size"));
            case "append": return append(text("sha"), number("offset"), text("data"));
            case "whole": return Json.map("whole", whole(text("sha")));
            case "copy": return copy(text("rel"), text("sha"));
            case "drop": return drop(strings("paths"));
            default: throw bad("Unknown step of a synced folder. Update Autark on both devices.");
        }
    }

    /** The place for a folder: looked at, and made with `make` when only it is missing. */
    private Object root(boolean make) throws IOException {
        Info there = look(root);
        if (there != null && there.kind != 'd') throw bad(place + " is a file.");
        if (there == null && !Files.isDirectory(root.getParent())) throw bad("The folder " + place + " would lie in does not exist on the phone.");
        if (there == null && make) Files.createDirectories(root);
        return Json.map("path", place);
    }

    private Object mark() throws IOException {
        Info there = look(root);
        if (there == null || there.kind != 'd') return Json.map("there", false);
        Path mark = own("mark");
        return look(mark) == null ? Json.map("there", true) : Json.map("there", true, "text", new String(Files.readAllBytes(mark), StandardCharsets.UTF_8));
    }

    private Object setMark(String text) throws IOException {
        if (look(root) == null) throw new NoSuchFileException(place);
        Files.createDirectories(own("parts"));
        Path fresh = own("mark.new");
        Files.write(fresh, text.getBytes(StandardCharsets.UTF_8));
        sync(fresh);
        Files.move(fresh, own("mark"), StandardCopyOption.ATOMIC_MOVE);
        return Json.map();
    }

    /** The entries of the folders `dirs` from the one at `at` on, after the name `after`; at: where the next page begins. */
    private Object list(List<String> dirs, int at, String after) {
        List<Object> rows = new ArrayList<>(), unread = new ArrayList<>();
        int room = PAGE;
        for (; at < dirs.size(); at++, after = null) {
            TreeSet<String> names = new TreeSet<>();
            Path dir;
            try {
                dir = dirs.get(at).isEmpty() ? root : inside(dirs.get(at));
                for (String name : names(dir)) if (after == null || name.compareTo(after) > 0) names.add(name);
            } catch (IOException | RuntimeException error) { unread.add(at); continue; }
            for (String name : names) {
                if (room <= 0) return Json.map("rows", rows, "unread", unread, "at", at, "after", after);
                after = name;
                Info info;
                try { info = look(dir.resolve(name)); } catch (IOException | RuntimeException error) { info = new Info(); info.kind = 'o'; }
                if (info == null) continue; // gone since
                rows.add(Arrays.asList(at, name, String.valueOf(info.kind), info.size, info.at, info.changed));
                room -= name.length() + 60;
            }
        }
        return Json.map("rows", rows, "unread", unread);
    }

    /** One short sum of all that lies in the folder: the same as the last time, so nothing changed and no list need travel. */
    private Object state() {
        MessageDigest sum = hasher();
        sum(root, sum);
        return Json.map("state", hex(sum.digest()));
    }

    private void sum(Path dir, MessageDigest into) {
        List<String> names;
        try { names = names(dir); } catch (IOException | RuntimeException error) { into.update((byte) 1); return; }
        Collections.sort(names);
        for (String name : names) {
            if (dir.equals(root) && name.equals(OWN)) continue;
            Info info;
            try { info = look(dir.resolve(name)); } catch (IOException | RuntimeException error) { info = null; }
            into.update((name + '/' + (info == null ? "?" : info.kind + " " + info.size + ' ' + info.at + ' ' + info.changed) + '/').getBytes(StandardCharsets.UTF_8));
            if (info != null && info.kind == 'd') { sum(dir.resolve(name), into); into.update((byte) 0); }
        }
    }

    private Object kinds(List<String> paths) throws IOException {
        List<Object> kinds = new ArrayList<>();
        for (String path : paths) { Info info = look(own(path)); kinds.add(info == null ? "" : String.valueOf(info.kind)); }
        return Json.map("kinds", kinds);
    }

    private Object hash(String rel) throws IOException {
        Path file = found(rel);
        if (file == null) return Json.map();
        Info before = look(file);
        String sha = sha256(file);
        Info after = look(file);
        if (before == null || !before.untouched(after)) return Json.map();
        return Json.map("sha", sha, "entry", after.entry(), "fresh", Math.abs(System.currentTimeMillis() - after.at) < FRESH_MS);
    }

    private Object read(String rel, long offset) throws IOException {
        Path file = found(rel);
        if (file == null || offset < 0) return Json.map();
        try (FileChannel in = FileChannel.open(file, StandardOpenOption.READ)) {
            long size = in.size();
            ByteBuffer bytes = ByteBuffer.allocate((int) Math.max(0, Math.min(FileTransfer.CHUNK, size - offset)));
            while (bytes.hasRemaining() && in.read(bytes, offset + bytes.position()) > 0) { /* on */ }
            return Json.map("data", Base64.getEncoder().encodeToString(Arrays.copyOf(bytes.array(), bytes.position())), "size", size);
        }
    }

    /** Puts `sha` ("" = nothing) where exactly `expect` ("" = nothing) is now; what was there goes to `aside`. `from`: the content was set aside there a moment ago (a rename) and moves on. An answer without done: nothing moved. */
    private Object put(String rel, String expect, String sha, long at, String aside, String from) throws IOException {
        try {
            Path target = spot(rel, !sha.isEmpty(), true);
            if (target == null) return Json.map();
            Info before = look(target);
            if (before != null && before.kind != 'f') throw new Problem("blocked");
            if ((before == null) != expect.isEmpty()) return Json.map();
            if (before != null && (!sha256(target).equals(expect) || !before.untouched(look(target)))) return Json.map();
            Path part = sha.isEmpty() ? null : from == null ? part(sha) : away(from), away = before == null ? null : away(aside);
            if (part != null && from != null) {
                Info there = look(part);
                if (there == null || there.kind != 'f' || !sha256(part).equals(sha)) return Json.map("gone", true);
            }
            if (part != null) {
                try { Files.setLastModifiedTime(part, FileTime.fromMillis(at)); } catch (IOException ignored) { /* older phones keep their own time */ }
                if (from == null) sync(part); // what only moves is on the storage already
            }
            if (away != null) {
                Files.createDirectories(away.getParent());
                Files.move(target, away, StandardCopyOption.ATOMIC_MOVE);
            }
            Info made = null;
            try {
                if (away != null && !before.same(look(away))) throw new FileAlreadyExistsException(rel); // it changed in that moment
                if (part != null) { made = look(part); moveNew(part, target); }
            } catch (IOException | RuntimeException error) {
                if (away != null) try { moveNew(away, target); } catch (FileAlreadyExistsException both) { /* a new file came in between: both stay */ }
                throw error;
            }
            if (part == null) {
                for (Path dir = target.getParent(); !dir.equals(root); dir = dir.getParent()) try { Files.delete(dir); } catch (IOException full) { break; } // only empty ones go
                return Json.map("done", true);
            }
            Info now = look(target);
            return now != null && now.same(made) ? Json.map("done", true, "entry", now.entry()) : Json.map("done", true); // changed since: look again
        } catch (Problem problem) { return Json.map("problem", problem.code);
        } catch (FileAlreadyExistsException | NoSuchFileException changed) { return Json.map();
        } catch (AccessDeniedException used) { return Json.map("later", true); }
    }

    /** After a put that broke off: `aside` returns to `rel` when nothing is there and it is the content `sha`. */
    private Object back(String rel, String aside, String sha) throws IOException {
        Path target = spot(rel, true, true), away = away(aside);
        Info there = look(away);
        if (look(target) == null && there != null && there.kind == 'f' && sha256(away).equals(sha)) moveNew(away, target);
        return Json.map();
    }

    private Object held(String sha, long size) throws IOException {
        Info part = look(part(sha));
        long here = part == null ? 0 : part.size;
        return root.toFile().getUsableSpace() < size - here + SPARE ? Json.map("full", true) : Json.map("held", here);
    }

    private Object append(String sha, long offset, String data) throws IOException {
        Files.createDirectories(own("parts"));
        Path part = part(sha);
        Info here = look(part);
        if ((here == null ? 0 : here.size) != offset) throw new FileTransfer.Refused("conflict", "The part is at another place.");
        Files.write(part, Base64.getDecoder().decode(data), StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        return Json.map();
    }

    /** Whether the arrived content is whole; a wrong one is thrown away. */
    private boolean whole(String sha) throws IOException {
        Path part = part(sha);
        if (look(part) != null && sha256(part).equals(sha)) return true;
        Files.deleteIfExists(part);
        return false;
    }

    private Object copy(String rel, String sha) throws IOException {
        Path file = found(rel);
        if (file == null) return Json.map("whole", false);
        Files.createDirectories(own("parts"));
        Files.copy(file, part(sha), StandardCopyOption.REPLACE_EXISTING);
        return Json.map("whole", whole(sha));
    }

    private Object drop(List<String> paths) throws IOException {
        for (String path : paths) {
            if (!path.matches("parts/[^/]+|trash/\\d{6}-[^/]+")) throw bad("Only parts and days of the trash go for good.");
            remove(own(path));
        }
        return Json.map();
    }

    private static void remove(Path path) throws IOException {
        Info info = look(path);
        if (info == null) return;
        if (info.kind == 'd') for (String name : names(path)) remove(path.resolve(name));
        Files.deleteIfExists(path);
    }

    // ---------------------------------------------------------------- paths

    /** A clean path below the root: no "..", no link on the way, nothing of other apps. */
    private Path inside(String path) throws IOException {
        if (place.length() + path.length() > MAX_PATH) throw new Problem("long");
        return FileTransfer.resolve(storage, place + "/" + path);
    }
    private Path own(String path) throws IOException { return inside(OWN + "/" + path); }
    private Path away(String aside) throws IOException {
        if (!aside.matches("(?s)(trash/\\d{6}-[^/]+|replaced)/.+")) throw bad("That is no place to set a file aside.");
        return own(aside);
    }
    private Path part(String sha) throws IOException {
        if (!sha.matches("[0-9a-f]{64}")) throw bad("Invalid content.");
        return own("parts/" + sha);
    }

    /** Where `rel` lies; null: a folder on the way is not there (`make`: it is made). `strict`: refuses a name that is there in other letters. */
    private Path spot(String rel, boolean make, boolean strict) throws IOException {
        inside(rel);
        String[] parts = rel.split("/");
        if (parts[0].equalsIgnoreCase(OWN)) throw new Problem("name");
        Path dir = root;
        for (int i = 0; i < parts.length - 1; i++) {
            dir = dir.resolve(named(dir, parts[i], strict));
            Info info = look(dir);
            if (info == null && !make) return null;
            if (info == null) Files.createDirectory(dir);
            else if (info.kind != 'd') throw new Problem("blocked");
        }
        return dir.resolve(named(dir, parts[parts.length - 1], strict));
    }

    /** The regular file at `rel`, or null. */
    private Path found(String rel) throws IOException {
        try {
            Path file = spot(rel, false, false);
            Info info = file == null ? null : look(file);
            return info != null && info.kind == 'f' ? file : null;
        } catch (Problem none) { return null; }
    }

    /** The name an entry of `dir` really has: storage takes "docs" for "Docs", and é has two spellings. */
    private static String named(Path dir, String name, boolean strict) throws IOException {
        boolean there = look(dir.resolve(name)) != null;
        if (there ? !strict : name.chars().allMatch(letter -> letter < 128)) return name;
        if (look(dir) == null) return name;
        String like = null;
        for (String other : names(dir)) {
            if (other.equals(name)) return name;
            if (Normalizer.normalize(other, Normalizer.Form.NFC).equals(name)) like = other;
        }
        if (like == null && there) throw new Problem("clash");
        return like == null ? name : like;
    }

    private static List<String> names(Path dir) throws IOException {
        List<String> names = new ArrayList<>();
        try (DirectoryStream<Path> entries = Files.newDirectoryStream(dir)) {
            for (Path entry : entries) names.add(entry.getFileName().toString());
        } catch (DirectoryIteratorException broken) { throw broken.getCause(); }
        return names;
    }

    /** What is at `path`, never what a link points to; null: nothing. Throws when that cannot be told. */
    private static Info look(Path path) throws IOException {
        Map<String, Object> found;
        try { found = Files.readAttributes(path, UNIX ? "unix:ctime," + ATTRIBUTES : ATTRIBUTES, LinkOption.NOFOLLOW_LINKS);
        } catch (NoSuchFileException none) { return null;
        } catch (FileSystemException error) {
            Path above = path.getParent();
            if (above != null && Files.isRegularFile(above, LinkOption.NOFOLLOW_LINKS)) return null; // a file where a folder would be
            throw error;
        }
        Info info = new Info();
        info.kind = Boolean.TRUE.equals(found.get("isSymbolicLink")) ? 'l' : Boolean.TRUE.equals(found.get("isDirectory")) ? 'd' : Boolean.TRUE.equals(found.get("isRegularFile")) ? 'f' : 'o';
        info.size = info.kind == 'f' ? ((Number) found.get("size")).longValue() : 0;
        info.at = ((FileTime) found.get("lastModifiedTime")).toMillis();
        info.changed = UNIX ? ((FileTime) found.get("ctime")).toMillis() : 0;
        return info;
    }

    /** Moves only where nothing is; shared storage has no hard links that would do both in one step. */
    private static void moveNew(Path from, Path to) throws IOException {
        if (look(to) != null) throw new FileAlreadyExistsException(to.toString());
        Files.move(from, to);
    }

    private static void sync(Path file) throws IOException {
        try (FileChannel channel = FileChannel.open(file, StandardOpenOption.WRITE)) { channel.force(true); }
    }

    private static String sha256(Path file) throws IOException {
        MessageDigest hash = hasher();
        byte[] bytes = new byte[256 * 1024];
        try (InputStream in = Files.newInputStream(file)) {
            for (int n; (n = in.read(bytes)) > 0;) hash.update(bytes, 0, n);
        }
        return hex(hash.digest());
    }

    private static MessageDigest hasher() {
        try { return MessageDigest.getInstance("SHA-256"); } catch (NoSuchAlgorithmException impossible) { throw new AssertionError(impossible); }
    }

    private static String hex(byte[] bytes) {
        StringBuilder text = new StringBuilder(64);
        for (byte b : bytes) text.append(Character.forDigit((b >> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
        return text.toString();
    }

    // ---------------------------------------------------------------- arguments

    private static FileTransfer.Refused bad(String text) { return new FileTransfer.Refused("bad_request", text); }
    private String text(String key) throws FileTransfer.Refused {
        Object value = args.get(key);
        if (!(value instanceof String)) throw bad("Expected " + key + ".");
        return (String) value;
    }
    private long number(String key) throws FileTransfer.Refused {
        Object value = args.get(key);
        if (!(value instanceof Number)) throw bad("Expected a number for " + key + ".");
        return ((Number) value).longValue();
    }
    private List<String> strings(String key) throws FileTransfer.Refused {
        if (!(args.get(key) instanceof List)) throw bad("Expected " + key + ".");
        List<String> out = new ArrayList<>();
        for (Object value : (List<?>) args.get(key)) { if (!(value instanceof String)) throw bad("Expected " + key + "."); out.add((String) value); }
        return out;
    }
}
