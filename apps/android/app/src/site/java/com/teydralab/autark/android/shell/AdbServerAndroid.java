package com.teydralab.autark.android.shell;

// The phone's side of AdbServerSystem: Android's own system calls, its shell, its local sockets.
// Owns: file calls with their real error numbers, commands in a session of their own with pipes of our own.
// Never: protocol. Runs as the shell user in the helper (app_process), Android 11 and later; the app's own process
// never makes one. The helper must not be started with nohup: commands would inherit that and survive their hang-up.

import android.annotation.TargetApi;
import android.net.LocalSocket;
import android.net.LocalSocketAddress;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructStat;

import java.io.File;
import java.io.FileDescriptor;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@TargetApi(30)
final class AdbServerAndroid implements AdbServerSystem {
    private static final String SHELL = "/system/bin/sh";
    private static final Pattern PID = Pattern.compile("pid=(\\d+)");
    /** The company whose agents it works for. */
    private final String device;

    AdbServerAndroid(String device) { this.device = device; }

    @Override public String property(String name) {
        switch (name) {
            case "ro.product.name": return Build.PRODUCT;
            case "ro.product.model": return Build.MODEL;
            case "ro.product.device": return Build.DEVICE;
            default: return "";
        }
    }

    // ------------------------------------------------------------------ files

    @Override public Stat stat(String path, boolean follow) throws Failure {
        try {
            StructStat from = follow ? Os.stat(path) : Os.lstat(path);
            Stat stat = new Stat();
            stat.dev = from.st_dev;
            stat.ino = from.st_ino;
            stat.size = from.st_size;
            stat.atime = from.st_atime;
            stat.mtime = from.st_mtime;
            stat.ctime = from.st_ctime;
            stat.mode = from.st_mode;
            stat.nlink = (int) from.st_nlink;
            stat.uid = from.st_uid;
            stat.gid = from.st_gid;
            return stat;
        } catch (ErrnoException refused) {
            throw failure(refused);
        }
    }

    @Override public String[] list(String path) {
        String[] names = new File(path).list();
        if (names == null) return new String[0];
        String[] all = new String[names.length + 2];
        all[0] = ".";
        all[1] = "..";
        System.arraycopy(names, 0, all, 2, names.length);
        return all;
    }

    @Override public InputStream open(String path) throws Failure {
        try {
            return new From(Os.open(path, OsConstants.O_RDONLY | OsConstants.O_CLOEXEC, 0));
        } catch (ErrnoException refused) {
            throw failure(refused);
        }
    }

    @Override public OutputStream create(String path, int mode) throws Failure {
        int write = OsConstants.O_WRONLY | OsConstants.O_CLOEXEC;
        try {
            FileDescriptor file;
            try {
                file = Os.open(path, write | OsConstants.O_CREAT | OsConstants.O_EXCL, mode);
            } catch (ErrnoException there) {
                if (there.errno != OsConstants.EEXIST) throw there;
                return new To(Os.open(path, write, 0));
            }
            try {
                // Past this process's umask. Shared storage has no modes of its own and may refuse.
                Os.fchmod(file, mode);
            } catch (ErrnoException noModes) {
                // As adbd: the file counts, not its mode.
            }
            return new To(file);
        } catch (ErrnoException refused) {
            throw failure(refused);
        }
    }

    @Override public void mkdir(String path, int mode) throws Failure {
        try {
            Os.mkdir(path, mode);
        } catch (ErrnoException refused) {
            throw failure(refused);
        }
        try {
            Os.chmod(path, mode);
        } catch (ErrnoException noModes) {
            // See create().
        }
    }

    @Override public void remove(String path) throws Failure {
        try {
            // Os has no public unlink, and remove() would take an empty folder too.
            if (OsConstants.S_ISDIR(Os.lstat(path).st_mode)) throw new ErrnoException("unlink", OsConstants.EISDIR);
            Os.remove(path);
        } catch (ErrnoException refused) {
            throw failure(refused);
        }
    }

    @Override public void symlink(String target, String path) throws Failure {
        try {
            Os.symlink(target, path);
        } catch (ErrnoException refused) {
            throw failure(refused);
        }
    }

