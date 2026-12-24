// Owns: when the "Hey Autark" of a phone left alone only naps (owner, 24.12.2026): its microphone opens for a moment every few seconds
// instead of all the time. That begins once nobody was at the switched-off, locked phone for SOMEBODY_MS and nothing was heard or moved it
// for PASSING_MS: at hours where hardly anybody was there before (WakeHabit) in any light, at others only without light, and never at hours
// where the phone is normally used, or was called lately. Whoever is at the phone ends it at once: the screen, the power button, a lifted
// phone, the words. So does a sound that stands out from the room, or a small movement, but for less long. Pure (WakeNapTest); main thread.
// Never: the microphone, the sensors, or what a sound was.
package com.teydralab.autark.android.phoneuse;

final class WakeNap {
    static final long NEVER = Long.MAX_VALUE;
    /** So long it stays fully awake: after somebody was at the phone, and after a sound or a small movement, which may be nothing or
     *  somebody about to call it from the bed. */
    static final long SOMEBODY_MS = 30 * 60_000, PASSING_MS = 10 * 60_000;
    /** WakeHabit.need up to which hardly anybody was there, and from which on it is an hour of the phone: used in three weeks of four, or
     *  called in one of the last four. */
    static final float RARE = 0.2f, OFTEN = 0.3f;

    /** THROWAWAY (ci/nap-proof-*): files/soon makes a phone nap after so long, for the points of the proof that do not ask when it naps; 0: as built. */
    static volatile long soon;

    /** When somebody was last there, and when something last passed. */
    private long somebody, passed;

    WakeNap(long now) { somebody = passed = now; }

    /** Somebody is there: the screen, the power button, a lifted phone, the words, or something of Autark under way. */
    void stir(long now) { somebody = Math.max(somebody, now); }

    /** The microphone heard something stand out from the room, or the phone was moved a little. */
    void passes(long now) { passed = Math.max(passed, now); }

    /** Each look, and each check of a nap: whether it may nap now. `alone`: dark, locked, nothing under way; `need`: WakeHabit.need;
     *  `dim`: no light falls on the phone. */
    boolean naps(long now, boolean alone, float need, boolean dim) {
        if (!alone) stir(now);
        return alone && now >= due(need, dim);
    }

    /** From when on it may nap if nothing happens until then. */
    long due(float need, boolean dim) {
        boolean rare = need >= 0 && need <= RARE;
        if (soon > 0 && need < OFTEN && (rare || dim)) return Math.max(somebody, passed) + soon; // THROWAWAY
        return need >= OFTEN || !rare && !dim ? NEVER : Math.max(somebody + SOMEBODY_MS, passed + PASSING_MS);
    }
}
