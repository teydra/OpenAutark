package com.teydralab.autark.android.phonepc;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.nio.file.DirectoryStream;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayList;
import java.util.List;

/**
 * What of the phone's Linux another app may see: the agents' work, /root/Workforce inside, and nothing beside it.
 * Owns: the one rule. A document is named "work" or "work/<name>/<name>"; each name on the way is an ordinary file or folder, never a
 * link and never hidden (a leading dot: .git, .env, .claude, task worktrees). While the phone's Linux is not set up there is nothing.
 * Never: shows the runtime's data, sign-ins or keys – they lie beside the work folder in home, and what is not below it has no name
 * here; follows a link; writes over a file that is there; lets what it does not show vanish when a folder is moved away (delete).
 * It keeps other apps out, not the agents: their programs are this app's own
 * Android user, so one that swaps a folder for a link between the look and the opening wins nothing it could not read itself.
 */
final class WorkFolders {
    static final String TOP = "work";
    /** The first company's workspace (runtime/system/paths.ts). */
    private static final String FOLDER = "Workforce";

    private final String top;
    private final File ready;
    private final Path home;

    /** `phonepc`: the folder LinuxHome owns. It is only read here: looking must not begin a Linux that nobody asked for. */
    WorkFolders(File phonepc) { this(phonepc, TOP); }
    WorkFolders(File phonepc, String top) {
        this.top = top;
        ready = new File(phonepc, LinuxHome.READY);
        home = new File(phonepc, LinuxHome.HOME).toPath();
    }

    /** The phone's Linux is set up. Before the first company has made its folder, the work is there and empty. */
    boolean there() {
        Path top = home.resolve(FOLDER);
        return ready.isFile() && (!Files.exists(top, LinkOption.NOFOLLOW_LINKS) || folder(top));
    }

    /** The file or folder of a document's name, or a FileNotFoundException that tells an outsider nothing more. */
    Path of(String id) throws FileNotFoundException {
        if (id == null || !there()) throw none();
        String[] names = id.split("/", -1);
        if (!names[0].equals(top)) throw none();
        Path at = home.resolve(FOLDER);
        for (int i = 1; i < names.length; i++) {
            if (!shown(names[i]) || !folder(at)) throw none();
            at = at.resolve(names[i]);
        }
        if (names.length > 1 && !plain(at)) throw none();
        return at;
    }

    /** The names of what a folder shows; one name below `id` is `id + "/" + name`. */
    List<String> within(String id) throws IOException {
        Path folder = of(id);
        List<String> names = new ArrayList<>();
        if (!Files.exists(folder, LinkOption.NOFOLLOW_LINKS)) return names; // only the top, which its company has not made yet
        if (!folder(folder)) throw none();
        try (DirectoryStream<Path> list = Files.newDirectoryStream(folder)) {
            for (Path one : list) if (seen(one)) names.add(one.getFileName().toString());
        }
        return names;
    }

    /** A new, empty file or folder; where the name is taken, "name (1).txt". The answer is its document's name. */
    String create(String parent, String name, boolean asFolder) throws IOException {
        Path folder = of(parent);
        if (!shown(name)) throw new IOException("This name does not work here.");
        if (parent.equals(top)) Files.createDirectories(folder);
        if (!folder(folder)) throw none();
        return parent + "/" + free(name, asFolder, one -> {
            if (asFolder) Files.createDirectory(folder.resolve(one)); else Files.createFile(folder.resolve(one));
        });
    }

    String rename(String id, String name) throws IOException {
        Path from = of(id);
        String parent = parent(id);
        if (!shown(name)) throw new IOException("This name does not work here.");
        Files.move(from, of(parent).resolve(name)); // without REPLACE_EXISTING it refuses a name that is taken
        return parent + "/" + name;
    }

    /**
     * To another folder, whole, with its hidden parts. A name that is taken there gets a number: were it refused, the Files app would
     * copy what it sees and delete the rest (DocumentsUI, MoveJob.processDocument). A folder into itself the system refuses.
     */
    String move(String id, String into) throws IOException {
        parent(id);
        Path from = of(id), folder = of(into);
        if (!folder(folder)) throw none();
        return into + "/" + free(id.substring(id.lastIndexOf('/') + 1), folder(from), one -> Files.move(from, folder.resolve(one)));
    }

