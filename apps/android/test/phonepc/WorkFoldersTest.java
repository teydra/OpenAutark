package com.teydralab.autark.android.phonepc;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * What the phone's Files app may reach of the phone's Linux: the agents' work and nothing beside it, whatever name another app sends.
 * Run by apps/android/test.ps1 and .github/workflows/phone-pc.yml. Windows makes no link to a file without special rights, so there
 * those checks use a folder's junction and say what they left out; on Linux nothing is left out.
 */
public final class WorkFoldersTest {
    private static final boolean WINDOWS = File.separatorChar == '\\';
    private static final List<Path> JUNCTIONS = new ArrayList<>();
    private static int checks;

    public static void main(String[] args) throws Exception {
        Path base = Files.createTempDirectory("work-folders");
        try {
            nothingWithoutALinux(base.resolve("a"));
            onlyTheWork(base.resolve("b"));
            links(base.resolve("c"));
            changes(base.resolve("d"));
        } finally {
            for (Path junction : JUNCTIONS) Files.deleteIfExists(junction); // Java takes one for a folder and would walk in a circle
            LinuxFiles.remove(base);
        }
        System.out.println("WorkFoldersTest: " + checks + " checks passed" + (WINDOWS ? " (without links to files and pipes: Windows)" : ""));
    }

    private static void nothingWithoutALinux(Path phonepc) throws Exception {
        WorkFolders work = new WorkFolders(phonepc.toFile());
        check(!work.there(), "a phone that never had a Linux shows nothing");
        check(!Files.exists(phonepc), "and looking makes no folder");
        file(phonepc.resolve("home/Workforce/report.md"), "work");
        check(!work.there(), "work without a finished Linux is not shown");
        refused(() -> work.of("work/report.md"), "nor opened by its name");
        refused(() -> work.create("work", "new.txt", false), "nor is anything written there");
        file(phonepc.resolve("ready"), "stamp");
        check(work.there(), "with it, it is");
        LinuxFiles.remove(phonepc.resolve("home/Workforce"));
        check(work.there() && work.within("work").isEmpty(), "before the first company: there and empty");
        equal("work/first.txt", work.create("work", "first.txt", false));
        check(Files.isRegularFile(phonepc.resolve("home/Workforce/first.txt")), "a file put there makes the folder");
    }

    private static void onlyTheWork(Path phonepc) throws Exception {
        WorkFolders work = set(phonepc);
        Path home = phonepc.resolve("home");
        for (String secret : new String[] { ".autark/secrets.key", ".claude/.credentials.json", ".codex/auth.json", ".gitconfig", "notes.txt", "Workforce/.env", "Workforce/repo/.git/config", "Workforce/.worktrees/t1/a.txt" }) file(home.resolve(secret), "secret");
        file(home.resolve("Workforce/repo/src/main.ts"), "work");
        file(home.resolve("Workforce/repo/ä b.txt"), "work");
        file(home.resolve("WorkforceOther/a.txt"), "other");
        equal(Arrays.asList("repo"), names(work, "work"));
        equal(Arrays.asList("src", "ä b.txt"), names(work, "work/repo"));
        equal("work", text(work.of("work/repo/src/main.ts")));
        for (String id : new String[] { null, "", "/", "work/", "work//repo", "work/repo/", "other", "Workforce", "/root/Workforce", "worker", "home/Workforce",
            "work/..", "work/../notes.txt", "work/../.autark/secrets.key", "work/repo/../../notes.txt", "work/../WorkforceOther/a.txt", "work/.", "work/./repo", "work/repo/src/main.ts/..",
            "work/.env", "work/repo/.git", "work/repo/.git/config", "work/.worktrees/t1/a.txt", "work/..\\notes.txt", "work/repo\\src", "work/repo\0", "work/repo\n", "work/missing", "work/repo/src/main.ts/x" }) {
            refused(() -> work.of(id), "not shown: " + id);
        }
        refused(() -> work.within("work/repo/src/main.ts"), "a file has nothing in it");
        for (String name : new String[] { null, "", ".", "..", ".hidden", "../up.txt", "a/b.txt", "a\\b.txt", "a\0b", "a\nb" }) {
            refused(() -> work.create("work", name, false), "no file named " + name);
            refused(() -> work.create("work", name, true), "no folder named " + name);
            refused(() -> work.rename("work/repo", name), "no new name " + name);
        }
        refused(() -> work.create("work/repo/.git", "hook", false), "nothing is written into a hidden folder");
        refused(() -> work.create("work/..", "authorized", false), "nor beside the work");
        refused(() -> work.move("work/repo", "work/.."), "nothing goes out of it");
        refused(() -> work.move("work/../notes.txt", "work"), "and nothing from beside it comes in");
        refused(() -> work.delete("work/../notes.txt"), "or is deleted there");
        refused(() -> work.delete("work/repo/.git"), "nor something hidden");
        check(Files.exists(home.resolve("notes.txt")) && Files.exists(home.resolve("Workforce/repo/.git/config")), "all of it is still there");
    }