    @Override public String readlink(String path) throws Failure {
        try {
            return Os.readlink(path);
        } catch (ErrnoException refused) {
            throw failure(refused);
        }
    }

    @Override public void touch(String path, long seconds) {
        new File(path).setLastModified(seconds * 1000);
    }

    private static Failure failure(ErrnoException from) {
        return new Failure(from.errno, Os.strerror(from.errno));
    }

    /** Reads a descriptor and owns it. Whoever reads closes: closing wakes no other thread. */
    private static final class From extends InputStream {
        private FileDescriptor file;

        From(FileDescriptor file) { this.file = file; }

        @Override public int read() throws IOException {
            byte[] one = new byte[1];
            return read(one, 0, 1) < 0 ? -1 : one[0] & 0xff;
        }

        @Override public int read(byte[] into, int at, int length) throws IOException {
            if (length == 0) return 0;
            if (file == null) throw new IOException("closed");
            while (true) {
                try {
                    int read = Os.read(file, into, at, length);
                    return read == 0 ? -1 : read;
                } catch (ErrnoException refused) {
                    if (refused.errno != OsConstants.EINTR) throw failure(refused);
                }
            }
        }

        @Override public void close() {
            FileDescriptor open = file;
            file = null;
            shut(open);
        }
    }

    /** Writes a descriptor and owns it. */
    private static final class To extends OutputStream {
        private FileDescriptor file;

        To(FileDescriptor file) { this.file = file; }

        @Override public void write(int one) throws IOException { write(new byte[] {(byte) one}, 0, 1); }

        @Override public void write(byte[] from, int at, int length) throws IOException {
            if (file == null) throw new IOException("closed");
            while (length > 0) {
                try {
                    int written = Os.write(file, from, at, length);
                    at += written;
                    length -= written;
                } catch (ErrnoException refused) {
                    if (refused.errno != OsConstants.EINTR) throw failure(refused);
                }
            }
        }

        @Override public void close() throws IOException {
            FileDescriptor open = file;
            file = null;
            if (open == null) return;
            try {
                Os.close(open);
            } catch (ErrnoException refused) {
                throw failure(refused);
            }
        }
    }

    private static void shut(FileDescriptor file) {
        if (file == null) return;
        try {
            Os.close(file);
        } catch (ErrnoException already) {
            // It is gone either way.
        }
    }

    // ------------------------------------------------------------------ commands

    /**
     * Pipes of our own instead of Process's streams: those are emptied and closed as soon as the command itself ends, and
     * what a child of it says afterwards would be lost.
     */
    @Override public Command start(String line, boolean ownStderr, String term) throws IOException {
        // adbd's own umask is 0 and its commands have it too; ours stays, for the files the helper keeps to itself.
        ProcessBuilder builder = line.isEmpty()
            ? new ProcessBuilder(SHELL, "-c", "umask 0; exec setsid " + SHELL)
            : new ProcessBuilder(SHELL, "-c", "umask 0; exec setsid " + SHELL + " -c \"$1\"", SHELL, line);
        builder.directory(new File("/"));
        Map<String, String> env = builder.environment();
        // The helper's own: every app_process a command starts would load the app instead of its jar.
        env.remove("CLASSPATH");
        env.put(AgentProcesses.MARK, String.valueOf(device)); // so that what stays behind ends with the person's switch
        env.putIfAbsent("HOME", "/");
        env.putIfAbsent("LOGNAME", "shell");
        env.putIfAbsent("USER", "shell");
        env.putIfAbsent("SHELL", SHELL);
        env.putIfAbsent("HOSTNAME", Build.DEVICE);
        env.put("TMPDIR", "/data/local/tmp");
        env.put("TERM", term == null || term.isEmpty() ? "dumb" : term);

        ParcelFileDescriptor[] stdin = null, stdout = null, stderr = null;
        try {
            stdin = ParcelFileDescriptor.createPipe();
            stdout = ParcelFileDescriptor.createPipe();
            stderr = ownStderr ? ParcelFileDescriptor.createPipe() : null;
            builder.redirectInput(ProcessBuilder.Redirect.from(named(stdin[0])));
            builder.redirectOutput(ProcessBuilder.Redirect.to(named(stdout[1])));
            if (ownStderr) builder.redirectError(ProcessBuilder.Redirect.to(named(stderr[1])));
            else builder.redirectErrorStream(true);
            Process process = builder.start();
            return new Running(process, new To(Os.dup(stdin[1].getFileDescriptor())),
                new From(Os.dup(stdout[0].getFileDescriptor())),
                ownStderr ? new From(Os.dup(stderr[0].getFileDescriptor())) : null);
        } catch (ErrnoException none) {
            throw failure(none);
        } finally {
            // The command has its ends and we have copies of ours; one left open here would keep a pipe open for ever.
            for (ParcelFileDescriptor[] pipe : new ParcelFileDescriptor[][] {stdin, stdout, stderr}) {
                if (pipe != null) for (ParcelFileDescriptor end : pipe) AdbServer.close(end);
            }
        }
    }