    private interface Step { void with(String name) throws IOException; }

    /** The first of "name", "name (1)" and on that `step` finds free; what takes one may be something this rule does not show. */
    private static String free(String name, boolean asFolder, Step step) throws IOException {
        int dot = asFolder ? -1 : name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name, ending = dot > 0 ? name.substring(dot) : "";
        for (int i = 0; i < 1000; i++) {
            String one = i == 0 ? name : stem + " (" + i + ")" + ending;
            try { step.with(one); return one; } catch (FileAlreadyExistsException taken) { /* the next one */ }
        }
        throw new IOException("This name is taken.");
    }

    /**
     * For good, a folder with all that is in it. To move one to another app, the Files app copies and deletes what it sees, file by file,
     * and each folder after what was in it (DocumentsUI, MoveJob.processDocument). What it does not see would be gone unseen, so two stay:
     * a folder with a repository in it, whose history that is, and one that shows no file at any depth and is not empty (.env, a link).
     * While it still shows a file, it is the person who deletes it. An agent deletes those two. The top itself stays.
     */
    void delete(String id) throws IOException {
        parent(id);
        Path gone = of(id);
        if (history(gone)) throw new IOException("a repository is in it");
        if (onlyHidden(gone)) throw new IOException("it looks empty and is not");
        LinuxFiles.remove(gone);
    }

    /** This folder is a repository, or a worktree or submodule of one (.git is a file there). */
    static boolean repository(Path folder) { return Files.exists(folder.resolve(".git"), LinkOption.NOFOLLOW_LINKS); }

    /** One is somewhere in it. Where a folder cannot be read, nothing is guessed: the look fails, and nothing is deleted. */
    private static boolean history(Path at) throws IOException {
        if (!folder(at)) return false;
        if (repository(at)) return true;
        try (DirectoryStream<Path> list = Files.newDirectoryStream(at)) {
            for (Path one : list) if (history(one)) return true;
        }
        return false;
    }

    /** A folder that shows no file at any depth and hides something at one: what is left when all it showed was moved away. */
    private static boolean onlyHidden(Path at) throws IOException { return folder(at) && !showsFile(at) && hides(at); }

    private static boolean showsFile(Path folder) throws IOException {
        try (DirectoryStream<Path> list = Files.newDirectoryStream(folder)) {
            for (Path one : list) if (seen(one) && (!folder(one) || showsFile(one))) return true;
        }
        return false;
    }

    private static boolean hides(Path folder) throws IOException {
        try (DirectoryStream<Path> list = Files.newDirectoryStream(folder)) {
            for (Path one : list) if (!seen(one) || (folder(one) && hides(one))) return true;
        }
        return false;
    }

    private static boolean seen(Path one) { return shown(one.getFileName().toString()) && plain(one); }

    static boolean isBelow(String parent, String id) { return id.startsWith(parent + "/"); }

    /** The folder a document lies in; the top has none and is neither renamed, moved nor deleted. */
    static String parent(String id) throws FileNotFoundException {
        int cut = id == null ? -1 : id.lastIndexOf('/');
        if (cut < 0) throw none();
        return id.substring(0, cut);
    }

    /** One name, never a way: names come from other apps and from agents. */
    private static boolean shown(String name) {
        if (name == null || name.isEmpty() || name.charAt(0) == '.') return false;
        for (int i = 0; i < name.length(); i++) if (name.charAt(i) == '/' || name.charAt(i) == '\\' || Character.isISOControl(name.charAt(i))) return false;
        return true;
    }

    private static boolean folder(Path path) { BasicFileAttributes is = look(path); return is != null && is.isDirectory() && !is.isOther(); }
    /** Not a link, and nothing that waits when it is opened (a pipe, a socket). */
    private static boolean plain(Path path) { BasicFileAttributes is = look(path); return is != null && (is.isRegularFile() || is.isDirectory()) && !is.isOther(); }
    private static BasicFileAttributes look(Path path) {
        try { return Files.readAttributes(path, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS); } catch (IOException gone) { return null; }
    }
    private static FileNotFoundException none() { return new FileNotFoundException("not a file of the agents' work"); }
}