    private static void links(Path phonepc) throws Exception {
        WorkFolders work = set(phonepc);
        Path home = phonepc.resolve("home"), top = home.resolve("Workforce");
        file(home.resolve(".autark/secrets.key"), "secret");
        file(top.resolve("repo/a.txt"), "work");
        link(top.resolve("out"), home.resolve(".autark"));
        link(top.resolve("repo/up"), home);
        link(top.resolve("near"), top.resolve("repo"));
        if (!WINDOWS) {
            link(top.resolve("key.txt"), home.resolve(".autark/secrets.key"));
            link(top.resolve("nowhere"), home.resolve("nothing"));
            check(new ProcessBuilder("mkfifo", top.resolve("pipe").toString()).start().waitFor() == 0, "a pipe for the test");
        }
        equal(Arrays.asList("repo"), names(work, "work"));
        equal(Arrays.asList("a.txt"), names(work, "work/repo"));
        for (String id : new String[] { "work/out", "work/out/secrets.key", "work/repo/up", "work/repo/up/.autark/secrets.key", "work/repo/up/Workforce/repo/a.txt", "work/near", "work/near/a.txt", "work/key.txt", "work/nowhere", "work/pipe" }) {
            refused(() -> work.of(id), "a link is not followed: " + id);
            refused(() -> work.delete(id), "nor deleted through: " + id);
        }
        refused(() -> work.create("work/out", "new.txt", false), "nothing is written through a link");
        refused(() -> work.move("work/repo/a.txt", "work/out"), "or moved through one");
        if (!WINDOWS) {
            equal("work/nowhere (1)", work.create("work", "nowhere", false)); // a link's name is taken, not written through
            refused(() -> work.rename("work/repo/a.txt", "up"), "a new name is not a link's");
            work.delete("work/repo");
            check(!Files.exists(top.resolve("repo")), "a folder goes with the links in it");
        }
        equal("secret", text(home.resolve(".autark/secrets.key")));
        Path other = phonepc.resolveSibling("c2");
        WorkFolders swapped = set(other);
        LinuxFiles.remove(other.resolve("home/Workforce"));
        file(other.resolve("home/.autark/secrets.key"), "secret");
        link(other.resolve("home/Workforce"), other.resolve("home/.autark"));
        check(!swapped.there(), "a work folder that is itself a link shows nothing");
        refused(() -> swapped.within("work"), "and lists nothing");
    }

