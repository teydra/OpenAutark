// Owns: when "Hey Autark" rests (the owner, 25.12.2026: listening day and night took 1 to 1.2 % of the battery an hour, and he wants to know
// at any moment whether it hears him). On a dark phone nobody was at for the time chosen in the bubble's settings (15 minutes at first) it
// is silent altogether: no microphone, no alarm, no wake lock. The power button, a lift or a walk with the phone (where it feels them) or
// the charger brings it back and starts the time anew; so do the words and whatever Autark does with the person. Sound in the room does neither, music
// neither: nobody could tell by them whether it hears. Here are the course, the choice and its words, and the phone's log says when a
// rest began, when and why it ended, and how much of it the processor slept. Pure (WakeRestTest); main thread.
// Never: the microphone, or who is there (TodoButton.wakeThere, WakeSense).
package com.teydralab.autark.android.phoneuse;

import java.util.function.Consumer;

final class WakeRest {
    /** The SharedPreferences key ("todo_button"): so many minutes it listens on, ALWAYS: no rest. */
    static final String KEY = "hotword_rest";
    static final int USUAL = 15, ALWAYS = 0;
    /** In the order the row goes through them. */
    private static final int[] MINUTES = { USUAL, 30, 60, ALWAYS };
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

    /** Somebody is there, `why` in a few words: a rest ends, and the time starts anew. `up`: SystemClock.uptimeMillis. */
    void there(long now, long up, String why) {
        seen = now;
        ends(now, up, why);
    }

    /** A rest ends, if one is on. By itself this says nothing of a person (it may not listen at the moment, or is to listen always): the
     *  time goes on, and where it is over the next rest has its own line. */
    void ends(long now, long up, String why) {
        if (since == NONE) return;
        long whole = now - since, slept = Math.max(0, whole - (up - ran));
        log.accept("the rest ends after " + whole / 1000 + " s: " + why + "; the processor slept " + 100 * slept / Math.max(1, whole) + " % of it");
        since = NONE;
    }

    /** Each look at the dark phone: whether it rests now. */
    boolean rests(long now, long up, int after) {
        if (since == NONE && after != ALWAYS && now - seen >= after * 60_000L) {
            since = now;
            ran = up;
            log.accept("nobody was there for " + (now - seen) / 1000 + " s, it rests until somebody is there");
        }
        return since != NONE;
    }

    /** After rests(): when to look again. */
    long due(long now, int after) { return since != NONE ? now + CHECK_MS : after == ALWAYS ? Long.MAX_VALUE : seen + after * 60_000L; }

    /** The stored choice as one of MINUTES. */
    static int after(int stored) {
        for (int one : MINUTES) if (one == stored) return one;
        return USUAL;
    }

    /** The row's tap: the next choice, the first after the last. */
    static int next(int after) {
        for (int i = 0; i < MINUTES.length; i++) if (MINUTES[i] == after) return MINUTES[(i + 1) % MINUTES.length];
        return USUAL;
    }

    /** The row, short enough for the 264 dp panel, and what stands under it unless it always listens. */
    static String row(int after) { return "Screen off: listens " + (after == ALWAYS ? "always" : after == 60 ? "1 hour" : after + " minutes"); }

    /** `lifts`: this phone feels a lift (WakeSense); nothing is promised that it cannot do. */
    static String back(boolean lifts) { return lifts ? "Power button or a lift wakes it" : "The power button wakes it"; }
}
