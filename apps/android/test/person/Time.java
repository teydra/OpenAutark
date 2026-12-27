package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Pipe;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.function.LongConsumer;

/** Test helper: My ID's one thread and its clock, both moved by the test, and pipes between two devices on that thread. */
final class Time implements Timers {
    private static final class Later {
        final long due;
        final Runnable work;
        Later(long due, Runnable work) { this.due = due; this.work = work; }
    }

    long at;
    /** Hears of every move of the clock. */
    LongConsumer moves = now -> {};
    private final List<Later> waiting = new ArrayList<>();
    private final ArrayDeque<Runnable> now = new ArrayDeque<>();

    Time(long at) { this.at = at; }

    @Override public Object set(Runnable work, long ms) {
        Later later = new Later(at + ms, work);
        waiting.add(later);
        return later;
    }
    @Override public void clear(Object timer) { waiting.remove(timer); }
    int waiting() { return waiting.size(); }

    /** An event for that thread, behind those that wait already. */
    void post(Runnable work) { now.add(work); }

    void settle() {
        for (int steps = 0; !now.isEmpty(); steps++) {
            if (steps > 100_000) throw new AssertionError("it never comes to rest");
            now.remove().run();
        }
    }

    /** Everything until then, in order. */
    void until(long end) {
        for (int steps = 0; step(end); steps++) if (steps > 100_000) throw new AssertionError("it never comes to rest");
        move(Math.max(at, end));
    }

    /** The next thing alone that is due until then, and what comes of it at once. False: nothing is. */
    boolean step(long end) {
        settle();
        Later next = null;
        for (Later one : waiting) if (next == null || one.due < next.due) next = one;
        if (next == null || next.due > end) return false;
        waiting.remove(next);
        move(Math.max(at, next.due));
        next.work.run();
        settle();
        return true;
    }

    private void move(long to) { at = to; moves.accept(to); }

    /** One end of a pipe. */
    final class End implements Pipe {
        private End other;
        private Listener listener;
        private boolean closed;
        /** So long a frame takes to this end; what has not come when the pipe closes is lost, as on a device that is slow to open it. */
        long slow;
        /** The number it was closed with; null: none was named. */
        Integer code;
        /** What came to this end, so that a test can look for what must not be there. */
        final List<byte[]> came = new ArrayList<>();
        /** The device at the other end takes less than is said to it. */
        boolean full;

        @Override public void listen(Listener listener) { this.listener = listener; }
        @Override public boolean isClosed() { return closed; }
        @Override public boolean full() { return other.full; }
        @Override public void sendText(String text) { send(text.getBytes(java.nio.charset.StandardCharsets.UTF_8), true); }
        @Override public void sendBinary(byte[] data) { send(data, false); }
        @Override public void close() { ends(null); }
        @Override public void close(int code) { ends(code); }

        private void send(byte[] data, boolean text) {
            if (closed) return;
            Runnable comes = () -> {
                if (other.closed) return;
                other.came.add(data);
                if (other.listener != null) other.listener.message(data, text);
            };
            if (other.slow > 0) set(comes, other.slow); else post(comes);
        }

        private void ends(Integer why) {
            if (closed) return;
            closed = true;
            post(() -> { if (listener != null) listener.closed(); });
            post(() -> {
                if (other.closed) return;
                other.closed = true;
                other.code = why;
                if (other.listener != null) other.listener.closed();
            });
        }
    }

    /** Both ends of a new pipe. */
    End[] pipe() {
        End[] both = { new End(), new End() };
        both[0].other = both[1];
        both[1].other = both[0];
        return both;
    }
}
