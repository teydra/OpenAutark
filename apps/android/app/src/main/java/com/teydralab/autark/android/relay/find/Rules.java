// Owns: the numbers of a pairing over the relays (29.12.2026), the same on every device (the PC's shared/link/typed/rules.ts): how
// many tries, how long. Also the small shapes the two machines (Asker, Taker) and whoever uses them share.
// Never: a step of the ceremony.
package com.teydralab.autark.android.relay.find;

import java.util.Map;
import java.util.function.Consumer;

public final class Rules {
    private Rules() {}

    /** Wrong proofs until a request, a scan or a code is over; both sides count. */
    static final int TRIES = 3;
    static final long ASK_EVERY = 10_000;
    /** So long after the first `ask` it also goes out, until somebody answers: whoever lets in may hear the relays only a moment later. */
    static final long[] ASK_SOON = {1_000, 3_000, 6_000};
    /** A request, from its first `ask` to `done`; and how long a join code stands. */
    public static final long REQUEST_FOR = 5 * 60_000, CODE_FOR = 30 * 60_000;
    /** `take` goes out at once and again so long after its last time, until `point` comes. */
    static final long[] TAKE_AGAIN = {4_000, 8_000, 18_000};
    /** The taker's side of a take that brought no right `mine` ends this long after its last sign. */
    static final long TAKE_FOR = 45_000;
    /** Takes the asker looks at side by side, and how long it waits for the next piece of one. */
    static final int MOST_TAKES = 8;
    static final long PIECE_WITHIN = 15_000;
    /** No `ask` for this long: the asker has gone, and its request leaves the screen. */
    static final long ASK_GONE = 30_000;
    /** The talk stays open this long after its last word, so that word can be sent again and get its `got`. */
    static final long LINGER = 45_000;

    /** This device: its public key (base64url) and its signature over a text (base64url). A throw ends the pairing. */
    public interface Self {
        String key();
        String sign(String text);
    }

    /** What both sides know once a proof was right. `id` and `key`: the one that lets in; `session`: what a `grant` is sealed under. */
    public static final class Met {
        public final String id, key, join;
        public final byte[] session, q;
        Met(String id, String key, byte[] session, String join, byte[] q) { this.id = id; this.key = key; this.session = session; this.join = join; this.q = q; }
    }

    /** One request as a screen may show it. Before a right proof only pc or phone is known of it. `q` alone can be taken by anybody
        who heard it: `q` and `rk` together are one request. */
    public static final class Asked {
        public final String q, rk, want, kind;
        /** It is in the own network. */
        public final boolean home, checking, proven;
        public final int left;
        Asked(String q, String rk, String want, String kind, boolean home, int left, boolean checking, boolean proven) {
            this.q = q; this.rk = rk; this.want = want; this.kind = kind; this.home = home; this.left = left; this.checking = checking; this.proven = proven;
        }
    }

    /** What a talk brings: each whole word, whose `stored` lets the other side stop sending it, and every sign that it lives. */
    interface Ear {
        void word(Map<String, Object> word, Runnable stored);
        void sign();
    }

    /** The words of one talk. `said` (may be null): true once the other side has the word, false when it no longer can. */
    interface Line {
        void say(Map<String, Object> word, Consumer<Boolean> said);
        void close();
    }

    /** Where a pairing runs: over the relays, in the home network, or both at once. A word may come twice. */
    interface Carrier {
        /** Under the root the pairing began on. */
        void send(Map<String, Object> body);
        Line talk(Roots.Meeting at, Ear ear);
    }
}
