// Owns: requests already received on one phone-use socket but not yet admitted by its worker. Under UseLink's
// channel lock, done invalidates only earlier steps for that job. A later request can start again after idle-done.
// Never: cancels another channel's work, or certifies that a step already admitted has stopped.
package com.teydralab.autark.android.phoneuse;

import java.util.HashSet;
import java.util.Objects;
import java.util.Set;

final class StepOrder {
    static final class Ticket {
        final String job;

        private Ticket(String job) { this.job = job == null || job.isEmpty() ? null : job; }
    }

    private final Set<Ticket> waiting = new HashSet<>();

    Ticket received(String job) {
        Ticket ticket = new Ticket(job);
        waiting.add(ticket);
        return ticket;
    }

    boolean waiting(Ticket ticket) { return waiting.contains(ticket); }

    /** Retire at admission (or on a path that skips admission). False if already retired by done. */
    boolean take(Ticket ticket) { return waiting.remove(ticket); }

    void finished(String job) {
        String key = job == null || job.isEmpty() ? null : job;
        waiting.removeIf(ticket -> Objects.equals(ticket.job, key));
    }

    void clear() { waiting.clear(); }
}
