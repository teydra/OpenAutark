// THROWAWAY (ci/hey-switches-*, never merged): the emulator's own microphone breaks while the screen is on, so the sound comes from the
// runner over a socket (probe/cable.py). Android's real recorder stays open beside it: its rights and its silencing are the app's own.
package com.teydralab.autark.android.phoneuse;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;

final class CableMic implements LiveMic.Recorder {
    private static final boolean on = true;
    static InetSocketAddress runner = new InetSocketAddress("10.0.2.2", 8126);

    private static final int KEPT = SpokenAudio.RATE * 2; // samples, as the listener's own recorder keeps (Mic.LISTENER_BYTES)
    /** Without a sample for so long it was closed for the stall (LiveMic.DEAD_MS is 500); so long the line then waits for the next recorder. */
    private static final long STALL_MS = 400, WAITS_MS = 1_500;

    /** One line to the runner, with what came over it and was not read yet. */
    private static final class Line {
        final short[] ring = new short[KEPT];
        long in, out, read = System.nanoTime();
        volatile boolean closed, broke;
        volatile Socket socket;

        Line() {
            Thread thread = new Thread(this::fill, "test-cable"); // never on the main thread, where Android forbids it
            thread.setDaemon(true);
            thread.start();
        }

        private void fill() {
            try (Socket mine = new Socket()) {
                socket = mine;
                mine.connect(runner, 3000);
                InputStream from = mine.getInputStream();
                byte[] bytes = new byte[1280];
                int have = 0;
                while (!closed) {
                    int got = from.read(bytes, have, bytes.length - have);
                    if (got < 0) throw new IOException("the cable ended");
                    have += got;
                    int whole = have / 2;
                    synchronized (ring) {
                        for (int i = 0; i < whole; i++) ring[(int) (in++ % KEPT)] = (short) ((bytes[2 * i] & 0xff) | bytes[2 * i + 1] << 8);
                        if (in - out > KEPT) { log("cable: " + (in - out - KEPT) + " samples lost"); out = in - KEPT; }
                    }
                    if (have % 2 == 1) bytes[0] = bytes[have - 1];
                    have %= 2;
                }
            } catch (IOException gone) {
                broke = true;
                if (!closed) log("cable: " + gone.getMessage());
            }
        }

        /** Not on the caller's thread: a socket is never closed on the main thread. */
        void end() {
            closed = true;
            Socket mine = socket;
            if (mine != null) new Thread(() -> { try { mine.close(); } catch (IOException ignored) { /* gone already */ } }, "test-cable-end").start();
        }
    }

    private static Line left; // of a recorder closed for a stall
    private final Line line;
    private final LiveMic.Recorder real;

    private static void log(String line) { android.util.Log.i("autark", line); }

    CableMic(LiveMic.Recorder real) {
        this.real = real;
        synchronized (CableMic.class) {
            Line had = left;
            left = null;
            if (had != null && !had.broke) {
                long ms;
                synchronized (had.ring) { ms = (System.nanoTime() - had.read) / 1_000_000; had.read = System.nanoTime(); }
                log("cable: stood still, read on after " + ms + " ms");
                line = had;
            } else line = new Line();
        }
    }

    @Override public int read(short[] into, int from, int count) {
        synchronized (line.ring) {
            int now = (int) Math.min(count, line.in - line.out);
            for (int i = 0; i < now; i++) into[from + i] = line.ring[(int) (line.out++ % KEPT)];
            if (now > 0) line.read = System.nanoTime();
            return now > 0 ? now : line.broke || !on ? -1 : 0;
        }
    }

    @Override public void close() {
        real.close();
        boolean stood;
        synchronized (line.ring) { stood = on && !line.broke && line.in == line.out && System.nanoTime() - line.read >= STALL_MS * 1_000_000; }
        if (!stood) { line.end(); return; }
        synchronized (CableMic.class) { left = line; }
        Thread late = new Thread(() -> {
            try { Thread.sleep(WAITS_MS); } catch (InterruptedException ignored) { /* then it ends now */ }
            synchronized (CableMic.class) {
                if (left != line) return;
                left = null;
            }
            line.end();
        }, "test-cable-wait");
        late.setDaemon(true);
        late.start();
    }
}