    private static void changes(Path phonepc) throws Exception {
        WorkFolders work = set(phonepc);
        Path top = phonepc.resolve("home/Workforce");
        equal("work/Plans", work.create("work", "Plans", true));
        equal("work/Plans (1)", work.create("work", "Plans", true));
        equal("work/Plans/a.tar.gz", work.create("work/Plans", "a.tar.gz", false));
        equal("work/Plans/a.tar (1).gz", work.create("work/Plans", "a.tar.gz", false));
        file(top.resolve("Plans/a.tar.gz"), "one");
        equal("work/Plans/b.txt", work.rename("work/Plans/a.tar.gz", "b.txt"));
        equal("one", text(work.of("work/Plans/b.txt")));
        refused(() -> work.rename("work/Plans/a.tar (1).gz", "b.txt"), "a name that is taken is not written over");
        equal("one", text(work.of("work/Plans/b.txt")));
        file(top.resolve("Plans/.git/config"), "hidden");
        equal("work/Plans (1)/Plans", work.move("work/Plans", "work/Plans (1)"));
        check(Files.exists(top.resolve("Plans (1)/Plans/.git/config")), "a moved repository keeps what is hidden in it");
        refused(() -> work.move("work/Plans (1)", "work/Plans (1)/Plans"), "a folder does not go into itself");
        refused(() -> work.move("work/Plans (1)", "work/Plans (1)"), "at no depth");
        file(top.resolve("Plans/new.txt"), "two");
        equal("work/Plans (1)/Plans (1)", work.move("work/Plans", "work/Plans (1)")); // a refusal would let the Files app copy and delete
        file(top.resolve("a.txt"), "three");
        file(top.resolve("Plans (1)/a.txt"), "four");
        equal("work/Plans (1)/a (1).txt", work.move("work/a.txt", "work/Plans (1)"));
        equal("four", text(top.resolve("Plans (1)/a.txt")));
        equal("work/Plans (1)/a.txt", work.move("work/Plans (1)/a.txt", "work/Plans (1)")); // where it is already
        refused(() -> work.delete("work"), "the top stays");
        refused(() -> work.rename("work", "x"), "under its name");
        refused(() -> work.move("work", "work/Plans (1)"), "where it is");
        check(WorkFolders.repository(top.resolve("Plans (1)/Plans")) && !WorkFolders.repository(top.resolve("Plans (1)")), "the folder with .git in it is the repository");
        refused(() -> work.delete("work/Plans (1)/Plans"), "a repository is not deleted here");
        refused(() -> work.delete("work/Plans (1)"), "nor a folder with one in it");
        for (String kept : new String[] { "Plans/.git/config", "Plans/b.txt", "Plans (1)/new.txt", "a.txt" }) check(Files.exists(top.resolve("Plans (1)").resolve(kept)), "nothing of it is gone: " + kept);
        work.delete("work/Plans (1)/Plans/b.txt");
        check(!Files.exists(top.resolve("Plans (1)/Plans/b.txt")), "a single file in it is");
        LinuxFiles.remove(top.resolve("Plans (1)/Plans/.git"));
        file(top.resolve("Plans (1)/Plans/.git"), "gitdir: elsewhere");
        refused(() -> work.delete("work/Plans (1)"), "a worktree counts too");
        Files.delete(top.resolve("Plans (1)/Plans/.git"));
        file(top.resolve("Plans (1)/.env"), "hidden");
        work.delete("work/Plans (1)");
        check(names(work, "work").isEmpty() && !Files.exists(top.resolve("Plans (1)")), "a deleted folder is gone whole");
        check(WorkFolders.isBelow("work/a", "work/a/b") && !WorkFolders.isBelow("work/a", "work/ab") && !WorkFolders.isBelow("work/a", "work/a"), "below means below");
    }

    private static WorkFolders set(Path phonepc) throws IOException {
        file(phonepc.resolve("ready"), "stamp");
        Files.createDirectories(phonepc.resolve("home/Workforce"));
        return new WorkFolders(phonepc.toFile());
    }
    private static void file(Path path, String text) throws IOException {
        Files.createDirectories(path.getParent());
        Files.write(path, text.getBytes(StandardCharsets.UTF_8));
    }
    private static void link(Path from, Path to) throws Exception {
        if (!WINDOWS) { Files.createSymbolicLink(from, to); return; }
        int code = new ProcessBuilder("cmd", "/c", "mklink", "/J", from.toString(), to.toString()).redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start().waitFor();
        if (code != 0 || !Files.exists(from, LinkOption.NOFOLLOW_LINKS)) throw new IOException("no junction");
        JUNCTIONS.add(from);
    }
    private static String text(Path path) throws IOException { return new String(Files.readAllBytes(path), StandardCharsets.UTF_8); }
    private static List<String> names(WorkFolders work, String id) throws IOException { List<String> names = new ArrayList<>(work.within(id)); Collections.sort(names); return names; }

    private interface Quiet { void run() throws Exception; }
    private static void refused(Quiet step, String what) throws Exception {
        try { step.run(); } catch (IOException expected) { checks++; return; }
        throw new AssertionError("not refused – " + what);
    }
    private static void check(boolean right, String what) { if (!right) throw new AssertionError(what); checks++; }
    private static void equal(Object wanted, Object found) { if (!wanted.equals(found)) throw new AssertionError("wanted " + wanted + ", found " + found); checks++; }
}
