// Owns: when the "Hey Autark" listener may open its microphone again after it lost it (TodoButton.followWake, main thread).
// Each loss in a row waits longer (again), so its green dot does not go on and off (review of PR 837, finding 5). A listener whose
// microphone gives only silence stays open through that pause and is opened anew after it, so sound that comes back is heard (run
// 51199462408: closed for its silence, it was deaf for minutes in a room where someone spoke). Anything
// the person does to bring it back – the switch off and on, a new screen-on, Autark coming to the front (where Android 14+ gives
// the service its microphone type back, MainActivity) – starts anew, so the listener tries at once (second review of PR 837,
// finding B: up to 5 minutes of words that did nothing), and so does the end of the call or recording it lost it to (free).
// And how long the dark phone stays awake for a PC that went away (awake) and while one microphone closes and the next one opens
// (holds), when either is due (due: a still phone is looked at
// only then, WakeLook), and when a phone whose PC stays away and that has no open microphone wakes up to try the way to it (rings,
// rang: WakeAlarm).
// Never: the microphone itself, or the alarm.
package com.teydralab.autark.android.phoneuse;

final class WakePace {
    /** The first pause after a loss; the same again after 60 s, then every 5 minutes. */
    static final long AGAIN_MS = 15_000;

    /** So long it must give sound before a loss is a first one again. More than WakeEar.MUTE: some phones give a barred microphone an instant
     *  of sound and then only zeros (emulator runs 51156563294, 51231569748), and each such instant began the pauses anew. */
    static final long STEADY_MS = 60_000;

    /** So long the dark phone is held awake after its PC was last there: a short drop is mended by the link's own tries, which
     *  need the processor. After it only an open microphone still keeps it on, and those tries with it – between two of them holds does –; where another app has the
     *  microphone, or it went, the phone sleeps. The PC coming back wakes it only while the connection that tells of it still
     *  stands (UseLink.onReach); the rest is the alarm's (ASK_MS). */
    static final long AWAY_MS = 5 * 60_000;

    /** A PC that stays away from a phone without an open microphone: so often it wakes up and tries the way to it. Asleep it tries nothing by itself – the link's pauses and
     *  WakeLook's looks count only while the processor runs –, so a PC that came back stayed unseen until somebody touched the phone
     *  (review of 23.12.2026). Android may ring some minutes late, and in its deepest sleep at most every 9 minutes. */
    static final long ASK_MS = 10 * 60_000;
    /** So long it stays awake for that try: a dead connection found, a new one made, the PC's answer. */
    static final long TRY_MS = 30_000;
    /** No alarm. */
    static final long NONE = -1;

    private int losses;
    private long not, since = NONE, seen = -AWAY_MS, rings = NONE, tries = Long.MIN_VALUE;
    private boolean front, was;

    /** Each look (`now`: SystemClock.elapsedRealtime): whether the listener may open now. `on`: the switch; `allowed`: the
     *  phone's state lets it listen (WakeWhen); `appFront`: Autark in front, where it listens too – only coming there counts. */
    boolean may(long now, boolean on, boolean allowed, boolean appFront) {
        if (!on || !allowed || appFront && !front) free();
        front = appFront;
        return now >= not;
    }

    /** Whatever had the microphone is over: the next look tries at once, and a loss is a first one again. */
    void free() { losses = 0; not = 0; }

    /** The listener lost its microphone at `now`: the pause before the next try, which grows with each loss in a row. */
    long lost(long now) {
        gives(now, false);
        long pause = again(losses++);
        not = now + pause;
        return pause;
    }

    /** Whether the pause after a loss still runs and is one of the first two, the short ones: without a PC in reach nothing else keeps the dark
     *  phone's processor on, and asleep it would miss that try and stay deaf until the alarm (ASK_MS) – a nap opens its microphone about 720
     *  times an hour, so one opening that fails is no rare thing there (review of 24.12.2026). From the third loss in a row on it may sleep. */
    boolean soon(long now) { return not > now && losses <= 2; }

    /** The words were heard: the microphone works. A pause still running from before the sound came back ends too: the take closes the
     *  listener, and until that pause was over (up to 5 minutes) nothing would listen again. */
    void heard() { free(); }

    /** Each look: whether the listener gives sound now. Once it did for STEADY_MS the microphone works, as after heard. */
    void gives(long now, boolean sound) {
        if (sound && since == NONE) since = now;
        if (since != NONE && now - since >= STEADY_MS) free();
        if (!sound) since = NONE;
    }

    /** Each look: whether the locked phone's processor is held on until the next one, whatever its microphone does. `reached`: the PC is there. The time counts from the
     *  look that first misses it – the one before it may be long ago. */
    boolean awake(long now, boolean reached) {
        if (reached || was) seen = now;
        was = reached;
        return now - seen < AWAY_MS || now < tries;
    }

    /** awake, and also over a gap, however long the PC is away: a take runs or just ended, a listener's microphone opens or is tried again soon. The take's closes before
     *  the listener's is asked for, and a phone that falls asleep in between looks at nothing any more: it was deaf after the first
     *  sentence said without internet (review of 24.12.2026). */
    boolean holds(long now, boolean reached, boolean gap) { return awake(now, reached) | gap; }

    /** After awake: when the alarm rings, by the same clock; NONE for no alarm. `wanted`: the locked phone is to listen, and
     *  has no open microphone now that keeps its processor on. The time stays the same from look to look, also while a late alarm is still to come; one that never came is set anew. */
    long rings(long now, boolean wanted) {
        if (!wanted || was) rings = NONE;
        else if (rings == NONE || now >= rings + ASK_MS) rings = now + ASK_MS;
        return rings;
    }

    /** The alarm rang: the phone stays awake for one try, and the next look sets the next alarm. */
    void rang(long now) {
        rings = NONE;
        tries = now + TRY_MS;
    }

    /** After a look: when the next one is due by the clock alone – a lost microphone's next try, or the end of the time a PC that went
     *  keeps the phone awake, the alarm's try among it; Long.MAX_VALUE for neither. */
    long due(long now) {
        long next = not > now ? not : Long.MAX_VALUE;
        if (was) return next;
        if (now - seen < AWAY_MS) next = Math.min(next, seen + AWAY_MS);
        return now < tries ? Math.min(next, tries) : next;
    }

    /** The pause after the listener lost its microphone `losses` times in a row before (0: the first loss). */
    static long again(int losses) { return losses <= 0 ? AGAIN_MS : losses == 1 ? 60_000 : 300_000; }
}
