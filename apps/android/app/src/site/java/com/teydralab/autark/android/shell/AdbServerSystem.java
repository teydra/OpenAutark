package com.teydralab.autark.android.shell;

// What AdbServer needs from the system it runs on: files with their modes and errors, commands, local sockets.
// Owns: that boundary, so the protocol itself runs on any Java and is tested there.
// Never: protocol. The phone's side of it is AdbServerAndroid.java.

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

interface AdbServerSystem {
    /** A system property such as ro.product.model; "" when there is none. */
    String property(String name);

    /** `follow`: of what a link points to. */
    Stat stat(String path, boolean follow) throws Failure;

    /** The names in a folder, also "." and "..", as readdir gives them; empty when it cannot be read. */
    String[] list(String path);

    /** Its reads fail with Failure. */
    InputStream open(String path) throws Failure;

    /** A new file with exactly this mode, or the existing one (a device), as it is. Its writes fail with Failure. */
    OutputStream create(String path, int mode) throws Failure;

    void mkdir(String path, int mode) throws Failure;

    void remove(String path) throws Failure;

    void symlink(String target, String path) throws Failure;

    /** Where a link points to. */
    String readlink(String path) throws Failure;

    /** Sets when a file was last changed; quietly nothing where that is not possible. */
    void touch(String path, long seconds);

    /** Runs `line` in the system's shell, in a session of its own; "" is a shell that reads its commands from stdin. */
    Command start(String line, boolean ownStderr, String term) throws IOException;

    /** A socket on this system: localabstract:, localfilesystem: or localreserved: and its name. */
    Peer connect(String address) throws IOException;

    /** What stat(2) says. Times are in seconds. */
    final class Stat {
        long dev, ino, size, atime, mtime, ctime;
        int mode, nlink, uid, gid;

        static final int TYPE = 0170000, DIRECTORY = 0040000, REGULAR = 0100000, LINK = 0120000;

        boolean is(int type) { return (mode & TYPE) == type; }
    }

    /** A call the system refused: its error number, and as message its words ("Permission denied"). */
    final class Failure extends IOException {
        private static final long serialVersionUID = 1;
        static final int ENOENT = 2, EEXIST = 17;
        final int errno;

        Failure(int errno, String message) {
            super(message);
            this.errno = errno;
        }
    }

    /** A running command. Whoever reads or writes a stream closes it. */
    interface Command {
        OutputStream stdin();
        InputStream stdout();
        /** Null when stderr goes into stdout. */
        InputStream stderr();
        /** Its exit code; 128 and the signal's number when a signal ended it. */
        int waitFor() throws InterruptedException;
        /** SIGINT to it and its children: Ctrl-C. */
        void interrupt();
        /** SIGHUP to it and its children: whoever started it is gone. */
        void hangUp();
        /** SIGKILL to it and its children. */
        void kill();
    }

    interface Peer extends Closeable {
        InputStream in() throws IOException;
        OutputStream out() throws IOException;
    }
}
