// Owns: when TodoButton.followWake looks again at what "Hey Autark" may do (task 2.1.171). A phone in use, or one where something
// is under way, is looked at every CHECK_MS, as ever. A dark phone where nothing happens is not: each state it depends on tells
// of its change (an event looks at once), and what is due by the clock alone (WakePace.due) has its exact time. After an event
// the looks go on for SETTLE more, because what an event announces is not always there yet (the display's state behind the
// screen's broadcast, a service that starts). What nobody announced is found after SAFE_MS at the latest: a missed event would
// leave the phone deaf until somebody notices, the one thing worse than battery. That look is set by the clock that stands still
// while the processor sleeps, so it wakes nothing for itself. Pure (WakeLookTest); main thread. Never: the states themselves.
package com.teydralab.autark.android.phoneuse;

final class WakeLook {
    /** The looks while the phone is in use or something goes on. */
    static final long CHECK_MS = 2_000;
    /** So many of them after the last event, or the last look that found something going on. */
    static final int SETTLE = 5;
    /** The rare look of the still phone, for an event that never came. */
    static final long SAFE_MS = 5 * 60_000;
    /** No look: the switch is off, and turning it on is an event. */
    static final long NONE = -1;

    private int soon = SETTLE, looks;
    private boolean timed, far, rare;

    /** How many looks there were so far, for the phone's log: on a still phone hardly any may come to it. */
    int looks() { return looks; }

    /** Something begins or ended here: the next looks come soon, and none of them is the rare one. */
    void stir() { soon = SETTLE; far = false; }

    /** The look that begins now is one that next() set, no event's. */
    void byTime() { timed = true; rare = far; }

    /** Whether the look that runs now is the still phone's rare one: a change it finds is one that nobody announced. */
    boolean rare() { return rare; }

    /** At the end of each look (`now`: SystemClock.elapsedRealtime): in how many ms the next one comes, NONE without one. `wanted`: there
     *  is something to look after at all; `busy`: the phone is in use, something is under way or this look changed something;
     *  `due`: when something is due by the clock alone, Long.MAX_VALUE for nothing. */
    long next(long now, boolean wanted, boolean busy, long due) {
        looks++;
        if (!timed || busy) stir();
        timed = rare = far = false;
        if (!wanted) return NONE;
        if (soon > 0) {
            soon--;
            return CHECK_MS;
        }
        far = due - now >= SAFE_MS;
        return far ? SAFE_MS : Math.max(1, due - now);
    }
}
