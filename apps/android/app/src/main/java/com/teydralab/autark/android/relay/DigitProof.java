// Owns: the proof by which a person's new device joins the others ("My ID", 23.12.2026), byte for byte as the desktop's
// apps/desktop/src/shared/link/digit-proof.ts, where the why of every rule stands (vectors: test/relay/ProofVectorsTest):
//   new -> old  ask    { key, request, y, mark? }   old -> new  answer { y, proof }   new -> old  end { proof }
// The old device proves first. A wrong try is exactly one guess and tells nothing more, so everything is used once and a wrong proof
// closes the new device's request for every device it asked. It gives back no digits and no key before the proof.
// Never: sockets, screens, time, how many tries a person or a stranger has, or the list.
package com.teydralab.autark.android.relay;

import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Map;

public final class DigitProof {
    /** Bytes of the value in a scanned code. */
    public static final int SCAN_BYTES = 16;
    private static final int REQUEST_BYTES = 16;
    private static final byte[] NONE = new byte[0];

    private DigitProof() {}

    /** Everything the other side can cause: wrong digits, a changed message, a bad point. It never says which. */
    public static final class NoMatch extends Exception {
        private static final long serialVersionUID = 1;
        NoMatch() { super("no match"); }
    }

    /** What a side has after the other one proved the digits: whom it talks to, a key per direction, and the value of this join. */
    public static final class Proven {
        public final String peer;
        public final byte[] send;
        public final byte[] receive;
        public final String join;
        Proven(String peer, byte[] send, byte[] receive, String join) { this.peer = peer; this.send = send; this.receive = receive; this.join = join; }
    }

    /** Where fresh keys and values come from: always `REAL`, except in the vector test. */
    interface Fresh {
        byte[][] pair();
        byte[] bytes(int length);
    }
    private static final Fresh REAL = new Fresh() {
        @Override public byte[][] pair() { return Crypto.x25519Pair(); }
        @Override public byte[] bytes(int length) { return Crypto.random(length); }
    };

    /** Two digits for a new device to show, every pair equally likely (200 of a byte's 256 values are taken). */
    public static String newDigits() { return newDigits(REAL); }

    static String newDigits(Fresh fresh) {
        for (;;) {
            int value = fresh.bytes(1)[0] & 0xff;
            if (value < 200) return "" + (char) ('0' + value % 100 / 10) + (char) ('0' + value % 10);
        }
    }

    // ------------------------------------------------------------------ the new device

    /**
     * The new device's side: one request with one pair of digits, asked of every device that answers for the number. The first wrong
     * proof from any of them closes it for all, so however many devices a cheat plays he has one guess. Two right proofs are both
     * given back: whoever calls this takes none of them then.
     */
    public static final class Request {
        private final String digits;
        private final String root;
        private final String key;
        private final byte[] scanned;
        private final Fresh fresh;
        private boolean closed;

        /** `scanned` is the value in the code this device read, or null when the number was typed. */
        public Request(String digits, String root, String key, byte[] scanned) { this(digits, root, key, scanned, REAL); }

        Request(String digits, String root, String key, byte[] scanned, Fresh fresh) {
            needDigits(digits);
            needKeys(root, key);
            needScanned(scanned);
            this.digits = digits;
            this.root = root;
            this.key = key;
            this.scanned = scanned == null ? null : scanned.clone();
            this.fresh = fresh;
        }

        public synchronized boolean closed() { return closed; }
        public synchronized void close() { closed = true; }

        /** A session of its own with the device that has the person key `peer`. */
        public synchronized Asked to(String peer) {
            needKeys(peer);
            if (closed) throw new IllegalStateException("this request is over");
            Pair pair = new Pair(root, key, peer);
            byte[] request = fresh.bytes(REQUEST_BYTES);
            byte[][] own = fresh.pair();
            byte[] y = start(digits, scanned, pair, request, own[0]);
            Map<String, Object> ask = Json.map("key", key, "request", Crypto.b64url(request), "y", Crypto.b64url(y));
            if (scanned != null) ask.put("mark", Crypto.b64url(mark(scanned, pair, request, y)));
            return new Asked(this, peer, ask, request, own[0], y);
        }

