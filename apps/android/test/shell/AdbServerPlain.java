package com.teydralab.autark.android.shell;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.file.attribute.FileTime;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * AdbServerSystem on a computer, for AdbServerTest: Java's own file calls, and commands that are small Java programs (TestCommand)
 * instead of a shell, because Windows has none. "/" is a folder of the test. Modes are what was asked for, not what the disk has.
 */
final class AdbServerPlain implements AdbServerSystem {
    final Path root;
    final Set<Process> running = ConcurrentHashMap.newKeySet();
    final java.util.Map<String, Integer> modes = new ConcurrentHashMap<>();
    /** A path here is refused with "Permission denied", a write to one here with "No space left on device". */
    volatile String forbidden = "", full = "";

    AdbServerPlain(Path root) { this.root = root; }

    @Override public String property(String name) { return "test-" + name.substring(name.lastIndexOf('.') + 1); }

    private Path at(String path) { return root.resolve(path.replaceFirst("^/+", "")); }

    private static Failure failure(IOException from) {
        if (from instanceof NoSuchFileException) return new Failure(Failure.ENOENT, "No such file or directory");
        if (from instanceof FileAlreadyExistsException) return new Failure(Failure.EEXIST, "File exists");
        return new Failure(5, "I/O error");
    }

    private void allow(String path) throws Failure {
        if (!forbidden.isEmpty() && path.startsWith(forbidden)) throw new Failure(13, "Permission denied");
    }

    @Override public Stat stat(String path, boolean follow) throws Failure {
        try {
            BasicFileAttributes from = follow ? Files.readAttributes(at(path), BasicFileAttributes.class)
                : Files.readAttributes(at(path), BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
            Stat stat = new Stat();
            stat.size = from.size();
            stat.mtime = from.lastModifiedTime().toMillis() / 1000;
            stat.mode = (from.isDirectory() ? Stat.DIRECTORY : Stat.REGULAR) | modes.getOrDefault(path, 0644);
            return stat;
        } catch (IOException none) {
            throw failure(none);
        }
    }

    @Override public String[] list(String path) {
        String[] names = at(path).toFile().list();
        return names == null ? new String[0] : names;
    }

    @Override public InputStream open(String path) throws Failure {
        allow(path);
        try {
            return Files.newInputStream(at(path));
        } catch (IOException none) {
            throw failure(none);
        }
    }

    @Override public OutputStream create(String path, int mode) throws Failure {
        allow(path);
        try {
            OutputStream file = Files.newOutputStream(at(path), StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE);
            modes.put(path, mode);
            if (full.isEmpty() || !path.startsWith(full)) return file;
            return new OutputStream() {
                @Override public void write(int one) throws IOException { throw new Failure(28, "No space left on device"); }
                @Override public void close() throws IOException { file.close(); }
            };
        } catch (IOException none) {
            throw failure(none);
        }
    }

    @Override public void mkdir(String path, int mode) throws Failure {
        allow(path);
        try {
            Files.createDirectory(at(path));
        } catch (IOException none) {
            throw failure(none);
        }
    }

    @Override public void remove(String path) throws Failure {
        allow(path);
        try {
            Files.delete(at(path));
        } catch (IOException none) {
            throw failure(none);
        }
    }

    @Override public void symlink(String target, String path) throws Failure { throw new Failure(13, "Permission denied"); }

    @Override public String readlink(String path) throws Failure { throw new Failure(22, "Invalid argument"); }

    @Override public void touch(String path, long seconds) {
        try {
            Files.setLastModifiedTime(at(path), FileTime.fromMillis(seconds * 1000));
        } catch (IOException none) {
            // As on the phone.
        }
    }

    @Override public Command start(String line, boolean ownStderr, String term) throws IOException {
        ProcessBuilder builder = new ProcessBuilder(List.of(new File(System.getProperty("java.home"), "bin/java").getPath(),
            "-Xmx32m", "-XX:TieredStopAtLevel=1", "-cp", System.getProperty("java.class.path"), AdbServerTest.TestCommand.class.getName(), line));
        builder.redirectErrorStream(!ownStderr);
        Process process = builder.start();
        running.add(process);
        return new Command() {
            @Override public OutputStream stdin() { return process.getOutputStream(); }
            @Override public InputStream stdout() { return process.getInputStream(); }
            @Override public InputStream stderr() { return ownStderr ? process.getErrorStream() : null; }
            @Override public int waitFor() throws InterruptedException { return process.waitFor(); }
            @Override public void interrupt() { process.destroy(); }
            @Override public void hangUp() { process.destroy(); }
            @Override public void kill() { process.destroyForcibly(); }
        };
    }

    @Override public Peer connect(String address) throws IOException { throw new IOException("no local sockets here"); }
}
