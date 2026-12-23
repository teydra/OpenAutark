// Owns: when the "Hey Autark" listener may open its microphone again after it lost it (TodoButton.followWake, main thread).
// Each loss in a row waits longer (again), so its green dot does not go on and off (review of PR 837, finding 5). A listener whose
// microphone gives only silence stays open through that pause and is opened anew after it, so sound that comes back is heard (run
// 51199462408: closed for its silence, it was deaf for minutes in a room where someone spoke). Anything
// the person does to bring it back – the switch off and on, a new screen-on, Autark coming to the front (where Android 14+ gives
// the service its microphone type back, MainActivity) – starts anew, so the listener tries at once (second review of PR 837,
// finding B: up to 5 minutes of words that did nothing), and so does the end of the call or recording it lost it to (free).
// And how long the dark phone stays awake for a PC that went away (awake), and when either is due (due: a still phone is looked at
// only then, WakeLook). Never: the microphone itself.
package com.teydralab.autark.android.phoneuse;

final class WakePace {
    /** The first pause after a loss; the same again after 60 s, then every 5 minutes. */
    static final long AGAIN_MS = 15_000;

    /** So long the dark phone stays awake after its PC was last there: a short drop is mended by the link's own tries, which
     *  need the processor. After it the phone sleeps, and the PC coming back wakes it (UseLink.onLinked). */
    static final long AWAY_MS = 5 * 60_000;

    private int losses;
    private long not, seen = -AWAY_MS;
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
        long pause = again(losses++);
        not = now + pause;
        return pause;
    }

    /** It gives sound, or the words were heard: the microphone works, the next loss is a first one again. */
    void heard() { losses = 0; }

    /** Each look: whether the locked phone's processor stays on until the next one. `reached`: the PC is there. The time counts from the
     *  look that first misses it – the one before it may be long ago. */
    boolean awake(long now, boolean reached) {
        if (reached || was) seen = now;
        was = reached;
        return now - seen < AWAY_MS;
    }

    /** After a look: when the next one is due by the clock alone – a lost microphone's next try, or the end of the time a PC that went
     *  keeps the phone awake; Long.MAX_VALUE for neither. */
    long due(long now) {
        long next = not > now ? not : Long.MAX_VALUE;
        return !was && now - seen < AWAY_MS ? Math.min(next, seen + AWAY_MS) : next;
    }

    /** The pause after the listener lost its microphone `losses` times in a row before (0: the first loss). */
    static long again(int losses) { return losses <= 0 ? AGAIN_MS : losses == 1 ? 60_000 : 300_000; }
}
