// Owns: the reading loop of the bubble's microphone (Mic) – it takes what the recorder has, hands it on in full blocks, and
// (19.12.2026, owner: every now and then a dictation records nothing, the next try works) sees to it that a take really
// hears: a recorder that gives no samples, only digital silence since it opened, or an error is closed and opened again,
// each time after a longer wait, at most TRIES times in a row. A live microphone is never exactly zero for that long, however
// quiet the room. Silence after it was heard is left alone: another app has the microphone then, and Android gives it back.
// ("Hey Autark"'s listener is asked for that silence too, WakeEar.mute: half a minute of it with nobody else recording is deaf.)
// A take is read every 10 ms. The listener runs all day (22.12.2026, owner: almost no battery): it sleeps REST_MS and then reads
// everything that came in, until quick() – the words were heard, and the take goes on with this microphone. A sleep, because a
// waiting read is woken by Android for every few ms of sound (AudioTrackShared.cpp, releaseBuffer), a position notice on two threads.
// Never: touches Android (Mic does), opens a second recorder beside the first, or hands on a block after stop().
package com.teydralab.autark.android.phoneuse;

import java.util.concurrent.locks.LockSupport;

final class LiveMic {
    /** One open recorder. */
    interface Recorder {
        /** Copies the samples there are now, without waiting for more; 0: none yet, below 0: it stopped answering. */
        int read(short[] into, int from, int count);
        void close();
    }

    /** Opens the microphone; null when it cannot be had now. */
    interface Opener { Recorder open(); }

    interface Sink { void heard(short[] block, int count); }

    interface Clock {
        long now();
        void pause(long ms) throws InterruptedException;
        /** A long pause, which stop() may cut short (LockSupport.unpark). */
        default void rest(long ms) throws InterruptedException { pause(ms); }
    }

    static final int BLOCK = 1_024;
    /** So long a recorder may give nothing before it is opened again; doubled with every try in a row. */
    static final long DEAD_MS = 500;
    static final int TRIES = 4;
    /** The wait before a recorder that broke, or could not be had, is opened again. */
    private static final long BROKEN_MS = 300;
    private static final long POLL_MS = 10;
    /** The listener's sleep: four wake-ups a second; the words are heard so much later at most. Mic's recorder keeps far more. */
    static final long REST_MS = 250;

    private final Opener opener;
    private final Sink sink;
    private final Runnable lost;
    private final Clock clock;
    /** "Hey Autark"'s listener: silence since every try is a microphone it cannot have (review of PR 837: it stayed open, deaf). */
    private final boolean listener;
    private volatile boolean running = true;
    /** Read seldom, all of it at once: the listener, until the words were heard. */
    private volatile boolean seldom;
    private volatile Thread reader;
    private volatile String why;

    /** `lost` runs once when the microphone cannot be brought back. */
    LiveMic(Opener opener, Sink sink, Runnable lost, Clock clock) { this(opener, sink, lost, clock, false); }

    /** `listener`: a recorder that stayed digitally silent after the last try is lost too – a take records the silence on,
     *  as the person may speak yet; a listener that hears nothing is no listener, and Android silences one this way when the
     *  app may not use the microphone from the background. */
    LiveMic(Opener opener, Sink sink, Runnable lost, Clock clock, boolean listener) {
        this.opener = opener;
        this.sink = sink;
        this.lost = lost;
        this.clock = clock;
        this.listener = listener;
        this.seldom = listener;
    }

    void stop() {
        running = false;
        LockSupport.unpark(reader); // it may be resting, and whoever stops it waits for it (MicRun); null is fine
    }

    /** From now on sound is handed on as it comes, as a take needs it. */
    void quick() { seldom = false; }

    /** Why the microphone was lost, for the log ("gave only silence", "gave no sound", "could not be opened", "broke"); null before. */
    String why() { return why; }

    /** Reads `first` (open already) until stop(); the Mic's own thread. */
    void run(Recorder first) {
        reader = Thread.currentThread();
        Recorder mic = first;
        short[] block = new short[BLOCK];
        int filled = 0;
        int tries = 0;
        boolean live = false; // this recorder gave a sample that is not zero
        long opened = clock.now();
        long last = opened;
        try {
            while (running) {
                int room = BLOCK - filled;
                int count = mic == null ? -1 : mic.read(block, filled, room);
                long now = clock.now();
                if (count > 0) {
                    last = now;
                    for (int i = filled; i < filled + count && !live; i++) if (block[i] != 0) { live = true; tries = 0; }
                    filled += count;
                    if (filled == BLOCK) {
                        filled = 0;
                        if (running) sink.heard(block, BLOCK);
                    }
                }
                if (seldom && count == room) continue; // more may wait behind it: judged is only a recorder read empty, however late this woke
                long wait = DEAD_MS << tries;
                boolean gone = count < 0 || now - last >= wait;
                boolean silent = !live && now - opened >= wait && (tries < TRIES || listener); // a take records the last silence on
                if (!gone && !silent) {
                    if (seldom) clock.rest(REST_MS);
                    else if (count == 0) clock.pause(POLL_MS);
                    continue;
                }
                if (tries == TRIES) {
                    why = mic == null ? "could not be opened" : count < 0 ? "broke" : gone ? "gave no sound" : "gave only silence";
                    if (running) lost.run();
                    return;
                }
                tries++;
                if (mic != null) mic.close(); // first: a second recorder beside it would share its fate
                mic = null;
                if (count < 0) { // at once it would only break again
                    for (long until = clock.now() + BROKEN_MS; running && clock.now() < until; ) clock.pause(POLL_MS);
                }
                if (!running) return;
                mic = opener.open();
                live = false;
                opened = last = clock.now();
            }
        } catch (InterruptedException end) {
            Thread.currentThread().interrupt();
        } finally {
            if (mic != null) mic.close();
        }
    }
}
