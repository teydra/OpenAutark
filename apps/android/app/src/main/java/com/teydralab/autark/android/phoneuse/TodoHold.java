// Owns the lifecycle of the physical hold; the recorder and screenshot live in TodoButton.
package com.teydralab.autark.android.phoneuse;

final class TodoHold {
    private enum State { IDLE, HELD, RELEASED }
    private State state = State.IDLE;

    /** Never take the mic while a send is being put. A draft with words is no reason (19.12.2026), and neither is a task that still
     *  waits for a connection (2.1.263): each hold is a task of its own, and none comes back into the draft. */
    static String blocked(boolean sending) { return sending ? "Still sending. Tap to write instead." : null; }

    boolean active() { return state != State.IDLE; }
    boolean released() { return state == State.RELEASED; }

    boolean begin(Runnable record) {
        if (active()) return false;
        state = State.HELD;
        record.run();
        return true;
    }

    void release(Runnable send) {
        if (state != State.HELD) return;
        state = State.RELEASED;
        send.run();
    }

    void reset() { state = State.IDLE; }
}
