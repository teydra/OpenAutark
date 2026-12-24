// Owns: when the "Hey Autark" of a phone left alone only naps (owner, 24.12.2026): its microphone opens for a moment every few seconds
// instead of all the time. That begins once the switched-off, locked phone lay still in a quiet room for a while: a short one at hours
// where hardly anybody was there before (WakeHabit), a longer one and only without light at any other, never at hours where somebody
// calls it. Whoever is at the phone ends it at once: the screen, the power button, a lifted phone, the words. So does a sound that
// stands out from the room; if it was only a passing one, the nap goes on after AGAIN_MS. Pure (WakeNapTest); main thread.
// Never: the microphone, the sensors, or what a sound was.
package com.teydralab.autark.android.phoneuse;

final class WakeNap {
    static final long NEVER = Long.MAX_VALUE;
    /** So long it has to be still and quiet: at an hour where hardly anybody was there before, and at any other. */
    static final long SURE_MS = 5 * 60_000, UNSURE_MS = 15 * 60_000;
    /** After a sound that ended a nap, with nobody at the phone: long enough for whoever talks to it from the bed. */
    static final long AGAIN_MS = 2 * 60_000;
    /** WakeHabit.need up to which hardly anybody was there, and from which on somebody calls: a call keeps its hour awake for two weeks. */
    static final float RARE = 0.2f, OFTEN = 0.55f;

    /** THROWAWAY (ci/nap-proof-*): files/soon makes a phone nap after so long, for the points of the proof that do not ask when it naps; 0: as built. */
    static volatile long soon;

    private long since;
    private boolean naps, passing;

    WakeNap(long now) { since = now; }

    /** Somebody is there: the screen, the power button, a lifted phone, the words, or something of Autark under way. */
    void stir(long now) {
        since = now;
        naps = passing = false;
    }

    /** The microphone heard something stand out from the room. */
    void sound(long now) {
        if (naps) passing = true;
        refused(now);
    }

    /** It could not begin, as something was to be heard just then: no nap ended there, so it waits as long as before. */
    void refused(long now) {
        since = Math.max(since, now);
        naps = false;
    }

    /** Each look, and each check of a nap: whether it naps now. `alone`: dark, locked, nothing under way; `need`: WakeHabit.need;
     *  `dim`: no light falls on the phone. */
    boolean naps(long now, boolean alone, float need, boolean dim) {
        if (!alone) stir(now);
        return naps = alone && now - since >= quiet(need, dim);
    }

    /** When it naps if nothing happens until then, for the next look; NEVER also while it naps. */
    long due(float need, boolean dim) {
        long quiet = quiet(need, dim);
        return naps || quiet == NEVER ? NEVER : since + quiet;
    }

    private long quiet(float need, boolean dim) {
        boolean rare = need >= 0 && need <= RARE;
        if (need >= OFTEN || !rare && !dim) return NEVER;
        if (soon > 0) return soon; // THROWAWAY
        return passing ? AGAIN_MS : rare ? SURE_MS : UNSURE_MS;
    }
}
