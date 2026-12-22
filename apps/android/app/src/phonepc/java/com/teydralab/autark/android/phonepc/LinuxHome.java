package com.teydralab.autark.android.phonepc;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.os.Build;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * The phone's Linux on disk (docs/PHONE_RUNTIME.md): fetched once, checked, unpacked into the app's own folder outside backups,
 * filled with Node, git and the shell tools, and given this app version's Autark runtime.
 * Owns: <no_backup>/phonepc – root (the Linux), home (people's work, /root inside), tmp, logs – and the stamp that marks it complete. A
 * start that broke off begins again from nothing, because a half unpacked Linux cannot be told from a whole one; home stays then.
 * Never: runs on the main thread, keeps a download with a wrong hash, or touches a file outside its folder.
 */
final class LinuxHome {
    interface Note { void say(String line); }

    static final String RUNTIME = "opt/autark-runtime";
    static final String TOOLS = "opt/phonepc";
    private static final String RUNTIME_ASSET = "phonepc/autark-runtime.tgz";

    final File root;
    /** People's work: the runtime's data, workspaces, clones, sign-ins. Beside root, so no rebuild touches it; inside it is LinuxCommand.HOME. */
    final File home;
    final File temp;
    final File logs;
    private final Context context;
    private final File base;
    private final File nativeLibraries;

    LinuxHome(Context context) {
        this.context = context.getApplicationContext();
        base = new File(this.context.getNoBackupFilesDir(), "phonepc");
        root = new File(base, "root");
        home = new File(base, "home");
        temp = new File(base, "tmp");
        logs = new File(base, "logs");
        nativeLibraries = new File(this.context.getApplicationInfo().nativeLibraryDir);
        logs.mkdirs();
        temp.mkdirs();
        home.mkdirs();
    }

    /** Everything in place, or an exception that says what is not. */
    synchronized void prepare(Note note) throws IOException, InterruptedException {
        LinuxImage image = LinuxImage.forAbis(Build.SUPPORTED_ABIS);
        if (image == null) throw new IOException("this phone has a 32-bit processor");
        String stamp = image.stamp(assetHash());
        File mark = new File(base, "ready");
        if (mark.isFile() && stamp.equals(new String(Files.readAllBytes(mark.toPath()), StandardCharsets.UTF_8))) { resolver(); return; }
        Files.deleteIfExists(mark.toPath());
        remove(root.toPath());
        if (!root.mkdirs()) throw new IOException("cannot make " + root);

        long began = System.nanoTime();
        File archive = new File(base, "base.part");
        try {
            fetch(image, archive);
            note.say("base " + LinuxImage.VERSION + " " + image.arch + ": " + archive.length() + " bytes, hash right, " + since(began));
            try (InputStream in = new FileInputStream(archive)) { TarGz.read(in, new Unpack(root.toPath())); }
        } finally { archive.delete(); }
        resolver();

        began = System.nanoTime();
        List<String> add = new ArrayList<>(Arrays.asList("/sbin/apk", "--no-cache", "--no-progress", "add"));
        add.addAll(Arrays.asList(LinuxImage.PACKAGES));
        File log = new File(logs, "packages.log");
        int exit = run(add, log);
        if (exit != 0) throw new IOException("the package tool ended with " + exit + ": " + tail(log));
        note.say("packages " + String.join(" ", LinuxImage.PACKAGES) + ": " + since(began));

        began = System.nanoTime();
        try (InputStream in = context.getAssets().open(RUNTIME_ASSET)) { TarGz.read(in, new Unpack(new File(root, "opt").toPath())); }
        copyTools();
        note.say("runtime unpacked: " + since(began));
        note.say("bash started directly: " + direct(new File(root, "bin/bash")));
        Files.write(mark.toPath(), stamp.getBytes(StandardCharsets.UTF_8));
    }

    /** Runs a command in the Linux and writes what it says into `log`; the answer is its exit code. */
    int run(List<String> command, File log) throws IOException, InterruptedException {
        ProcessBuilder builder = new ProcessBuilder(LinuxCommand.argv(nativeLibraries, root, home, temp, command));
        builder.environment().clear();
        builder.environment().putAll(LinuxCommand.environment(nativeLibraries, temp));
        builder.directory(base).redirectErrorStream(true).redirectOutput(log);
        Process process = builder.start();
        process.getOutputStream().close();
        try { return process.waitFor(); }
        catch (InterruptedException stop) { process.destroy(); throw stop; }
    }

    /** What this phone says to a program from the app's own folder without proot: Android refuses it (SELinux, target 29 and newer). */
    private static String direct(File program) throws InterruptedException {
        try { return "allowed, exit " + new ProcessBuilder(program.getPath(), "-c", "true").redirectErrorStream(true).start().waitFor(); }
        catch (IOException refused) { return "refused: " + refused.getMessage(); }
    }

    /** Names are looked up the way the phone does it: Linux programs read /etc/resolv.conf, which Android does not have. */
    private void resolver() throws IOException {
        List<String> servers = new ArrayList<>();
        ConnectivityManager net = context.getSystemService(ConnectivityManager.class);
        Network active = net == null ? null : net.getActiveNetwork();
        LinkProperties link = active == null ? null : net.getLinkProperties(active);
        if (link != null) for (InetAddress server : link.getDnsServers()) if (!server.isLinkLocalAddress()) servers.add(server.getHostAddress());
        if (servers.isEmpty()) Collections.addAll(servers, "1.1.1.1", "9.9.9.9"); // only when the phone names none it can be asked by
        StringBuilder text = new StringBuilder();
        for (String server : servers.subList(0, Math.min(3, servers.size()))) text.append("nameserver ").append(server).append('\n');
        Path file = new File(root, "etc/resolv.conf").toPath();
        Files.deleteIfExists(file);
        Files.write(file, text.toString().getBytes(StandardCharsets.UTF_8));
    }

    private void fetch(LinuxImage image, File into) throws IOException {
        IOException last = null;
        for (int attempt = 0; attempt < 3; attempt++) {
            try { fetchOnce(image, into); return; } catch (IOException e) { last = e; into.delete(); }
        }
        throw last;
    }

    private static void fetchOnce(LinuxImage image, File into) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(image.url()).openConnection();
        connection.setConnectTimeout(20_000);
        connection.setReadTimeout(30_000);
        try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(into)) {
            MessageDigest digest = sha256();
            byte[] buffer = new byte[64 * 1024];
            long total = 0;
            for (int read; (read = in.read(buffer)) >= 0; ) {
                total += read;
                if (total > image.bytes) throw new IOException("the download is longer than it should be");
                digest.update(buffer, 0, read);
                out.write(buffer, 0, read);
            }
            if (total != image.bytes || !hex(digest).equals(image.sha256)) throw new IOException("the download is not the pinned one (" + total + " bytes)");
        } finally { connection.disconnect(); }
    }

    private String assetHash() throws IOException {
        MessageDigest digest = sha256();
        try (InputStream in = context.getAssets().open(RUNTIME_ASSET)) {
            byte[] buffer = new byte[64 * 1024];
            for (int read; (read = in.read(buffer)) >= 0; ) digest.update(buffer, 0, read);
        }
        return hex(digest);
    }

    /** The small scripts beside the runtime (assets/phonepc/tools). */
    private void copyTools() throws IOException {
        String[] names = context.getAssets().list("phonepc/tools");
        Path into = new File(root, TOOLS).toPath();
        Files.createDirectories(into);
        if (names != null) for (String name : names) {
            try (InputStream in = context.getAssets().open("phonepc/tools/" + name)) { Files.copy(in, into.resolve(name), java.nio.file.StandardCopyOption.REPLACE_EXISTING); }
        }
    }

    static String tail(File log) throws IOException {
        String text = log.isFile() ? new String(Files.readAllBytes(log.toPath()), StandardCharsets.UTF_8).trim() : "";
        return text.substring(Math.max(0, text.length() - 600));
    }

    private static String since(long began) { return (System.nanoTime() - began) / 100_000_000 / 10.0 + " s"; }

    private static MessageDigest sha256() {
        try { return MessageDigest.getInstance("SHA-256"); } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    private static String hex(MessageDigest digest) {
        StringBuilder text = new StringBuilder();
        for (byte b : digest.digest()) text.append(Character.forDigit(b >> 4 & 15, 16)).append(Character.forDigit(b & 15, 16));
        return text.toString();
    }

    /** Deletes a tree without following a link out of it. */
    private static void remove(Path top) throws IOException {
        if (!Files.exists(top, LinkOption.NOFOLLOW_LINKS)) return;
        Files.walkFileTree(top, new SimpleFileVisitor<Path>() {
            @Override public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes attrs) { dir.toFile().setExecutable(true, true); dir.toFile().setReadable(true, true); dir.toFile().setWritable(true, true); return FileVisitResult.CONTINUE; }
            @Override public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) throws IOException { Files.delete(file); return FileVisitResult.CONTINUE; }
            @Override public FileVisitResult postVisitDirectory(Path dir, IOException error) throws IOException { if (error != null) throw error; Files.delete(dir); return FileVisitResult.CONTINUE; }
        });
    }

    /** Writes an archive's entries below one folder; a folder on the way that is a link is refused, so nothing lands elsewhere. */
    private static final class Unpack implements TarGz.Sink {
        private final Path top;
        Unpack(Path top) throws IOException { this.top = top; Files.createDirectories(top); }

        @Override public void directory(String path, int mode) throws IOException {
            Path dir = place(path);
            if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) Files.createDirectory(dir);
            // The app stays able to write into it: "root" inside is only the app's own user.
            mode(dir, mode | 0700);
        }
        @Override public void file(String path, int mode, long size, InputStream content) throws IOException {
            Path file = place(path);
            Files.deleteIfExists(file);
            Files.copy(content, file);
            mode(file, mode | 0600);
        }
        @Override public void symlink(String path, String target) throws IOException {
            Path link = place(path);
            Files.deleteIfExists(link);
            Files.createSymbolicLink(link, java.nio.file.Paths.get(target));
        }
        @Override public void sameFile(String path, String earlier) throws IOException { // no hard links for apps: a copy
            Files.copy(place(earlier), place(path), java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.COPY_ATTRIBUTES, LinkOption.NOFOLLOW_LINKS);
        }
        private Path place(String path) throws IOException {
            Path at = top;
            String[] parts = path.split("/");
            for (int i = 0; i < parts.length - 1; i++) {
                at = at.resolve(parts[i]);
                if (Files.isSymbolicLink(at)) throw new IOException("a link on the way: " + path);
                if (!Files.isDirectory(at)) Files.createDirectory(at);
            }
            return at.resolve(parts[parts.length - 1]);
        }
        private static void mode(Path path, int mode) throws IOException {
            try { android.system.Os.chmod(path.toString(), mode & 0777); } catch (android.system.ErrnoException e) { throw new IOException(e); }
        }
    }
}
