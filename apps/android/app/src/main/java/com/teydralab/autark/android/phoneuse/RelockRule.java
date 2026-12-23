// Owns: when a phone the AI opened must be locked again (2.1.98, 22.12.2026: a stranger who finds the phone finds it locked).
// Only the AI's own unlock counts: a step that touches began while the lock screen showed, and the lock screen was gone within
// AFTER_STEP_MS of its end. An unlock at any other time is the person's, and their phone stays as they left it. What the AI
// opened, and what it lit under the black cover (DarkCover), ends with its run, at ✕ and Pause, when the screen goes off, when
// a finger touches the cover, and after SILENT_MS without a step or a sign of life from the PC (it is off, or the net is gone).
// The last run that stepped holds the phone: another run's end or sign of life does not count. A run that ends in the middle of
// a step locks what that step still opens. `ending` stays until the lock screen is really seen, so a lock Android swallowed is
// asked for again. The key show gives the open phone to the person (23.12.2026: it stayed black in their hand): from then on no
// end of the AI's work locks it, only its display going off does, once. Pure (the time comes in), so a host test pins it; Relock
// does it on the phone, on the main thread alone.
// Never: locks a phone the person unlocked, or one given to them while its display is on, or drops an unlock of the AI that was
// not given before the lock screen was seen.
package com.teydralab.autark.android.phoneuse;

import java.util.Objects;

final class RelockRule {
    /** Android takes the lock screen away a moment after the step that opened it (the last dot of a pattern). */
    static final long AFTER_STEP_MS = 3_000;
    /** Without a step or a sign of life this long the phone locks itself; the PC gives one every 20 s while the run lives. */
    static final long SILENT_MS = 60_000;

    /** Who took the lock screen away just now; GIVEN: the AI, for the person who was already given the phone. */
    enum Who { NOBODY, AI, PERSON, GIVEN }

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
    /** The AI opened the phone and gave it to the person; what the step before still opens is theirs too. */
    private boolean given, giving;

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
        wentDark = false; // the lock screen shows, also if no look saw it: the next unlock is this step's
        given = false;
        giving = false;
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
            given = false;
            if (!covered) ending = false;
            return Who.NOBODY;
        }
        if (now <= mineUntil) {
            locked = false;
            mineUntil = 0;
            wentDark = false;
            if (giving) {
                giving = false;
                given = true;
                return Who.GIVEN;
            }
            opened = true;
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
        given = false;
        ending = false;
        return Who.PERSON;
    }

    /** Key show: the phone is the person's as it is. An open one stays open, also when the step before opens it only now; one whose
     *  display went off is still locked first. True: it stands open for them. */
    boolean give(long now) {
        if (opened && !wentDark) {
            opened = false;
            ending = false;
            given = true;
        } else if (!opened && !given && now <= mineUntil) giving = true;
        return given;
    }

    /** The screen went off (the person's key, a timeout): Android may keep the phone unlocked for a while, the AI's unlock ends
     *  here, and the next unlock is the person's. A phone given to the person is held again from here: nobody may have taken it. */
    void dark() {
        if (given) opened = true;
        given = false;
        if (!opened) return;
        ending = true;
        wentDark = true;
    }

    /** The black cover went up or away. */
    void covered(boolean up) {
        covered = up;
        if (!up && !opened) ending = false;
    }

    /** The service came back after Android ended it, and the phone it noted (noted) is still open. `theirs`: it was given to the
     *  person and its display is on, so it is watched as before. Else nobody holds it any more: it is locked now. */
    void left(boolean theirs) {
        given = theirs;
        if (theirs) return;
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

    /** The phone stands open for the person, and is locked when its display goes off. */
    boolean given() { return given; }

    /** What a service that Android ends and starts again has to know of: the phone stands open through the AI, for it or given. */
    boolean noted() { return opened || given; }

    /** The lock is still due to somebody: the phone is held, or a step may have opened it just now. */
    boolean owed(long now) { return holding() || ending || now <= mineUntil && !giving; }

    /** The run that stepped last. */
    String job() { return job; }

    /** The next look is due: something is held or given, or a step may have opened the phone just now. */
    boolean watching(long now) { return holding() || ending || given || now <= mineUntil; }
}