        /** One after another (the lock): of two answers that come together, the second is looked at only when the first was right. */
        private synchronized Checked check(Asked asked, Map<String, Object> answer) throws NoMatch {
            byte[] scalar = asked.scalar;
            asked.scalar = null;
            if (scalar == null || closed) throw new IllegalStateException("this request is over");
            try {
                byte[] yOld = field(answer, "y", 32);
                byte[] proof = field(answer, "proof", 32);
                Done done = conclude(scalar, yOld, asked.request, asked.y, yOld);
                if (!MessageDigest.isEqual(done.oldProof, proof)) throw new NoMatch();
                return new Checked(Json.map("proof", Crypto.b64url(done.newProof)), new Proven(asked.peer, done.toOld, done.toNew, done.join));
            } catch (NoMatch | RuntimeException wrong) {
                closed = true;
                throw new NoMatch();
            }
        }
    }

    /** One device the new device asks. */
    public static final class Asked {
        /** The message to it. */
        public final Map<String, Object> ask;
        private final Request of;
        private final String peer;
        private final byte[] request;
        private final byte[] y;
        private byte[] scalar;

        private Asked(Request of, String peer, Map<String, Object> ask, byte[] request, byte[] scalar, byte[] y) {
            this.of = of;
            this.peer = peer;
            this.ask = ask;
            this.request = request;
            this.scalar = scalar;
            this.y = y;
        }

        /** Checks the old device's proof, once. */
        public Checked check(Map<String, Object> answer) throws NoMatch { return of.check(this, answer); }
    }

    /** The old device's proof was right: `end` goes to it at once. */
    public static final class Checked {
        public final Map<String, Object> end;
        public final Proven proven;
        private Checked(Map<String, Object> end, Proven proven) { this.end = end; this.proven = proven; }
    }

    // ------------------------------------------------------------------ the old device

    /**
     * The old device's side. Null when the message is no request, or says it was scanned and does not prove `scanned`, the value in this
     * device's code (null when it shows none): that one is dropped without a word.
     */
    public static Heard hear(Map<String, Object> ask, String root, String key, byte[] scanned) { return hear(ask, root, key, scanned, REAL); }

    static Heard hear(Map<String, Object> ask, String root, String key, byte[] scanned, Fresh fresh) {
        needKeys(root, key);
        needScanned(scanned);
        Object peer = ask == null ? null : ask.get("key");
        if (read(peer, 32) == null) return null;
        Pair pair = new Pair(root, (String) peer, key);
        try {
            byte[] request = field(ask, "request", REQUEST_BYTES);
            byte[] y = field(ask, "y", 32);
            boolean marked = ask.containsKey("mark");
            if (marked && (scanned == null || !MessageDigest.isEqual(mark(scanned, pair, request, y), field(ask, "mark", 32)))) return null;
            return new Heard(pair, request, y, marked ? scanned.clone() : null, fresh);
        } catch (NoMatch noRequest) { return null; }
    }

    /** A request an old device has heard. It takes digits once; after a wrong pair the new device has to ask again. */
    public static final class Heard {
        /** The key the new device says it has. It is proven only when `finish` gives it back as `peer`. */
        public final String key;
        /** It read the code on this device's screen. */
        public final boolean scanned;
        private final Pair pair;
        private final byte[] request;
        private final byte[] yNew;
        private final byte[] value;
        private final Fresh fresh;
        private boolean typed;
        private boolean closed;
        private Done done;

        private Heard(Pair pair, byte[] request, byte[] yNew, byte[] value, Fresh fresh) {
            this.key = pair.newKey;
            this.scanned = value != null;
            this.pair = pair;
            this.request = request;
            this.yNew = yNew;
            this.value = value;
            this.fresh = fresh;
        }

        /** The person typed these digits: the message to the new device. */
        public synchronized Map<String, Object> answer(String digits) throws NoMatch {
            needDigits(digits);
            if (typed || closed) throw new IllegalStateException("this request is over");
            typed = true;
            byte[] scalar = fresh.pair()[0];
            byte[] yOld = start(digits, value, pair, request, scalar);
            try { done = conclude(scalar, yNew, request, yNew, yOld); }
            catch (RuntimeException badPoint) { throw new NoMatch(); }
            return Json.map("y", Crypto.b64url(yOld), "proof", Crypto.b64url(done.oldProof));
        }

