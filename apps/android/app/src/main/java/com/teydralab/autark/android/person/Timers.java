// Owns: how My ID asks to be called later, so that a test moves the time itself. Never: the time of day.
package com.teydralab.autark.android.person;

public interface Timers {
    /** Runs `work` once after `ms`, on My ID's one thread. Null means shutdown rejected it; any other result is for `clear`. */
    Object set(Runnable work, long ms);
    /** Right too when it has run. */
    void clear(Object timer);
}
