// Whether new devices can find this phone by its number at the server, and since when (My ID, joining), as the desktop's
// runtime/person/join/reach.ts. A new device searches again while its digits stand (JoinSearch) and lets them end when a device it finds
// refuses it. Only after FRESH_MS at the server has a new device had a full search window to find this one. Until then digits typed here
// wait (EntryWait).
// Owns: that state. Never: a decision about which requests get a try.
package com.teydralab.autark.android.person;

final class Reach {
    /** THERE: digits are tried at once. NEW: they wait. AWAY: nobody finds it by its number. */
    enum Is { THERE, NEW, AWAY }

    private final Timers timers;
    private Object timer;
    private boolean at;
    private boolean whole;
    /** Called on every change; EntryWait sets it. */
    Runnable changed = () -> {};

    Reach(Timers timers) { this.timers = timers; }

    Is is() { return !at ? Is.AWAY : whole ? Is.THERE : Is.NEW; }

    /** The server took this phone for its number, or the connection to it is gone. */
    void reached(boolean now) {
        if (now == at) return;
        at = now;
        whole = false;
        stop();
        if (at) timer = timers.set(() -> { timer = null; whole = true; changed.run(); }, JoinWords.FRESH_MS);
        changed.run();
    }

    void stop() {
        if (timer != null) timers.clear(timer);
        timer = null;
    }
}
