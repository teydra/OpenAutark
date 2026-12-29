// Owns: the one thread of finding (29.12.2026): what a relay, a page or a timer says runs here, one after the other. Its timers count
// the time the phone slept too: while the processor sleeps nothing here wakes it, and whatever wakes it (a frame, Android's alarm)
// first finds everything that fell due meanwhile. Beside it the threads that may wait for a network.
// Never: a wake lock or an alarm (KeepAlive), or the main thread.
package com.teydralab.autark.android.relay.find;

import java.util.PriorityQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

public final class Due {
    /** Milliseconds: `elapsed` since some start, going on in sleep (Android: SystemClock.elapsedRealtime); `wall` since 1970. */
    public interface Time {
        long elapsed();
        long wall();
        /** Real milliseconds that `ms` take; a test's clock may run faster. */
        default long real(long ms) { return ms; }
    }

    /** Something that comes; off() takes it back. */
    static final class Timer implements Comparable<Timer> {
        private final long at, number;
        private Runnable work;
        private Timer(long at, long number, Runnable work) { this.at = at; this.number = number; this.work = work; }
        @Override public int compareTo(Timer other) { return at != other.at ? Long.compare(at, other.at) : Long.compare(number, other.number); }
    }

    final Time time;
    private final PriorityQueue<Timer> queue = new PriorityQueue<>();
    private final ExecutorService waiting = new ThreadPoolExecutor(0, 64, 10, TimeUnit.SECONDS, new SynchronousQueue<>(), work -> named(work, "autark-find-io"));
    private final Thread thread = named(this::run, "autark-find");
    private long count;
    private boolean stopped;

    public Due(Time time) {
        this.time = time;
        thread.start();
    }

    private static Thread named(Runnable work, String name) {
        Thread thread = new Thread(work, name);
        thread.setDaemon(true);
        return thread;
    }

    public void post(Runnable work) { after(0, work); }

    synchronized Timer after(long ms, Runnable work) {
        Timer timer = new Timer(time.elapsed() + Math.max(0, ms), count++, work);
        if (stopped) return timer;
        queue.add(timer);
        notifyAll();
        return timer;
    }

    /** `timer` may be null or over. */
    synchronized void off(Timer timer) {
        if (timer == null) return;
        timer.work = null;
        queue.remove(timer);
    }

    /** For what may take a while. False: too much runs already, or this is over. */
    boolean io(Runnable work) {
        try { waiting.execute(work); return true; }
        catch (RejectedExecutionException full) { return false; }
    }

    public synchronized void stop() {
        stopped = true;
        queue.clear();
        waiting.shutdown();
        notifyAll();
    }

    private void run() {
        while (true) {
            Runnable work;
            synchronized (this) {
                while (true) {
                    if (stopped) return;
                    Timer first = queue.peek();
                    long left = first == null ? 0 : first.at - time.elapsed();
                    if (first != null && left <= 0) {
                        queue.poll();
                        work = first.work;
                        break;
                    }
                    try { wait(first == null ? 0 : Math.max(1, time.real(left))); } catch (InterruptedException over) { return; }
                }
            }
            if (work == null) continue;
            try { work.run(); } catch (RuntimeException mistake) { /* one event's mistake must not end the thread for all that follow */ }
        }
    }
}
