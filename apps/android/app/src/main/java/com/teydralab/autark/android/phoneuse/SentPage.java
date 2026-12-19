// Owns: the small picture of the page a Send from the panel took, shown beside what goes along until the panel folds
// (Stanislaus, 18.12.2026: whoever sends sees that a screenshot always goes along). It is only a view of it: the picture that
// is sent lies in the outbox entry, and nothing waits for this one. rest() says how long it still stays when no ✓ comes soon.
// Never: holds a Send back, or is part of the draft (TodoPost) – it cannot be removed, sent or kept.
package com.teydralab.autark.android.phoneuse;

final class SentPage<P> {
    /** Long enough to be seen when the panel stays open (Autark is out of reach, the entry waits in the outbox). */
    static final long MIN_MS = 900;

    private P picture;
    private long since;

    void take(P picture, long now) {
        this.picture = picture;
        since = now;
    }

    /** The picture to show now, or null. */
    P shown() { return picture; }

    /** How long it still stays, so that it was on the screen for MIN_MS. */
    long rest(long now) { return picture == null ? 0 : Math.max(0, Math.min(MIN_MS, since + MIN_MS - now)); }

    /** It goes; true when one was shown. */
    boolean drop() {
        boolean was = picture != null;
        picture = null;
        return was;
    }
}
