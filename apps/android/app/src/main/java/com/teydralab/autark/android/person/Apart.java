// Owns: the border between a socket and My ID's one thread (24.12.2026): what comes in is put on that thread in its order, what goes out is
// written elsewhere in its order, so that a device that takes nothing for a minute holds neither the thread nor the other devices.
// Whoever sends more than this phone gets through, or takes less than it says, loses the connection and nothing else.
// A long message waits in the socket until everything before it was looked at: only then is it known whether its sender has proved its key.
// Never: looks into a frame, decides who may speak.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Pipe;
import java.util.ArrayDeque;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executor;

final class Apart implements Pipe, Pipe.Listener {
    /** Called on the dialling thread. If the event loop has ended, this thread still owns the raw pipe. */
    static void offer(Timers timers, Pipe pipe, Runnable take) {
        if (timers.set(take, 0) == null && pipe != null) pipe.close();
    }

    /** What may wait in one direction: two of the largest frames a list can have. */
    static final int ROOM = 16 * 1024 * 1024;
    static final int MOST = 1_024;
    /** A close waits for what goes out before it, and no longer than this. */
    static final long CLOSE_MS = 5_000;

    /** What waits in one direction. */
    private static final class Heap {
        private int count;
        private int bytes;
        /** False: there is no room for one more. */
        synchronized boolean takes(int length) {
            if (count >= MOST || bytes + length > ROOM) return false;
            count++;
            bytes += length;
            return true;
        }
        synchronized void gives(int length) { count--; bytes -= length; }
        synchronized boolean half() { return bytes > ROOM / 2 || count > MOST / 2; }
    }

    private final Pipe pipe;
    private final Timers timers;
    private final Executor io;
    /** Hears once that the connection is over, however it ended and whether anybody listened to it or not. */
    private final Runnable gone;
    private final Heap in = new Heap();
    private final Heap out = new Heap();
    private final ArrayDeque<Runnable> writes = new ArrayDeque<>();
    private boolean writing;
    private Pipe.Listener listener;
    /** This side closed it: what still comes in counts for nothing. */
    private boolean closing;
    private volatile Object end;
    private volatile boolean over;
    /** The other end has proved its key: from then on nobody is asked any more. */
    private volatile boolean proved;

    Apart(Pipe pipe, Timers timers, Executor io, Runnable gone) { this.pipe = pipe; this.timers = timers; this.io = io; this.gone = gone; }

    // ------------------------------------------------------------------ on My ID's thread

    @Override public void listen(Pipe.Listener listener) {
        this.listener = listener;
        pipe.listen(this);
        if (pipe.isClosed()) closed(); // it ended before anybody listened, and says so to nobody any more
    }
    @Override public boolean isClosed() { return closing || over || pipe.isClosed(); }
    @Override public boolean direct() { return pipe.direct(); }
    @Override public void sendText(String text) { write(text.length(), () -> pipe.sendText(text)); }
    @Override public void sendBinary(byte[] data) { write(data.length, () -> pipe.sendBinary(data)); }
    @Override public void close() { ends(pipe::close); }
    @Override public void close(int code) { ends(() -> pipe.close(code)); }
    @Override public boolean full() { return out.half(); }
    // beside what waits to be written, not behind it: a write that is stuck is what these two end
    @Override public void probe() { if (!isClosed()) io.execute(pipe::probe); }
    @Override public void checkAlive() { if (!isClosed()) io.execute(pipe::checkAlive); }

    private void write(int length, Runnable work) {
        if (isClosed()) return;
        if (!out.takes(length)) { ends(pipe::close); return; }
        next(() -> { try { work.run(); } finally { out.gives(length); } });
    }

    private void ends(Runnable work) {
        if (closing || over) return;
        closing = true;
        // Either the writer or the deadline may finish first. A blocked writer resumes when the deadline closes the pipe.
        end = timers.set(() -> io.execute(() -> { if (!pipe.isClosed()) pipe.close(); }), CLOSE_MS);
        boolean unheard = listener == null; // its end would be told to nobody
        next(() -> { try { if (!pipe.isClosed()) work.run(); } finally { if (unheard) closed(); } });
    }

    private void next(Runnable work) {
        synchronized (writes) {
            writes.add(work);
            if (writing) return;
            writing = true;
        }
        io.execute(this::writeAll);
    }

    private void writeAll() {
        while (true) {
            Runnable work;
            synchronized (writes) {
                work = writes.poll();
                if (work == null) { writing = false; return; }
            }
            try { work.run(); } catch (RuntimeException gone) { pipe.close(); }
        }
    }

    // ------------------------------------------------------------------ on the socket's thread

    /**
     * An honest device sends its list right behind its proof, and the proof may still wait for My ID's thread. So the question goes there
     * too, behind everything that came before it, and this thread reads on when it has its answer. My ID's thread never waits for this one.
     */
    @Override public boolean takes(long bytes) {
        if (proved || over) return proved;
        CountDownLatch answered = new CountDownLatch(1);
        Object asked = timers.set(() -> {
            try { proved = !closing && !over && listener != null && listener.takes(bytes); } finally { answered.countDown(); }
        }, 0);
        if (asked == null) return false; // My ID was switched off
        try { answered.await(); } catch (InterruptedException end) { Thread.currentThread().interrupt(); }
        return proved;
    }

    @Override public void message(byte[] data, boolean text) {
        if (over) return;
        if (!in.takes(data.length)) { pipe.close(); return; }
        timers.set(() -> {
            in.gives(data.length);
            if (!closing && !over && listener != null) listener.message(data, text);
        }, 0);
    }

    @Override public void closed() {
        Object posted = timers.set(() -> {
            if (over) return;
            over = true;
            if (end != null) timers.clear(end);
            gone.run();
            if (listener != null) listener.closed();
        }, 0);
        if (posted == null && end != null) timers.clear(end); // the service ended: no need to wait out the deadline
    }
}
