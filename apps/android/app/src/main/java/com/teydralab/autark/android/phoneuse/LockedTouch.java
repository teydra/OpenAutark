package com.teydralab.autark.android.phoneuse;

/**
 * An agent's touch on a locked phone. What it opened there Android holds back until the phone is unlocked, however late the person does
 * that, so what opens then is still the agent's and not theirs.
 * Owns: how long such a touch counts. Never: a touch on an open phone (BubbleTyping), or Android (the host test reads it).
 */
final class LockedTouch {
    private boolean waits;
    private long unlocked = -1;

    synchronized void touched(boolean locked) { if (locked) { waits = true; unlocked = -1; } }

    synchronized void unlocked(long now) { if (unlocked < 0) unlocked = now; }

    /** It still waits for the unlock, or that was less than `ms` ago. */
    synchronized boolean counts(long now, long ms) { return waits && (unlocked < 0 || now - unlocked < ms); }
}
