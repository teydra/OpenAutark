// Owns: when a phone the AI opened must be locked again (2.1.98, 22.12.2026: a stranger who finds the phone finds it locked).
// Only the AI's own unlock counts: a step that touches began while the lock screen showed, and the lock screen was gone within
// AFTER_STEP_MS of its end. An unlock at any other time is the person's, and their phone stays as they left it. What the AI
// opened, and what it lit under the black cover (DarkCover), ends with its run, at ✕ and Pause, when the screen goes off, when
// a finger touches the cover, and after SILENT_MS without a step or a sign of life from the PC (it is off, or the net is gone).
// The last run that stepped holds the phone: another run's end or sign of life does not count. A run that ends in the middle of
// a step locks what that step still opens. `ending` stays until the lock screen is really seen, so a lock Android swallowed is
// asked for again. Pure (the time comes in), so a host test pins it; Relock does it on the phone, on the main thread alone.
// Never: locks a phone the person unlocked, or drops an unlock of the AI before the lock screen was seen.
package com.teydralab.autark.android.phoneuse;

import java.util.Objects;

final class RelockRule {
    /** Android takes the lock screen away a moment after the step that opened it (the last dot of a pattern). */
    static final long AFTER_STEP_MS = 3_000;
    /** Without a step or a sign of life this long the phone locks itself; the PC gives one every 20 s while the run lives. */
    static final long SILENT_MS = 60_000;

    /** Who took the lock screen away just now. */
    enum Who { NOBODY, AI, PERSON }

    private String job;
    private long heard;
    /** The AI unlocked the phone; the black cover is up; both end now. */
    private boolean opened, covered, ending;
    /** The holding run ended (or was paused): what its last step still opens ends at once. */
    private boolean over;
    /** A touching step began on the lock screen: an unlock until then is the AI's (Long.MAX_VALUE while it runs, 0: none). */
    private long mineUntil;
    /** The lock screen was there when last looked at. */
    private boolean locked;
    /** The screen went off since the AI's unlock. */
    private boolean wentDark;

    /** A step of `run` begins (every step but the passive reads): it holds the phone now. */
    void step(String run, long now) {
        job = run;
        heard = now;
        over = false;
    }

    /** A step that touches begins; `lockScreen`: the lock screen shows. */
    void touches(boolean lockScreen) {
        if (!lockScreen) return;
        locked = true;
        mineUntil = Long.MAX_VALUE;
    }

    /** That step ended. */
    void touched(long now) {
        if (mineUntil == Long.MAX_VALUE) mineUntil = now + AFTER_STEP_MS;
    }

    /** Whether the lock screen shows, as Android says it now; who took it away, if that is new. */
    Who seen(boolean lockScreen, long now) {
        if (lockScreen) {
            locked = true;
            opened = false;
            wentDark = false;
            if (!covered) ending = false;
            return Who.NOBODY;
        }
        if (now <= mineUntil) {
            locked = false;
            mineUntil = 0;
            opened = true;
            wentDark = false;
            ending = over;
            return Who.AI;
        }
        return opened || !locked ? Who.NOBODY : person();
    }

    /** Android's own word that somebody unlocked the phone; it also comes a moment after `seen` told of the same unlock. */
    Who unlocked(long now) { return opened && wentDark ? person() : seen(false, now); }

    private Who person() {
        locked = false;
        opened = false;
        wentDark = false;
        ending = false;
        return Who.PERSON;
    }

    /** The screen went off (the person's key, a timeout): Android may keep the phone unlocked for a while, the AI's unlock ends
     *  here, and the next unlock is the person's. */
    void dark() {
        if (!opened) return;
        ending = true;
        wentDark = true;
    }

    /** The black cover went up or away. */
    void covered(boolean up) {
        covered = up;
        if (!up && !opened) ending = false;
    }

    /** The service came back after Android ended it in the middle of the AI's work: nobody holds this phone any more. */
    void left() {
        opened = true;
        ending = true;
    }

    /** A sign of life from the PC for `run`; only the run that holds the phone keeps it open. */
    void alive(String run, long now) {
        if (holding() && !ending && Objects.equals(run, job)) heard = now;
    }

    /** `run` is really over (not only quiet for a while). True when the phone must be locked now. */
    boolean over(String run) { return Objects.equals(run, job) && end(); }

    /** The AI's hold ends for everybody: ✕, Pause, a finger on the cover. True when the phone must be locked now. */
    boolean end() {
        over = true;
        if (holding()) ending = true;
        return ending;
    }

    /** Whether the phone must be locked now: asked on every tick, true again until the lock screen was seen. */
    boolean due(long now) {
        if (holding() && now - heard >= SILENT_MS) ending = true;
        return ending;
    }

    /** The AI opened this phone, or lit it under the cover. */
    boolean holding() { return opened || covered; }

    /** The AI opened this phone and it is not locked again yet. */
    boolean opened() { return opened; }

    /** The run that stepped last. */
    String job() { return job; }

    /** The next look is due: something is held, or a step may have opened the phone just now. */
    boolean watching(long now) { return holding() || ending || now <= mineUntil; }
}