        /** Checks the new device's proof, once. */
        public synchronized Proven finish(Map<String, Object> end) throws NoMatch {
            Done own = done;
            done = null;
            if (own == null || closed) throw new IllegalStateException("this request is over");
            if (!MessageDigest.isEqual(own.newProof, field(end, "proof", 32))) throw new NoMatch();
            return new Proven(key, own.toNew, own.toOld, own.join);
        }

        /** Ends it, also between `answer` and `finish`. */
        public synchronized void close() { closed = true; }
    }

    // ------------------------------------------------------------------ what both sides calculate

    /** Who takes part: R and the person device key of each side (base64url of 32 bytes, as they stand in the signed texts). */
    private static final class Pair {
        final String newKey;
        final byte[] names;
        Pair(String root, String newKey, String oldKey) {
            this.newKey = newKey;
            this.names = Cpace.lvCat(Crypto.utf8("wf-person-proof-v1"), Crypto.utf8(root), Crypto.utf8(newKey), Crypto.utf8(oldKey));
        }
    }

    private static byte[] start(String digits, byte[] scanned, Pair pair, byte[] request, byte[] scalar) {
        return Crypto.x25519(scalar, Cpace.generator(Cpace.lvCat(Crypto.utf8(digits), scanned == null ? NONE : scanned), pair.names, request));
    }

    private static byte[] mark(byte[] scanned, Pair pair, byte[] request, byte[] y) {
        return Crypto.hmac(scanned, Cpace.lvCat(Crypto.utf8("wf-person-scan-v1"), pair.names, request, y));
    }

    /** Both proofs and what follows from the session key. Only `check` and `finish` hand on the keys. */
    private static final class Done { byte[] newProof; byte[] oldProof; byte[] toOld; byte[] toNew; String join; }

    private static Done conclude(byte[] scalar, byte[] other, byte[] request, byte[] yNew, byte[] yOld) {
        Cpace.Said first = new Cpace.Said(yNew, Crypto.utf8("new"));
        Cpace.Said second = new Cpace.Said(yOld, Crypto.utf8("old"));
        byte[] isk = Cpace.sessionKey(scalar, other, request, first, second);
        byte[] keys = Crypto.hkdf(isk, NONE, "wf-person-proof-v1 keys", 80);
        Done done = new Done();
        done.newProof = Cpace.confirmation(isk, request, first);
        done.oldProof = Cpace.confirmation(isk, request, second);
        done.toOld = Arrays.copyOfRange(keys, 0, 32);
        done.toNew = Arrays.copyOfRange(keys, 32, 64);
        done.join = Crypto.b64url(Arrays.copyOfRange(keys, 64, 80));
        return done;
    }

    /** The bytes of a base64url text of exactly `length` bytes in its one right spelling, else null. */
    private static byte[] read(Object text, int length) {
        if (!(text instanceof String) || ((String) text).length() != (length * 4 + 2) / 3) return null;
        try {
            byte[] out = Crypto.fromB64url((String) text);
            return Crypto.b64url(out).equals(text) ? out : null;
        } catch (IllegalArgumentException notBase64) { return null; }
    }

    /** A field of a message from outside, or no match. */
    private static byte[] field(Map<String, Object> message, String name, int length) throws NoMatch {
        byte[] out = message == null ? null : read(message.get(name), length);
        if (out == null) throw new NoMatch();
        return out;
    }

    private static void needKeys(String... keys) { for (String key : keys) if (read(key, 32) == null) throw new IllegalArgumentException("bad key"); }
    private static void needScanned(byte[] value) { if (value != null && value.length != SCAN_BYTES) throw new IllegalArgumentException("bad scanned value"); }
    private static void needDigits(String digits) {
        if (digits == null || digits.length() != 2 || !ascii(digits.charAt(0)) || !ascii(digits.charAt(1))) throw new IllegalArgumentException("two digits are needed");
    }
    private static boolean ascii(char c) { return c >= '0' && c <= '9'; }
}
