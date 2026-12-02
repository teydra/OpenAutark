// A short, one-shot readiness check is tied to a single staged install, not to the start of its download.
package com.teydralab.autark.android;

final class UpdateIdle {
    static final long QUIET_MS = 5_000;
    static final long ANSWER_MS = 1_000;

    private long askedAt;
    private long request;

    long ask(long id, long now) { request = id; askedAt = now; return id; }

    /** Unknown, stale and unsolicited answers never authorize the silent hand-off. */
    boolean allow(long id, long now, boolean ready, boolean stillIdle) {
        if (id == 0 || id != request) return false;
        request = 0;
        return ready && stillIdle && now >= askedAt && now - askedAt <= ANSWER_MS;
    }

    static boolean quiet(long stoppedAt, long now) {
        return stoppedAt >= 0 && now - stoppedAt >= QUIET_MS;
    }
}
