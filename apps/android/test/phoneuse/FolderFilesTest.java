package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** The steps of a synced folder on the phone: nothing is overwritten, what goes is set aside, and nothing outside the folder is reached. */
public final class FolderFilesTest {
    private static Path storage;
    private static final AtomicBoolean allowed = new AtomicBoolean(true);
    private static void test(boolean ok) { if (!ok) throw new AssertionError(); }
    private interface Call { Object run() throws Exception; }
    private static void expects(String code, Call call) throws Exception {
        try { call.run(); } catch (FileTransfer.Refused error) { if (!code.equals(error.code)) throw error; return; }
        throw new AssertionError("Expected " + code);
    }
    private static Map<?, ?> step(String what, Object... args) throws Exception { return at("Notes", what, args); }
    private static Map<?, ?> at(String folder, String what, Object... args) throws Exception {
        Map<String, Object> all = Json.map(args);
        all.put("action", "folder"); all.put("do", what); all.put("path", folder);
        return (Map<?, ?>) FolderFiles.call(all, storage, allowed::get);
    }
    private static String sha(String text) throws Exception {
        StringBuilder out = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8))) out.append(String.format("%02x", b));
        return out.toString();
    }
    private static String read(Path file) throws Exception { return new String(Files.readAllBytes(file), StandardCharsets.UTF_8); }
    private static void write(Path file, String text) throws Exception { Files.createDirectories(file.getParent()); Files.write(file, text.getBytes(StandardCharsets.UTF_8)); }
    /** The content arrives in .autark-sync/parts, as the PC sends it. */
    private static String arrive(String text) throws Exception {
        String sha = sha(text);
        step("append", "sha", sha, "offset", 0.0, "data", Base64.getEncoder().encodeToString(text.getBytes(StandardCharsets.UTF_8)));
        test(Boolean.TRUE.equals(step("whole", "sha", sha).get("whole")));
        return sha;
    }
    private static Map<?, ?> put(String rel, String expect, String sha) throws Exception {
        return step("put", "rel", rel, "expect", expect, "sha", sha, "at", 1_700_000_000_000.0, "aside", "trash/261219-a/" + rel);
    }

    private static Map<?, ?> moved(String rel, String sha, String from) throws Exception {
        return step("put", "rel", rel, "expect", "", "sha", sha, "at", 1_700_000_000_000.0, "aside", "", "from", from);
    }

    public static void main(String[] args) throws Exception {
        Path home = Files.createTempDirectory("autark-folder-test");
        storage = Files.createDirectory(home.resolve("storage")).toRealPath();
        Path root = storage.resolve("Notes"), own = root.resolve(".autark-sync");
        try {
            places(root);
            marks(root);
            puts(root, own);
            parts(root, own);
            lists(root);
            states(root, own);
        } finally {
            try (java.util.stream.Stream<Path> all = Files.walk(home)) { for (Path path : all.sorted(Comparator.reverseOrder()).toArray(Path[]::new)) Files.delete(path); }
        }
        System.out.println("FolderFilesTest passed");
    }

    /** Which folder may be one: below the storage, not all of it, nothing of other apps, never without the approval. */
    private static void places(Path root) throws Exception {
        for (String all : new String[]{".", "Notes/.."}) try { at(all, "root", "make", true); throw new AssertionError(all); } catch (FileTransfer.Refused refused) { /* right */ }
        for (String apps : new String[]{"Android", "android/media/x", "Android/data/private"}) expects("forbidden", () -> at(apps, "root", "make", true));
        expects("bad_request", () -> at("Notes/.autark-sync", "root", "make", true));
        expects("bad_request", () -> at("No/Such", "root", "make", true));
        test(Boolean.FALSE.equals(step("mark").get("there"))); // missing is said as missing, never as empty
        step("root", "make", false);
        test(!Files.exists(root));
        allowed.set(false);
        expects("off", () -> step("root", "make", true));
        test(!Files.exists(root));
        allowed.set(true);
        step("root", "make", true);
        test(Files.isDirectory(root));
        write(root.getParent().resolve("file"), "x");
        expects("bad_request", () -> at("file", "root", "make", true));
        expects("bad_request", () -> step("wipe"));
    }

    private static void marks(Path root) throws Exception {
        test(Boolean.TRUE.equals(step("mark").get("there")) && !step("mark").containsKey("text"));
        step("setMark", "text", "one");
        step("setMark", "text", "two");
        test("two".equals(step("mark").get("text")));
    }

    private static void puts(Path root, Path own) throws Exception {
        // New, also in a folder that is not there yet; the content arrived before.
        String one = arrive("one"), two = arrive("two");
        Map<?, ?> made = put("a/b/n.txt", "", one);
        test(Boolean.TRUE.equals(made.get("done")) && "one".equals(read(root.resolve("a/b/n.txt"))));
        Map<?, ?> hash = step("hash", "rel", "a/b/n.txt");
        test(one.equals(hash.get("sha")) && made.get("entry").equals(hash.get("entry")));
        // Not what was expected: nothing moves.
        test(put("a/b/n.txt", "", two).isEmpty());
        test(put("a/b/n.txt", two, two).isEmpty());
        test(put("a/b/gone.txt", one, two).isEmpty());
        test("one".equals(read(root.resolve("a/b/n.txt"))) && Files.exists(own.resolve("parts/" + two)));
        // Replaced: the old one is set aside.
        test(Boolean.TRUE.equals(put("a/b/n.txt", one, two).get("done")));
        test("two".equals(read(root.resolve("a/b/n.txt"))) && "one".equals(read(own.resolve("trash/261219-a/a/b/n.txt"))));
        // The new content is not there: the old one stays where it is.
        test(!step("put", "rel", "a/b/n.txt", "expect", two, "sha", sha("never sent"), "at", 1.0, "aside", "trash/261219-b/a/b/n.txt").containsKey("done"));
        test("two".equals(read(root.resolve("a/b/n.txt"))) && !Files.exists(own.resolve("trash/261219-b/a/b/n.txt")));
        // Deleted: set aside, and the folders it leaves empty go; one with something in it stays.
        write(root.resolve("a/stay.txt"), "stay");
        test(Boolean.TRUE.equals(step("put", "rel", "a/b/n.txt", "expect", two, "sha", "", "at", 0.0, "aside", "trash/261219-c/a/b/n.txt").get("done")));
        test(!Files.exists(root.resolve("a/b")) && "stay".equals(read(root.resolve("a/stay.txt"))) && "two".equals(read(own.resolve("trash/261219-c/a/b/n.txt"))));
        // Broken off after the old one went aside: it comes back, but only where nothing is.
        step("back", "rel", "a/b/n.txt", "aside", "trash/261219-c/a/b/n.txt", "sha", two);
        test("two".equals(read(root.resolve("a/b/n.txt"))));
        step("back", "rel", "a/b/n.txt", "aside", "trash/261219-a/a/b/n.txt", "sha", one);
        test("two".equals(read(root.resolve("a/b/n.txt"))) && "one".equals(read(own.resolve("trash/261219-a/a/b/n.txt"))));
        // A rename: what was just set aside moves on to its new name; another content than that, or a place nobody may name, does not.
        test(Boolean.TRUE.equals(step("put", "rel", "a/b/n.txt", "expect", two, "sha", "", "at", 0.0, "aside", "trash/261219-d/a/b/n.txt").get("done")));
        test(Boolean.TRUE.equals(moved("c/new.txt", one, "trash/261219-d/a/b/n.txt").get("gone")) && Boolean.TRUE.equals(moved("c/new.txt", two, "trash/261219-d/none").get("gone")));
        for (String from : new String[]{"../x", "parts/" + two, "trash/x", "mark"}) expects("bad_request", () -> moved("c/new.txt", two, from));
        test(!Files.exists(root.resolve("c/new.txt")) && "two".equals(read(own.resolve("trash/261219-d/a/b/n.txt"))));
        test(Boolean.TRUE.equals(moved("c/new.txt", two, "trash/261219-d/a/b/n.txt").get("done")));
        test("two".equals(read(root.resolve("c/new.txt"))) && !Files.exists(own.resolve("trash/261219-d/a/b/n.txt")));
        // A folder where the file would be, and places nobody may name.
        Files.createDirectories(root.resolve("dir"));
        test("blocked".equals(put("dir", "", arrive("three")).get("problem")));
        test("name".equals(put(".autark-sync/mark", "", sha("three")).get("problem")));
        for (String out : new String[]{"../out.txt", "a/../../out.txt", "/out.txt"}) expects("bad_request", () -> put(out, "", sha("three")));
        for (String aside : new String[]{"../x", "parts/x", "trash/x"}) expects("bad_request", () -> step("put", "rel", "a/stay.txt", "expect", sha("stay"), "sha", "", "at", 0.0, "aside", aside));
        test("stay".equals(read(root.resolve("a/stay.txt"))) && !Files.exists(storage.resolve("out.txt")));
        // Storage that takes other letters for the same name: the file there is not touched.
        if (Files.exists(root.resolve("A/STAY.txt"))) {
            test("clash".equals(put("a/STAY.txt", "", sha("three")).get("problem")));
            test("stay".equals(read(root.resolve("a/stay.txt"))));
        }
        Path link = root.resolve("link");
        try { Files.createSymbolicLink(link, Files.createDirectory(storage.resolve("Elsewhere"))); } catch (IOException | UnsupportedOperationException noRight) { return; } // Windows without the right to make links
        try { test(!put("link/x.txt", "", sha("three")).containsKey("done")); } catch (FileTransfer.Refused refused) { /* right too */ }
        test(!Files.exists(storage.resolve("Elsewhere/x.txt")));
        Files.delete(link);
    }

    private static void parts(Path root, Path own) throws Exception {
        String sha = sha("abcdef");
        test(((Number) step("held", "sha", sha, "size", 6.0).get("held")).longValue() == 0);
        step("append", "sha", sha, "offset", 0.0, "data", Base64.getEncoder().encodeToString("abc".getBytes(StandardCharsets.UTF_8)));
        test(((Number) step("held", "sha", sha, "size", 6.0).get("held")).longValue() == 3); // goes on where it stopped
        expects("conflict", () -> step("append", "sha", sha, "offset", 0.0, "data", "YWJj"));
        test(Boolean.TRUE.equals(step("held", "sha", sha, "size", 9e15).get("full")));
        test(Boolean.FALSE.equals(step("whole", "sha", sha).get("whole")) && !Files.exists(own.resolve("parts/" + sha))); // wrong content never lands
        write(root.resolve("src.txt"), "abcdef");
        test(Boolean.TRUE.equals(step("copy", "rel", "src.txt", "sha", sha).get("whole")) && "abcdef".equals(read(root.resolve("src.txt"))));
        test(Boolean.FALSE.equals(step("copy", "rel", "none.txt", "sha", sha("none")).get("whole")));
        Map<?, ?> piece = step("read", "rel", "src.txt", "offset", 4.0);
        test("ef".equals(new String(Base64.getDecoder().decode((String) piece.get("data")), StandardCharsets.UTF_8)) && ((Number) piece.get("size")).longValue() == 6);
        test(step("read", "rel", "none.txt", "offset", 0.0).isEmpty());
        // For good goes only what lies in parts and in a day of the trash.
        for (String path : new String[]{"mark", "parts", "trash", "../src.txt", "parts/../../src.txt", "trash/261219-a/a"}) expects("bad_request", () -> step("drop", "paths", Arrays.asList(path)));
        step("drop", "paths", Arrays.asList("parts/" + sha, "trash/261219-a"));
        test(!Files.exists(own.resolve("parts/" + sha)) && !Files.exists(own.resolve("trash/261219-a")) && Files.exists(root.resolve("src.txt")) && Files.exists(own.resolve("mark")));
        test(Arrays.asList("f", "d", "").equals(step("kinds", "paths", Arrays.asList("mark", "parts", "none")).get("kinds")));
    }

    /** A listing of any length comes page by page, each entry once; a folder that cannot be read is named. */
    private static void lists(Path root) throws Exception {
        String tail = String.join("", Collections.nCopies(90, "x"));
        Set<String> want = new TreeSet<>(), got = new TreeSet<>();
        for (int i = 0; i < 2_500; i++) { String name = i + tail; Files.createFile(Files.createDirectories(root.resolve("many")).resolve(name)); want.add(name); }
        int pages = 0;
        Object at = 0.0, after = null;
        do {
            Map<?, ?> page = step("list", "dirs", Arrays.asList("many", "none", "a"), "at", at, "after", after);
            for (Object row : (List<?>) page.get("rows")) {
                List<?> entry = (List<?>) row;
                if (((Number) entry.get(0)).intValue() == 0) test("f".equals(entry.get(2)) && got.add((String) entry.get(1)));
            }
            if (!page.containsKey("at")) test(((List<?>) page.get("unread")).equals(Arrays.asList(1)));
            at = page.get("at"); after = page.get("after"); pages++;
        } while (at != null);
        test(got.equals(want) && pages > 1);
    }

    /** The folder's sum: the same while nothing changes and whatever .autark-sync holds, another one after any change at any depth. */
    private static void states(Path root, Path own) throws Exception {
        Path deep = root.resolve("deep/er/one.txt");
        write(deep, "one");
        Object last = step("state").get("state");
        test(last instanceof String && ((String) last).length() == 64 && last.equals(step("state").get("state")));
        write(own.resolve("replaced/x"), "x");
        test(last.equals(step("state").get("state")));
        for (Call change : new Call[]{
            () -> Files.write(deep, "other".getBytes(StandardCharsets.UTF_8)),
            () -> Files.setLastModifiedTime(deep, java.nio.file.attribute.FileTime.fromMillis(1_600_000_000_000L)),
            () -> Files.move(deep, deep.resolveSibling("two.txt")),
            () -> Files.createDirectory(root.resolve("empty")),
            () -> { Files.delete(root.resolve("deep/er/two.txt")); return null; },
        }) {
            change.run();
            Object now = step("state").get("state");
            test(!last.equals(now));
            last = now;
        }
    }

}
