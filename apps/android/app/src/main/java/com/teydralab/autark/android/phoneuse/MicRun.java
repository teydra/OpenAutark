// Owns: one recording of the bubble's microphone on a thread of its own (LiveMic reads there), and its end: stop() comes back
// once the recorder is released, so whoever opens the microphone next finds it free (19.12.2026: two recorders on it at the
// same moment are the likeliest way to a take that hears nothing). Pure Java (WakeEarTest runs it); Mic gives it Android's
// recorder. Never: opens a second recorder beside the first, or lets a late stop() end a later recording.
package com.teydralab.autark.android.phoneuse;

final class MicRun implements MicSource {
    /** A recorder is released within a few ms; one that hangs must not hang the bubble for good. */
    static final long RELEASE_MS = 3_000;

    private final LiveMic.Opener first;
    private final LiveMic.Opener again;
    private final LiveMic.Clock clock;
    private final boolean listener;
    private LiveMic live;
    /** The last recording, for why() after it was lost. */
    private volatile LiveMic last;
    private Thread reader;

    MicRun(LiveMic.Opener first, LiveMic.Opener again, LiveMic.Clock clock) { this(first, again, clock, false); }

    /** `listener`: "Hey Autark"'s, which loses a microphone that stays silent (LiveMic). */
    MicRun(LiveMic.Opener first, LiveMic.Opener again, LiveMic.Clock clock, boolean listener) {
        this.first = first;
        this.again = again;
        this.clock = clock;
        this.listener = listener;
    }

    @Override public String why() {
        LiveMic mine = last;
        return mine == null ? "could not be opened" : mine.why();
    }

    @Override public synchronized boolean start(Sink sink, Runnable lost) {
        if (live != null) return true;
        last = null;
        LiveMic.Recorder recorder = first.open();
        if (recorder == null) return false;
        LiveMic mine = new LiveMic(again, sink::heard, lost, clock, listener);
        live = mine;
        last = mine;
        reader = new Thread(() -> mine.run(recorder), "autark-mic");
        reader.setDaemon(true);
        reader.start();
        return true;
    }

    @Override public void quick() {
        LiveMic mine = last;
        if (mine != null) mine.quick();
    }

    /** Returns once the last block was handed on and the recorder is released. */
    @Override public void stop() {
        Thread thread;
        synchronized (this) {
            if (live != null) live.stop();
            live = null;
            thread = reader;
            reader = null;
        }
        if (thread == null || thread == Thread.currentThread()) return;
        try { thread.join(RELEASE_MS); } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
    }
}