    private static File named(ParcelFileDescriptor end) { return new File("/proc/self/fd/" + end.getFd()); }

    private static final class Running implements Command {
        private final Process process;
        private final int pid;
        private final OutputStream stdin;
        private final InputStream stdout, stderr;

        Running(Process process, OutputStream stdin, InputStream stdout, InputStream stderr) {
            this.process = process;
            this.stdin = stdin;
            this.stdout = stdout;
            this.stderr = stderr;
            // "Process[pid=1234, …": Process.pid() is younger than the phones this runs on.
            Matcher found = PID.matcher(process.toString());
            this.pid = found.find() ? Integer.parseInt(found.group(1)) : -1;
        }

        @Override public OutputStream stdin() { return stdin; }
        @Override public InputStream stdout() { return stdout; }
        @Override public InputStream stderr() { return stderr; }
        @Override public int waitFor() throws InterruptedException { return process.waitFor(); }
        @Override public void interrupt() { signal(OsConstants.SIGINT); }
        @Override public void hangUp() { signal(OsConstants.SIGHUP); }

        @Override public void kill() {
            signal(OsConstants.SIGKILL);
            if (pid <= 0) {
                process.destroy();
                return;
            }
            // Children that made themselves a group of their own are still in the command's session.
            String[] all = new File("/proc").list();
            for (String name : all == null ? new String[0] : all) {
                if (Character.isDigit(name.charAt(0)) && session(name) == pid) send(Integer.parseInt(name), OsConstants.SIGKILL);
            }
        }

        private void signal(int signal) {
            if (pid <= 0) return;
            // The group exists once setsid ran, a moment after the start; until then there is only the process.
            if (!send(-pid, signal) && process.isAlive()) send(pid, signal);
        }

        private static boolean send(int pid, int signal) {
            try {
                Os.kill(pid, signal);
                return true;
            } catch (ErrnoException gone) {
                return false;
            }
        }

        /** The sixth word of /proc/<pid>/stat; the second one, the name, may hold spaces and brackets. */
        private static int session(String pid) {
            try {
                String stat = new String(Files.readAllBytes(Paths.get("/proc", pid, "stat")));
                return Integer.parseInt(stat.substring(stat.lastIndexOf(')') + 2).split(" ")[3]);
            } catch (IOException | RuntimeException gone) {
                return -1;
            }
        }
    }

    // ------------------------------------------------------------------ local sockets

    @Override public Peer connect(String address) throws IOException {
        int colon = address.indexOf(':');
        String kind = address.substring(0, colon);
        LocalSocketAddress.Namespace space = kind.equals("localabstract") ? LocalSocketAddress.Namespace.ABSTRACT
            : kind.equals("localreserved") ? LocalSocketAddress.Namespace.RESERVED : LocalSocketAddress.Namespace.FILESYSTEM;
        LocalSocket socket = new LocalSocket();
        try {
            socket.connect(new LocalSocketAddress(address.substring(colon + 1), space));
        } catch (IOException refused) {
            socket.close();
            throw refused;
        }
        return new Peer() {
            @Override public InputStream in() throws IOException { return socket.getInputStream(); }
            @Override public OutputStream out() throws IOException { return socket.getOutputStream(); }
            @Override public void close() throws IOException {
                try {
                    // Closing alone wakes nobody who is reading it.
                    socket.shutdownInput();
                    socket.shutdownOutput();
                } catch (IOException already) {
                    // The other side was first.
                }
                socket.close();
            }
        };
    }
}
