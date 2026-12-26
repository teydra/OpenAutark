// Owns: My ID's one thread (24.12.2026). Everything of the person's connections runs on it, one after the other, as on the desktop's one
// thread: what a socket or a page says is put here with set(work, 0). Beside it the threads that may wait – for a connection that opens
// and for a frame that goes out – so that a network that hangs never holds My ID.
// Never: the main thread, a file or a key of its own.
package com.teydralab.autark.android.person;

import java.util.concurrent.Executor;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

public final class Loop implements Timers {
    private final ScheduledThreadPoolExecutor one = new ScheduledThreadPoolExecutor(1, named("autark-my-id"));
    private final ThreadPoolExecutor waiting = new ThreadPoolExecutor(0, Integer.MAX_VALUE, 10, TimeUnit.SECONDS, new SynchronousQueue<>(), named("autark-my-id-io"));

    public Loop() { one.setRemoveOnCancelPolicy(true); }

    private static ThreadFactory named(String name) {
        return work -> {
            Thread thread = new Thread(work, name);
            thread.setDaemon(true);
            return thread;
        };
    }

    /** Work that throws ends alone: a mistake in one event must not take the thread from everything behind it. */
    @Override public Object set(Runnable work, long ms) {
        try { return one.schedule(work, Math.max(0, ms), TimeUnit.MILLISECONDS); }
        catch (RejectedExecutionException over) { return null; } // My ID was switched off
    }

    @Override public void clear(Object timer) { if (timer instanceof Future) ((Future<?>) timer).cancel(false); }

    /** For what may take a while. How many run at once is bounded by whoever gives them: one per pipe, one per dial. */
    public Executor io() {
        return work -> { try { waiting.execute(work); } catch (RejectedExecutionException over) { /* switched off */ } };
    }

    /** What was set before still runs, so that a line that hangs in its closing is ended; nothing new begins, and then the threads end. */
    public void stop() {
        one.shutdown();
        waiting.shutdown();
    }
}
