// Owns: when "Hey Autark" rests. With the screen off, it stops listening after 30 minutes of inactivity.
// Movement and a detected wake word restart the countdown while listening; only turning the screen on ends a rest.
// The log says when a rest began, when it ended, and how much of it the processor slept. Pure (WakeRestTest); main thread.
// Never: the microphone, or reading motion sensors (WakeSense).
package com.teydralab.autark.android.phoneuse;

import java.util.function.Consumer;

final class WakeRest {
    private static final long IDLE_MS = 30 * 60_000L;
    /** During a rest the phone is looked at so often, by the clock that stands still while the processor sleeps: it wakes nothing, and a
     *  screen that went on without its broadcast is found soon – unseen, the phone would stay deaf in the person's hand. */
    static final long CHECK_MS = 10_000;
    private static final long NONE = -1;

    private final Consumer<String> log;
    private long seen, since = NONE, ran;

    /** `now` here and below: SystemClock.elapsedRealtime, which goes on while the phone sleeps. */
    WakeRest(long now, Consumer<String> log) {
        this.seen = now;
        this.log = log;
    }

    /** Activity restarts the countdown while listening, but never ends a rest. */
    void activity(long now) {
        // A late callback can arrive before the scheduled check after suspend.
        if (since == NONE && now - seen < IDLE_MS) seen = now;
    }

    /** The screen is on, or a call was answered – which no resting phone does, but the look at it may have gone on past the end of the time
     *  (activity() would come too late then): any rest ends, and the time starts anew. `up`: SystemClock.uptimeMillis. */
    void there(long now, long up, String why) {
        seen = now;
        ends(now, up, why);
    }

    /** A rest ends, if one is on. By itself this says nothing of a person ("Hey Autark" may just have been switched off): the time goes
     *  on, and where it is over the next rest has its own line. */
    void ends(long now, long up, String why) {
        if (since == NONE) return;
        long whole = now - since, slept = Math.max(0, whole - (up - ran));
        log.accept("the rest ends after " + whole / 1000 + " s: " + why + "; the processor slept " + 100 * slept / Math.max(1, whole) + " % of it");
        since = NONE;
    }

    /** Each look at the dark phone: whether it rests now. */
    boolean rests(long now, long up) {
        if (since == NONE && now - seen >= IDLE_MS) {
            since = now;
            ran = up;
            log.accept("no activity for " + (now - seen) / 1000 + " s, it rests until the screen turns on");
        }
        return since != NONE;
    }

    /** After rests(): when to look again. */
    long due(long now) { return since != NONE ? now + CHECK_MS : seen + IDLE_MS; }

    /** Two distinct jolts in under a second, not one bump or steady acceleration.
     *  Input in m/s², timestamp from the sensor in ns, not callback time. */
    static final class Shake {
        private long first = -1;
        private boolean high;

        boolean sample(long at, float x, float y, float z) {
            float square = x*x + y*y + z*z;
            if (square < 13*13) high = false;
            if (high || square < 17*17) return false;
            high = true;
            if (first < 0 || at - first > 900_000_000L) { first = at; return false; }
            if (at - first < 100_000_000L) return false;
            first = -1;
            return true;
        }
    }
}
