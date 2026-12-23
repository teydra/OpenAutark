package com.teydralab.autark.android.shell;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.TreeMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * One ADB byte stream between a PC's adb and the helper, as the numbered calls the app's link carries (op 'shell', the contract is in
 * apps/desktop/src/shared/api/methods-phone.ts): writes go out in the order of their numbers, waiting reads are filled lowest number first.
 * Owns: that order, how much may wait on each side, and the end, told to every call still open. Never: understands a byte of it, or lives on
 * without calls: a PC that is gone sends no more, and after 90 s of that the stream ends.
 */
final class ShellStream {
    /** Exactly one of the two, once. */
    interface Answer {
        /** A read's bytes (none: nothing came in its time), or null for a write that is taken. */
        void ok(byte[] data);
        /** The stream is over. */
        void ended();
    }

    /** The most bytes in one call, and the most that waits here for a read. */
    static final int MOST = 256 * 1024;
    /** Writes that may wait their turn; a PC sends one after another. */
    private static final int HELD = 16;
    static final long WAIT_MS = 50_000;
    private static final long IDLE_MS = 90_000;

    private static final class Call {
        final Answer answer;
        final byte[] data;
        final long until;
        Call(Answer answer, byte[] data, long until) { this.answer = answer; this.data = data; this.until = until; }
    }

    private final InputStream in;
    private final OutputStream out;
    private final Closeable cut;
    private final Runnable over;
    /** The two threads that use the streams; the last one to go frees them. */
    private final AtomicInteger using = new AtomicInteger(2);
    private final Object lock = new Object();
    private final TreeMap<Long, Call> reads = new TreeMap<>(), writes = new TreeMap<>();
    private final byte[] come = new byte[MOST];
    private int have;
    private long nextRead, nextWrite, heard = now();
    private boolean finished, closed;

    /** `cut` wakes whoever is blocked in the streams (a socket's shutdown), `over` frees them once nobody uses them any more. */
    ShellStream(InputStream in, OutputStream out, Closeable cut, Runnable over) {
        this.in = in; this.out = out; this.cut = cut; this.over = over;
    }

    ShellStream start() {
        thread("autark-shell-in", this::fill);
        thread("autark-shell-out", this::drain);
        thread("autark-shell-answer", this::hand);
        return this;
    }

    void read(long seq, long waitMs, Answer answer) {
        take(reads, seq, new Call(answer, null, now() + Math.max(0, Math.min(waitMs, WAIT_MS))));
    }

    void write(long seq, byte[] data, Answer answer) { take(writes, seq, new Call(answer, data, 0)); }

    private void take(TreeMap<Long, Call> calls, long seq, Call call) {
        boolean known;
        synchronized (lock) {
            heard = now();
            known = !closed && seq >= (calls == reads ? nextRead : nextWrite) && !calls.containsKey(seq) && calls.size() < HELD;
            if (known) { calls.put(seq, call); lock.notifyAll(); }
        }
        if (!known) { call.answer.ended(); close(); } // a call missing or twice cannot be made good
    }

    /** From the helper into `come`; waits while that is full, so a PC that does not read slows the phone's side down. */
    private void fill() {
        byte[] bytes = new byte[64 * 1024];
        try {
            for (int n; (n = in.read(bytes)) > 0; ) {
                synchronized (lock) {
                    while (!closed && MOST - have < n) lock.wait();
                    if (closed) return;
                    System.arraycopy(bytes, 0, come, have, n);
                    have += n;
                    lock.notifyAll();
                }
            }
        } catch (IOException | InterruptedException broken) {
            // the helper is gone: the same end as a clean one
        } finally {
            synchronized (lock) { finished = true; lock.notifyAll(); }
            leave();
        }
    }

    /** From the calls to the helper, in the order of their numbers. */
    private void drain() {
        try {
            for (;;) {
                Call call;
                synchronized (lock) {
                    while (!closed && !writes.containsKey(nextWrite)) lock.wait();
                    if (closed) return;
                    call = writes.get(nextWrite);
                }
                out.write(call.data);
                out.flush();
                synchronized (lock) { if (writes.remove(nextWrite) == null) return; nextWrite++; }
                call.answer.ok(null);
            }
        } catch (IOException | InterruptedException broken) {
            close();
        } finally {
            leave();
        }
    }

    /** Answers the reads, and ends what nobody asks for any more. */
    private void hand() {
        try {
            for (;;) {
                Call call;
                byte[] data = null;
                synchronized (lock) {
                    for (;;) {
                        if (closed) return;
                        long now = now(), idle = heard + IDLE_MS - now;
                        call = reads.get(nextRead);
                        if (call != null && (have > 0 || finished || now >= call.until)) {
                            if (have > 0 || !finished) data = Arrays.copyOf(come, have);
                            have = 0;
                            reads.remove(nextRead++);
                            lock.notifyAll();
                            break;
                        }
                        if (call == null && idle <= 0) break;
                        lock.wait(Math.max(1, call == null ? idle : call.until - now));
                    }
                }
                if (data == null) { if (call != null) call.answer.ended(); close(); return; }
                call.answer.ok(data);
            }
        } catch (InterruptedException stopped) {
            close();
        }
    }

    /** Any thread, more than once. */
    void close() {
        List<Call> open = new ArrayList<>();
        synchronized (lock) {
            if (closed) return;
            closed = true;
            open.addAll(reads.values());
            open.addAll(writes.values());
            reads.clear();
            writes.clear();
            lock.notifyAll();
        }
        try { cut.close(); } catch (IOException ignored) { /* cut already */ }
        for (Call call : open) call.answer.ended();
    }

    private void leave() { if (using.decrementAndGet() == 0) over.run(); }

    private static long now() { return System.nanoTime() / 1_000_000; }

    private static void thread(String name, Runnable work) {
        Thread thread = new Thread(work, name);
        thread.setDaemon(true);
        thread.start();
    }
}
