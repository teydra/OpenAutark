// Owns the lifecycle of the physical hold; the recorder and screenshot live in TodoButton.
package com.teydralab.autark.android.phoneuse;

final class TodoHold {
    private enum State { IDLE, HELD, RELEASED }
    private State state = State.IDLE;

    /** A refusal comes back into the draft. The round may have removed the entry already and still be waiting for its
     *  main-thread callback. Never take the mic in that gap. A draft with words is no reason (19.12.2026: it may be what was
     *  written on the PC): what a hold brings back joins it. */
    static String blocked(boolean sending, Outbox outbox, String company) {
        if (sending) return "Still sending. Tap to write instead.";
        for (Outbox.Entry entry : outbox.entries())
            if (entry.place.equals(company) && "task".equals(entry.kind) && !entry.waits()) return "A task is waiting. Tap to write instead.";
        return null;
    }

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
