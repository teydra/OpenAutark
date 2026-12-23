package com.teydralab.autark.android.shell;

// One command of `adb shell`, `adb exec-out` or `adb install`: its stdin, stdout, stderr and exit code over a stream.
// Owns: the shell protocol (AOSP adb, shell_protocol.h: one byte what it is, four of length, the bytes), who closes which
// pipe, and what happens when one side leaves first. As with adbd the command gets SIGHUP when the PC closes the stream.
// Without the protocol that is also how the PC says "end of input" (adb exec-in 'cat > file'): there the command gets the
// rest of its input first and LAST_MS to finish.
// Never: starts the command (AdbServerSystem) or outlives it. There is no real terminal: when the PC asks for one, the
// command runs on pipes and AdbServerTerminal plays the line a person types on.

import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

final class AdbServerShell implements AdbServerServices.Service {
    private static final int STDIN = 0, STDOUT = 1, STDERR = 2, EXIT = 3, CLOSE_STDIN = 4;
    private static final int HEAD = 5;
    private static final int PIECE = 32 * 1024;
    /** From the end of its input to the hang-up, for a command without the protocol. */
    private static final int LAST_MS = 3_000;

    private final AdbServerServices services;
    private final AdbServerSystem.Command command;
    private final boolean protocol;
    private final AdbServerTerminal terminal;
    /** A frame of the protocol leaves whole; stdout and stderr have a thread each. */
    private final Object frame = new Object();
    /** Opens when it ended by itself: what it left running in the background stays, as with adbd. */
    private final CountDownLatch done = new CountDownLatch(1);

    AdbServerShell(AdbServerServices services, AdbServerSystem.Command command, boolean protocol, boolean terminal) {
        this.services = services;
        this.command = command;
        this.protocol = protocol;
        this.terminal = terminal ? new AdbServerTerminal() : null;
    }

    @Override public void run(AdbServerStream stream) throws InterruptedException {
        AdbServer.daemon("adb stdin " + stream.id, () -> feed(stream));
        Thread errors = command.stderr() == null ? null
            : AdbServer.daemon("adb stderr " + stream.id, () -> pump(stream, command.stderr(), STDERR));
        try {
            pump(stream, command.stdout(), STDOUT);
            if (errors != null) errors.join();
            int code = command.waitFor();
            done.countDown();
            if (protocol) say(stream, EXIT, new byte[] {0, 0, 0, 0, 0, (byte) code}, 1);
        } catch (IOException left) {
            // Nobody is there to hear the exit code.
        } finally {
            stream.finish();
            services.ended(command);
        }
    }

    /** Everything one of its outputs says, until it is closed by all that hold it or the other side left. */
    private void pump(AdbServerStream stream, InputStream output, int which) {
        try (InputStream from = output) {
            byte[] buffer = new byte[HEAD + PIECE];
            for (int read; (read = from.read(buffer, HEAD, PIECE)) >= 0; ) {
                if (terminal == null) {
                    say(stream, which, buffer, read);
                } else {
                    byte[] shown = terminal.shown(buffer, HEAD, read);
                    say(stream, which, shown, shown.length - HEAD);
                }
            }
        } catch (IOException left) {
            // Its next write tells the command: the pipe is closed.
        }
    }

    /** `buffer` has HEAD free bytes before the `length` that count. */
    private void say(AdbServerStream stream, int which, byte[] buffer, int length) throws IOException {
        if (length == 0) return;
        if (!protocol) {
            synchronized (frame) { stream.out.write(buffer, HEAD, length); }
            return;
        }
        buffer[0] = (byte) which;
        AdbPacket.put(buffer, 1, length);
        synchronized (frame) { stream.out.write(buffer, 0, HEAD + length); }
    }

    // ------------------------------------------------------------------ stdin

    private void feed(AdbServerStream stream) {
        try (OutputStream to = command.stdin()) {
            byte[] buffer = new byte[PIECE];
            if (!protocol) {
                for (int read; (read = stream.in.read(buffer)) >= 0; ) input(stream, to, buffer, read);
                AdbServer.close(to);
                if (terminal == null) done.await(LAST_MS, TimeUnit.MILLISECONDS);
                return;
            }
            byte[] head = new byte[HEAD];
            for (int kind; (kind = stream.in.read()) >= 0; ) {
                AdbPacket.fill(stream.in, head, 1, HEAD - 1);
                long length = AdbPacket.word(head, 1) & 0xffffffffL;
                while (length > 0) {
                    int read = stream.in.read(buffer, 0, (int) Math.min(length, PIECE));
                    if (read < 0) throw new EOFException();
                    length -= read;
                    if (kind == STDIN) input(stream, to, buffer, read);
                }
                if (kind == CLOSE_STDIN) AdbServer.close(to);
            }
        } catch (IOException over) {
            // The stream broke off inside a frame.
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        } finally {
            if (done.getCount() > 0 && stream.isGone()) command.hangUp();
        }
    }

    /** A command that closed its stdin is no error: what still comes for it is read and dropped. */
    private void input(AdbServerStream stream, OutputStream to, byte[] bytes, int length) throws IOException {
        if (terminal == null) {
            deliver(to, bytes, length);
            return;
        }
        AdbServerTerminal.Typed typed = terminal.typed(bytes, length);
        if (typed.echo.length > HEAD) say(stream, STDOUT, typed.echo, typed.echo.length - HEAD);
        if (typed.interrupt) command.interrupt();
        deliver(to, typed.lines, typed.lines.length);
        if (typed.end) AdbServer.close(to);
    }

    private static void deliver(OutputStream to, byte[] bytes, int length) {
        try {
            if (length == 0) return;
            to.write(bytes, 0, length);
            to.flush();
        } catch (IOException closed) {
            // Dropped, see above.
        }
    }
}
