// Owns: the live ear: while a take runs, a small recognizer on the phone (Model) listens along, so an order is noticed in the middle
// of running speech ("… ruf bitte Anna an, weil …") and not only at the next pause, and so that a room that is never quiet (a
// television) still shows when nobody says anything new. One LiveEar a take: start, feed each block, stop. Its own thread hands the
// sound on; the microphone's thread only leaves a copy and is back at once, and sound the model is too slow for is dropped, never
// waited for. A recognizer that ends by itself begins again; one that cannot is said once (none), and the take goes on as without.
// Pure Java (LiveEarTest); the recognizer itself is VoskEar, and LiveEars puts both together.
// Never: decides, keeps sound, opens the microphone, holds anything after stop(), or gives its words out as the person's: they are
// often wrong. They only say when a look at the real words is worth it.
package com.teydralab.autark.android.phoneuse;

import java.util.Arrays;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;

final class LiveEar {
    /** What the take's owner hears of it, on the thread the model answers on (VoskEar: the ear's own). Nothing after stop(). */
    interface Heard {
        /** An order sounded just now; `words`: all of the take so far, as this ear understood it (a hint, for no eye). */
        void order(CommandWords.Kind kind, String words);
        /** No words will come (any more) in this take: it goes on exactly as without a live ear. At most once. */
        void none();
    }

    /** A recognizer that is fed sound (16 kHz) and answers with a line that grows. Called on the ear's own thread only. */
    interface Model {
        /** Listens from here on; false: this phone has none, or not for its languages. */
        boolean begin(Told told) throws Exception;
        /** May wait, but lets go when the thread is interrupted. */
        void sound(short[] block, int count) throws Exception;
        /** Lets everything go. Also without a begin, and twice. */
        void end();
    }

    /** What a Model answers, from any thread. */
    interface Told {
        /** The open line as it reads now. */
        void line(String text);
        /** The line is finished and reads so ("": as it stood); the next one begins. */
        void closed(String text);
        /** It hears no more. `again`: it may be begun anew. */
        void over(boolean again);
    }

    /** Blocks that may wait while the model is loaded or behind, about 6 s of LiveMic's: beyond that the oldest goes. */
    static final int WAITING = 100;
    /** A recognizer that ends this often in a row within SOON_MS of its begin is left alone for the take. */
    static final int TRIES = 3;
    static final long SOON_MS = 2_000;
    /** Between an end and the next begin. */
    static final long REST_MS = 200;

    private final Model model;
    private final LiveWords words;
    private final Heard heard;
    private final LongSupplier clock;
    private final ArrayBlockingQueue<short[]> waiting = new ArrayBlockingQueue<>(WAITING);
    /** Guarded by this, as `words`. Each begin is a round of its own: a late answer of the one before counts no more. */
    private int round, tries;
    private long began;
    private boolean over, again, worked;
    private volatile boolean stopped;
    private Thread thread;

    /** `clock`: the same as the turn's (SystemClock.elapsedRealtime). */
    LiveEar(Model model, CommandWords commands, Heard heard, LongSupplier clock) {
        this.model = model;
        this.words = new LiveWords(commands);
        this.heard = heard;
        this.clock = clock;
    }

    /** With the take. Back at once. */
    synchronized void start() {
        if (thread != null || stopped) return;
        thread = new Thread(this::listen, "autark-live-ear");
        thread.setDaemon(true);
        thread.start();
    }

    /** The microphone's thread: the next sound of the take. Never waits. */
    void feed(short[] block, int count) {
        if (stopped || count <= 0) return;
        short[] copy = Arrays.copyOf(block, count);
        while (!waiting.offer(copy)) waiting.poll();
    }

    /** With the take's end, however it ends. Back at once; nothing is heard after it. */
    void stop() {
        synchronized (this) {
            if (stopped) return;
            stopped = true;
            round++;
            if (thread != null) thread.interrupt(); // its last act is model.end()
        }
        waiting.clear();
    }

    /** Whether it can say anything about quiet: it listens now and has understood a word of this take before. */
    synchronized boolean hears() { return worked && !stopped && !over; }

    /** When it last heard a new word (the clock's time), -1: none yet. Worth something only while hears(). */
    synchronized long newAt() { return words.newAt(); }

    /** All of the take so far as it understood it: a hint, for no eye. */
    synchronized String soFar() { return words.soFar(); }

    private void listen() {
        try {
            while (!stopped) {
                Told told = round();
                if (!model.begin(told)) break;
                boolean ended = hand();
                model.end();
                if (stopped || !ended || !more()) break;
                Thread.sleep(REST_MS);
            }
        } catch (InterruptedException end) { // stop()
        } catch (Exception | LinkageError wrong) { // a phone whose recognizer is broken has none
        } finally {
            model.end();
            waiting.clear();
            none();
        }
    }

    /** Hands the sound on until the recognizer ends (true) or the take does. A pipe that breaks is the recognizer's end too. */
    private boolean hand() throws InterruptedException {
        while (!stopped) {
            synchronized (this) { if (over) return true; }
            short[] block = waiting.poll(100, TimeUnit.MILLISECONDS);
            if (block == null) continue;
            try { model.sound(block, block.length); }
            catch (InterruptedException end) { throw end; }
            catch (Exception broken) {
                synchronized (this) { if (!over) { over = true; again = true; } }
                return true;
            }
        }
        return false;
    }

    /** The recognizer ended: whether it is begun once more. */
    private synchronized boolean more() {
        tries = clock.getAsLong() - began < SOON_MS ? tries + 1 : 0;
        return again && tries < TRIES;
    }

    private void none() {
        synchronized (this) {
            if (stopped) return;
            stopped = true;
            round++;
        }
        heard.none();
    }

    private synchronized Told round() {
        int mine = ++round;
        began = clock.getAsLong();
        words.close("", began); // what stood there stays, and the new round begins a line of its own
        over = again = false;
        return new Told() {
            @Override public void line(String text) { word(mine, text, false); }
            @Override public void closed(String text) { word(mine, text, true); }
            @Override public void over(boolean may) {
                synchronized (LiveEar.this) {
                    if (mine != round) return;
                    over = true;
                    again = may;
                }
            }
        };
    }

    private void word(int mine, String text, boolean closed) {
        CommandWords.Kind kind;
        String all;
        synchronized (this) {
            if (mine != round || stopped) return;
            long now = clock.getAsLong();
            kind = closed ? words.close(text, now) : words.line(text, now);
            if (words.newAt() >= 0) worked = true;
            all = words.soFar();
        }
        if (kind != null) heard.order(kind, all);
    }
}
