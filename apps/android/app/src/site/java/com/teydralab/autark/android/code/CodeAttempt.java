package com.teydralab.autark.android.code;

/**
 * One attempt to turn "Code from agents" on, from the tap to Android's yes. An agent may know the phone's screen lock, so a yes counts
 * only when no agent touched the phone during the attempt.
 * Owns: whether an attempt runs and whether it was a person's alone.
 * Never: Android (the host test reads it), or switching anything on.
 * Times are the clock's since the phone started, in ms; `acted`: when an agent last touched the phone, 0 for never.
 */
final class CodeAttempt {
    static final String AGENT = "An agent is using this phone, so nothing was turned on. Please start again when it is done.";
    /** An agent's tap may arrive as a click only a moment after its step was over. */
    static final long AGENT_MS = 2_000;

    private boolean runs;
    private long began;

    /** The tap that asks for it. False: an agent touched the phone just now, so it may be its tap. */
    boolean begin(long now, long acted) {
        began = now;
        return runs = acted == 0 || now - acted >= AGENT_MS;
    }

    /** Android said yes. True once for each attempt, and only when no agent touched the phone since it began. */
    boolean person(long acted) {
        boolean ran = runs;
        runs = false;
        return ran && acted < began;
    }

    void end() { runs = false; }
}
