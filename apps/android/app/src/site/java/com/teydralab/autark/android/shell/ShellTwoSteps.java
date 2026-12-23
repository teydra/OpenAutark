package com.teydralab.autark.android.shell;

/**
 * Turning on full access without a fingerprint: two steps of one attempt. First the phone's screen lock, then a button or a volume key
 * held down by a hand. Only the second one proves that a person is there: an agent may know the lock.
 * Owns: which step it is, how long an attempt and a hold last, that a hold is one hand's from its first to its last moment, and that no
 * agent touched the phone during the attempt: it could do the first step and wait until a person holds a volume key for the sound.
 * Never: Android (the host test reads it) – what counts as a hand ShellSetup sees at the event – or switching anything on.
 * Times are the clock's since the phone started, in ms.
 */
final class ShellTwoSteps {
    static final long HOLD_MS = 3_000, OPEN_MS = 120_000;
    /** An agent's tap may arrive as a click only a moment after its step was over. */
    static final long AGENT_MS = 2_000;

    enum Step { NONE, ASK, HOLD }

    private Step step = Step.NONE;
    private long began, until, since;
    /** What is held down; null: nothing. */
    private String held;

    Step step() { return step; }

    /** The tap that asks for this way. `acted`: when an agent last touched the phone, 0 for never. False: just now, so it may be its tap. */
    boolean begin(long now, long acted) {
        end();
        began = now;
        return acted == 0 || now - acted >= AGENT_MS;
    }

    /** An agent touched the phone since the attempt began. */
    boolean agent(long acted) { return step != Step.NONE && acted > began; }

    /** A phone without a screen lock: Android has nothing to ask, so the page does. */
    void ask(long now) { go(Step.ASK, now); }

    /** The first step is done; the second one has its own two minutes: a screen reader needs them. */
    void first(long now) { go(Step.HOLD, now); }

    void end() { go(Step.NONE, 0); }

    private void go(Step next, long now) { step = next; until = now + OPEN_MS; held = null; }

    /** The time is over. A hold that began in time goes on to its end. */
    boolean late(long now) { return step != Step.NONE && held == null && now >= until; }

    /** `what` went down: the finger or one key of one device. `hand`: the phone's own touch screen or key sent it. True: a hold began. */
    boolean down(String what, boolean hand, long now) {
        boolean begins = step == Step.HOLD && hand && held == null && now < until;
        held = begins ? what : null; // a second one beside it ends the first
        since = now;
        return begins;
    }

    /** Still down. What is not the same hand ends the hold. */
    void still(String what, boolean hand) { if (!hand || !what.equals(held)) held = null; }

    /** Let go, or Android took it away. True: a hold ended by it, too early. */
    boolean up() {
        boolean was = held != null;
        held = null;
        return was;
    }

    boolean holding() { return held != null; }

    /** Whole seconds still to hold. */
    int left(long now) { return (int) Math.max(1, (HOLD_MS - (now - since) + 999) / 1_000); }

    /** Held long enough. True once: the attempt is used up with it. */
    boolean done(long now) {
        if (step != Step.HOLD || held == null || now - since < HOLD_MS) return false;
        end();
        return true;
    }
}
