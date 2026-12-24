// THROWAWAY (branch ci/hey-unclear-*, never merged): the lit emulator's own microphone breaks (pcm_readi: I/O error), so in lit cases the
// test sound comes from the runner over a socket (probe/cable.py), in the place of Android's AudioRecord. Everything after Mic is the app.
package com.teydralab.autark.android.phoneuse;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;

final class CableMic implements LiveMic.Recorder {
    /** Whether the microphone is the cable now; a recorder of the other kind then says that it broke, and LiveMic opens the right one. */
    static volatile boolean on;

    private static final int KEPT = SpokenAudio.RATE * 2; // samples, as the listener's own recorder keeps (Mic.LISTENER_BYTES)
    private final short[] ring = new short[KEPT];
    private long in, out;
    private volatile boolean closed, broke;
    private volatile Socket socket;

    CableMic() {
        Thread thread = new Thread(this::fill, "test-cable"); // never on the main thread, where Android forbids it
        thread.setDaemon(true);
        thread.start();
    }

    private void fill() {
        try (Socket mine = new Socket()) {
            socket = mine;
            mine.connect(new InetSocketAddress("10.0.2.2", 8126), 3000);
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
                    if (in - out > KEPT) { TestLink.log("cable: " + (in - out - KEPT) + " samples lost"); out = in - KEPT; }
                }
                if (have % 2 == 1) bytes[0] = bytes[have - 1];
                have %= 2;
            }
        } catch (IOException gone) {
            broke = true;
            if (!closed) TestLink.log("cable: " + gone.getMessage());
        }
    }

    @Override public int read(short[] into, int from, int count) {
        synchronized (ring) {
            int now = (int) Math.min(count, in - out);
            for (int i = 0; i < now; i++) into[from + i] = ring[(int) (out++ % KEPT)];
            return now > 0 ? now : broke || !on ? -1 : 0;
        }
    }

    @Override public void close() {
        closed = true;
        Socket mine = socket;
        if (mine != null) new Thread(() -> { try { mine.close(); } catch (IOException ignored) { /* gone already */ } }, "test-cable-end").start();
    }
}
