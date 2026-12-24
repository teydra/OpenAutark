package com.teydralab.autark.android.phonepc;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The phone's Linux on disk (docs/PHONE_RUNTIME.md): fetched once, checked, unpacked into the app's own folder outside backups,
 * filled with Node, git and the shell tools, and given this app version's Autark runtime.
 * Owns: <no_backup>/phonepc – root (the Linux), home (people's work, /root inside), links (contents of files with two names), tmp, logs –
 * and the two marks: "ready" for the Linux, "runtime" for what comes with the app, so an app update replaces only the latter. What
 * broke off is made again from nothing at the next start, because half of it cannot be told from all of it; home and links stay.
 * Never: runs on the main thread, keeps a download with a wrong hash, touches a file outside its folder, or takes people's work away
 * except in removeWork().
 */
final class LinuxHome {
    /** What only the phone's system knows (AndroidPhone). Assets are those below phonepc/ in the APK. */
    interface Phone {
        String[] abis();
        InputStream asset(String name) throws IOException;
        String[] assets(String folder) throws IOException;
        List<String> nameServers();
        boolean online();
    }

    /** In this order; a start that finds everything in place reports none of them. */
    enum Step { DOWNLOAD, UNPACK, PACKAGES, RUNTIME }

    /** Told on the thread that prepares. `done` of `total` bytes; total 0 where nobody knows it. Another server begins the step again. */
    interface Progress { void at(Step step, long done, long total); }

    /** Below <no_backup>/phonepc; WorkFolders looks there too, without making anything. */
    static final String HOME = "home", READY = "ready";
    private static final String RUNTIME = "autark-runtime";
    private static final String TOOLS = "phonepc";
    private static final long MB = 1024 * 1024;
    /** 118 MB lie there afterwards (docs/PHONE_RUNTIME.md); the packages pass through once more, and a first task needs room as well. */
    private static final long ROOM_LINUX = 350 * MB, ROOM_RUNTIME = 60 * MB, ROOM_LEFT = 16 * MB;

    /**
     * git's settings for the whole Linux, written at each start so that a phone set up earlier has them too. git writes each object
     * under a second name first, which here would make three files of one; renaming it does the same work. A phone has nobody's name
     * for commits, so they carry the one Autark's own commits fall back to on a PC (runtime/git/worktree-ops.ts); a name in
     * ~/.gitconfig or in a repository goes before it.
     */
    static final String GIT = "[core]\n\tcreateObject = rename\n[user]\n\tname = Autark\n\temail = autark@localhost.invalid\n";

    final File root;
    /** People's work: the runtime's data, workspaces, clones, sign-ins. Beside root, so no rebuild touches it; inside it is LinuxCommand.HOME. */
    final File home;
    final File logs;
    private final File links;
    private final File temp;
    private final File base;
    private final File incoming;
    private final File ready;
    private final File runtime;
    private final File nativeLibraries;
    private final Phone phone;

    LinuxHome(File folder, File nativeLibraries, Phone phone) throws IOException {
        base = folder.getCanonicalFile(); // Android names it through a link (/data/user/0), and proot compares real paths
        this.nativeLibraries = nativeLibraries;
        this.phone = phone;
        root = new File(base, "root");
        home = new File(base, HOME);
        links = new File(base, "links");
        temp = new File(base, "tmp");
        logs = new File(base, "logs");
        incoming = new File(base, "incoming");
        ready = new File(base, READY);
        runtime = new File(base, "runtime");
        folders();
    }

    private void folders() { for (File folder : new File[] { home, links, temp, logs }) folder.mkdirs(); }

    /** Everything in place, or a LinuxFailure that says what is not. The next call heals what a broken-off one left. */
    synchronized void prepare(Progress progress) throws LinuxFailure, InterruptedException {
        boolean fresh = false;
        try {
            LinuxImage image = LinuxImage.forAbis(phone.abis());
            if (image == null) throw new LinuxFailure(LinuxFailure.Reason.PROCESSOR, String.join(",", phone.abis()), null);
            LinuxFiles.remove(gone());
            folders();
            if (!says(ready, image.stamp())) {
                fresh = true;
                linux(image, progress);
                write(ready, image.stamp());
                fresh = false;
            }
            refreshNames();
            write(new File(root, "etc/gitconfig"), GIT);
            String shipped = shipped();
            if (!says(runtime, shipped)) {
                runtime(progress);
                write(runtime, shipped);
            }
        } catch (IOException | RuntimeException e) {
            LinuxFailure failure = why(e);
            note("failed: " + failure.getMessage());
            // Half of it is of no use to the next start and would only fill the phone.
            try { discard(fresh ? root : incoming); } catch (IOException left) { note("could not take the rest away: " + left); }
            if (failure.reason != LinuxFailure.Reason.SPACE) throw failure;
            // Both numbers as the next start will find them, so counted only now.
            long needed = fresh ? ROOM_LINUX : ROOM_RUNTIME, free = base.getUsableSpace();
            throw new LinuxFailure(LinuxFailure.Reason.SPACE, needed / MB + " MB needed, " + free / MB + " free", failure, needed, free);
        }
    }

    /** The Linux goes, with everything that was installed into it; people's work stays. Only while nothing runs in it. */
    synchronized void removeLinux() throws IOException {
        Files.deleteIfExists(ready.toPath());
        Files.deleteIfExists(runtime.toPath());
        for (File one : new File[] { root, incoming, temp, logs }) discard(one);
        folders();
    }

    /** People's work on this phone goes for good: the company's data, repositories, sign-ins. Only when they asked for exactly this. */
    synchronized void removeWork() throws IOException {
        String[] shared = links.list();
        if (shared != null && shared.length > 0) Files.deleteIfExists(ready.toPath()); // names in the Linux may lead there too, so it is built again
        discard(home);
        discard(links);
        folders();
    }

    /** Runs a command in the Linux and writes what it says into `log`; the answer is its exit code. */
    int run(List<String> command, File log) throws IOException, InterruptedException { return run(command, log, () -> { }); }

    private int run(List<String> command, File log, Runnable meanwhile) throws IOException, InterruptedException {
        Process process = builder(command).redirectErrorStream(true).redirectOutput(log).start();
        process.getOutputStream().close();
        try {
            while (!process.waitFor(250, TimeUnit.MILLISECONDS)) meanwhile.run();
            return process.exitValue();
        } finally { stop(process); }
    }

    /** Starts a program that stays: the caller holds its input and reads its output; its complaints go to `errors`, begun anew each time. */
    Process start(List<String> command, File errors) throws IOException {
        if (errors.isFile()) Files.move(errors.toPath(), new File(errors.getPath() + ".before").toPath(), StandardCopyOption.REPLACE_EXISTING);
        return builder(command).redirectError(errors).start();
    }

    private ProcessBuilder builder(List<String> command) {
        ProcessBuilder builder = new ProcessBuilder(LinuxCommand.argv(nativeLibraries, root, home, links, temp, command)).directory(base);
        builder.environment().clear();
        builder.environment().putAll(LinuxCommand.environment(nativeLibraries, links, temp, System.getProperty("os.version")));
        return builder;
    }

    /**
     * Ends a program and everything it started; nothing happens when it has ended. Process.destroy() cannot do it: it sends SIGTERM,
     * which proot ignores, and SIGKILL would end proot alone and leave its programs running. On SIGQUIT proot ends them all
     * (tracee/event.c), and native/proot/signals.c sees to it that it arrives (tried 22.12.2026: without it proot lived on).
     */
    static void stop(Process process) {
        if (!process.isAlive()) return;
        Matcher pid = Pattern.compile("pid=(\\d+)").matcher(process.toString()); // Android has no Process.pid(); its toString names it since 8.0
        try {
            if (pid.find()) new ProcessBuilder("kill", "-QUIT", pid.group(1)).start().waitFor();
            if (!process.waitFor(5, TimeUnit.SECONDS)) process.destroyForcibly();
        } catch (IOException e) { process.destroyForcibly(); }
        catch (InterruptedException e) { process.destroyForcibly(); Thread.currentThread().interrupt(); }
    }

    /** Names are looked up the way the phone does it: Linux programs read /etc/resolv.conf, which Android does not have. For every new network. */
    synchronized void refreshNames() throws IOException {
        if (!root.isDirectory()) return;
        List<String> servers = new ArrayList<>(phone.nameServers());
        if (servers.isEmpty()) Collections.addAll(servers, "1.1.1.1", "9.9.9.9"); // only when the phone names none it can be asked by
        StringBuilder text = new StringBuilder();
        for (String server : servers.subList(0, Math.min(3, servers.size()))) text.append("nameserver ").append(server).append('\n');
        write(new File(root, "etc/resolv.conf"), text.toString());
    }

    private void linux(LinuxImage image, Progress progress) throws IOException, InterruptedException {
        Files.deleteIfExists(ready.toPath());
        Files.deleteIfExists(runtime.toPath());
        discard(root);
        room(ROOM_LINUX);
        if (!phone.online()) throw new LinuxFailure(LinuxFailure.Reason.OFFLINE, "no connection", null);
        if (!root.mkdirs()) throw new IOException("cannot make " + root);

        long began = System.nanoTime();
        File archive = new File(base, "base.part");
        try {
            String server = fetch(image, archive, progress);
            note("base " + LinuxImage.VERSION + " " + image.arch + " from " + server + ": " + archive.length() + " bytes, hash right, " + since(began));
            try (InputStream in = new Counted(new FileInputStream(archive), read -> progress.at(Step.UNPACK, read, image.bytes))) { TarGz.read(in, new LinuxFiles.Unpack(root.toPath())); }
        } finally { archive.delete(); }
        refreshNames();

        began = System.nanoTime();
        packages(image, progress);
        note("packages " + String.join(" ", LinuxImage.PACKAGES) + ": " + since(began));
        note("bash started directly: " + direct(new File(root, "bin/bash")));
        run(Collections.singletonList("/bin/sync"), new File(logs, "sync.log")); // or a phone that loses power now keeps the mark and not the files
    }

    /** The address that had the pinned file. Two rounds, because a phone often loses its connection for a moment. */
    private String fetch(LinuxImage image, File into, Progress progress) throws IOException, InterruptedException {
        IOException last = null;
        boolean answered = false;
        for (int round = 0; round < 2; round++) for (String server : LinuxImage.SERVERS) {
            try { fetchOnce(image, server, into, progress); return server; }
            catch (IOException e) {
                note("no base from " + server + ": " + e);
                last = e;
                answered |= e instanceof LinuxFailure;
                if (full() || !phone.online()) throw e;
            }
        }
        throw answered ? new LinuxFailure(LinuxFailure.Reason.DOWNLOAD, "no server had the pinned file", last) : new LinuxFailure(LinuxFailure.Reason.OFFLINE, "no server answers", last);
    }

    private static void fetchOnce(LinuxImage image, String server, File into, Progress progress) throws IOException, InterruptedException {
        HttpURLConnection connection = connect(image, server);
        try {
            if (connection.getResponseCode() != 200) throw new LinuxFailure(LinuxFailure.Reason.DOWNLOAD, "status " + connection.getResponseCode(), null);
            MessageDigest digest = sha256();
            long total = 0;
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(into)) {
                byte[] buffer = new byte[64 * 1024];
                for (int read; (read = in.read(buffer)) >= 0; ) {
                    if (Thread.interrupted()) throw new InterruptedException();
                    total += read;
                    if (total > image.bytes) break;
                    digest.update(buffer, 0, read);
                    out.write(buffer, 0, read);
                    progress.at(Step.DOWNLOAD, total, image.bytes);
                }
            }
            if (total != image.bytes || !hex(digest).equals(image.sha256)) throw new LinuxFailure(LinuxFailure.Reason.DOWNLOAD, "not the pinned file (" + total + " bytes)", null);
        } finally { connection.disconnect(); }
    }

    private static HttpURLConnection connect(LinuxImage image, String server) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(image.url(server)).openConnection();
        connection.setConnectTimeout(15_000);
        connection.setReadTimeout(30_000);
        return connection;
    }

    private void packages(LinuxImage image, Progress progress) throws IOException, InterruptedException {
        // apk tells how far it is ("<done>/<total> install") on a descriptor of its own; a file in tmp, /dev/shm inside, brings that out.
        List<String> add = new ArrayList<>(Arrays.asList("/bin/sh", "-c", "exec /sbin/apk --no-cache --no-progress --progress-fd 3 add \"$@\" 3>/dev/shm/packages", "apk"));
        add.addAll(Arrays.asList(LinuxImage.PACKAGES));
        File told = new File(temp, "packages");
        File log = new File(logs, "packages.log");
        String last = "";
        progress.at(Step.PACKAGES, 0, 0); // apk's first number comes seconds later, with the first package there
        for (String server : LinuxImage.SERVERS) {
            write(new File(root, "etc/apk/repositories"), LinuxImage.repositories(server)); // the one that works stays, for what agents install later
            int exit = run(add, log, () -> { long[] at = apkProgress(told); if (at != null) progress.at(Step.PACKAGES, at[0], at[1]); });
            told.delete();
            if (exit == 0) return;
            last = "apk ended with " + exit + ": " + tail(log);
            note("no packages from " + server + ": " + last);
            // apk takes away what it could not finish, Node's 60 MB for one, so afterwards the phone does not look full (tried 22.12.2026).
            if (text(log).contains("No space left on device")) throw new LinuxFailure(LinuxFailure.Reason.SPACE, last, null);
            if (full() || !phone.online()) break;
        }
        throw new LinuxFailure(phone.online() && answers(image) ? LinuxFailure.Reason.PACKAGES : LinuxFailure.Reason.OFFLINE, last, null);
    }

    /** The last whole line apk wrote, as {done, total}; null while there is none. */
    static long[] apkProgress(File told) {
        try (RandomAccessFile file = new RandomAccessFile(told, "r")) {
            byte[] end = new byte[(int) Math.min(200, file.length())];
            file.seek(file.length() - end.length);
            file.readFully(end);
            Matcher line = Pattern.compile("(?:^|\\n)(\\d{1,18})/(\\d{1,18})[^\\n]*\\n[^\\n]*\\z").matcher(new String(end, StandardCharsets.US_ASCII));
            return line.find() ? new long[] { Long.parseLong(line.group(1)), Long.parseLong(line.group(2)) } : null;
        } catch (IOException notYet) { return null; }
    }

    private static boolean answers(LinuxImage image) {
        for (String server : LinuxImage.SERVERS) try {
            HttpURLConnection connection = connect(image, server);
            try { connection.setRequestMethod("HEAD"); if (connection.getResponseCode() == 200) return true; } finally { connection.disconnect(); }
        } catch (IOException silent) { /* the next one */ }
        return false;
    }

    /** What comes with the app is unpacked beside the old one and then takes its place by name; the mark is gone in between. */
    private void runtime(Progress progress) throws IOException {
        long began = System.nanoTime();
        Files.deleteIfExists(runtime.toPath());
        discard(incoming);
        room(ROOM_RUNTIME);
        progress.at(Step.RUNTIME, 0, 0);
        try (InputStream in = new Counted(phone.asset(RUNTIME + ".tgz"), read -> progress.at(Step.RUNTIME, read, 0))) { TarGz.read(in, new LinuxFiles.Unpack(incoming.toPath())); }
        Path tools = new File(incoming, TOOLS).toPath();
        Files.createDirectories(tools);
        for (String name : phone.assets("tools")) try (InputStream in = phone.asset("tools/" + name)) { Files.copy(in, tools.resolve(name)); }
        File opt = new File(root, "opt");
        if (!opt.isDirectory() && !opt.mkdirs()) throw new IOException("cannot make " + opt);
        for (String name : new String[] { RUNTIME, TOOLS }) {
            File into = new File(opt, name);
            discard(into);
            Files.move(new File(incoming, name).toPath(), into.toPath());
        }
        discard(incoming);
        note("runtime unpacked: " + since(began));
    }

    /** The fingerprint of everything runtime() copies: each name and its content. */
    private String shipped() throws IOException {
        List<String> names = new ArrayList<>();
        for (String name : phone.assets("tools")) names.add("tools/" + name);
        names.add(RUNTIME + ".tgz");
        Collections.sort(names);
        MessageDigest all = sha256();
        byte[] buffer = new byte[64 * 1024];
        for (String name : names) {
            MessageDigest one = sha256();
            try (InputStream in = phone.asset(name)) { for (int read; (read = in.read(buffer)) >= 0; ) one.update(buffer, 0, read); }
            all.update((name + " " + hex(one) + "\n").getBytes(StandardCharsets.UTF_8));
        }
        return hex(all);
    }

    /** What this phone says to a program from the app's own folder without proot: Android refuses it (SELinux, target 29 and newer). */
    private static String direct(File program) throws InterruptedException {
        try { return "allowed, exit " + new ProcessBuilder(program.getPath(), "-c", "true").redirectErrorStream(true).start().waitFor(); }
        catch (IOException refused) { return "refused: " + refused.getMessage(); }
    }

    private void room(long needed) throws LinuxFailure {
        if (base.getUsableSpace() < needed) throw new LinuxFailure(LinuxFailure.Reason.SPACE, "less than " + needed / MB + " MB free", null);
    }
    private boolean full() { return base.getUsableSpace() < ROOM_LEFT; }

    /** A full phone shows as many different errors, so the room left decides; packages() knows the one case it misses. */
    private LinuxFailure why(Exception e) {
        LinuxFailure known = e instanceof LinuxFailure ? (LinuxFailure) e : null;
        if (known != null && known.reason == LinuxFailure.Reason.SPACE) return known;
        if (full()) return new LinuxFailure(LinuxFailure.Reason.SPACE, "the phone is full: " + e, e);
        if (known != null) return known;
        return new LinuxFailure(phone.online() ? LinuxFailure.Reason.OTHER : LinuxFailure.Reason.OFFLINE, e.toString(), e);
    }

    /** Moved aside before it is deleted: a removal that breaks off leaves nothing half under the old name, and the next start takes the rest. */
    private void discard(File what) throws IOException {
        LinuxFiles.remove(gone());
        if (Files.exists(what.toPath(), LinkOption.NOFOLLOW_LINKS)) Files.move(what.toPath(), gone());
        LinuxFiles.remove(gone());
    }
    private Path gone() { return new File(base, "gone").toPath(); }

    private static boolean says(File mark, String text) throws IOException { return mark.isFile() && text.equals(new String(Files.readAllBytes(mark.toPath()), StandardCharsets.UTF_8)); }

    /** Whole or not at all, also for a program inside that reads the file at this moment. */
    private static void write(File file, String text) throws IOException {
        Path part = new File(file.getPath() + ".part").toPath();
        Files.deleteIfExists(part);
        Files.write(part, text.getBytes(StandardCharsets.UTF_8));
        Files.move(part, file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    /** logs/prepare.log: what each installation did and how long it took. */
    private void note(String line) {
        try { Files.write(new File(logs, "prepare.log").toPath(), (line + "\n").getBytes(StandardCharsets.UTF_8), StandardOpenOption.CREATE, StandardOpenOption.APPEND); }
        catch (IOException unwritten) { /* a log that cannot be written stops nothing */ }
    }

    static String tail(File log) throws IOException {
        String text = text(log).trim();
        return text.substring(Math.max(0, text.length() - 600));
    }
    private static String text(File log) throws IOException { return log.isFile() ? new String(Files.readAllBytes(log.toPath()), StandardCharsets.UTF_8) : ""; }

    private static String since(long began) { return (System.nanoTime() - began) / 100_000_000 / 10.0 + " s"; }

    private static MessageDigest sha256() {
        try { return MessageDigest.getInstance("SHA-256"); } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    private static String hex(MessageDigest digest) {
        StringBuilder text = new StringBuilder();
        for (byte b : digest.digest()) text.append(Character.forDigit(b >> 4 & 15, 16)).append(Character.forDigit(b & 15, 16));
        return text.toString();
    }

    /** A stream that says how much of it was read. */
    private static final class Counted extends FilterInputStream {
        interface Told { void at(long read); }
        private final Told told;
        private long count;
        Counted(InputStream in, Told told) { super(in); this.told = told; }
        @Override public int read() throws IOException { int one = in.read(); if (one >= 0) count++; return one; }
        @Override public int read(byte[] into, int at, int length) throws IOException { int read = in.read(into, at, length); if (read > 0) told.at(count += read); return read; }
    }
}
