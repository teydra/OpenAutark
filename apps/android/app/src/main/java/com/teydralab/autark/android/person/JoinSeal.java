// The keys of one talk between a new device and one that is in (My ID, joining), byte for byte as the desktop's shared/link/talk-seal.ts
// (vectors: person-join-v1.json, groups `sealed` and `talks`). Both begin with the two keys that the new one's `e` and the old one's box
// give. The new one makes an `e` for every talk. The old one draws 32 bytes for every talk and says everything under a key made from them;
// they stand in front of its first sealed word. So every talk has keys of its own. Once the digits are proved, both go on with the keys of
// that proof (`proven`).
// Owns: these keys, their counters and the form of the old one's first word. Never: what a word says or its parts (SealedTalk).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DigitProof;
import java.util.Arrays;

final class JoinSeal {
    private static final String ASK = "wf-my-id-ask-v1";
    private static final String TALK = "wf-my-id-talk-v1";
    /** How many bytes the old one draws. */
    static final int DRAWN = 32;
    private static final int TAG = 16;

    /** One end of a talk: a counter of its own for each direction, so everything is opened once and in order. */
    interface Cipher {
        byte[] seal(byte[] plain);
        /** Null: it does not open here and now. */
        byte[] open(byte[] frame);
    }

    /** Where `e` and the drawn bytes come from: always `REAL`, except in the vector test. */
    interface Fresh { byte[][] pair(); byte[] bytes(int length); }
    static final Fresh REAL = new Fresh() {
        @Override public byte[][] pair() { return Crypto.x25519Pair(); }
        @Override public byte[] bytes(int length) { return Crypto.random(length); }
    };

    private JoinSeal() {}

    /** One key for each direction, both counters from 0. */
    static final class Counter implements Cipher {
        private final byte[] send;
        private final byte[] receive;
        private long sent;
        private long received;
        Counter(byte[] send, byte[] receive) { this.send = send; this.receive = receive; }
        @Override public byte[] seal(byte[] plain) { return Crypto.seal(send, sent++, plain); }
        @Override public byte[] open(byte[] frame) { return frame.length < TAG ? null : Crypto.open(receive, received++, frame, 0, frame.length); }
    }

    /** From a right proof on. */
    static Cipher proven(DigitProof.Proven proven) { return new Counter(proven.send, proven.receive); }

    /** The new device's end: `e` goes along with its first word. */
    static final class Opened {
        final String e;
        final Cipher cipher;
        private Opened(String e, Cipher cipher) { this.e = e; this.cipher = cipher; }
    }

    /** A new talk with the device whose box key is `box`. Throws when that is no key. */
    static Opened open(String box) { return open(box, REAL); }

    static Opened open(String box, Fresh fresh) {
        byte[] owner = key(box);
        if (owner == null) throw new IllegalArgumentException("no box");
        byte[][] own = fresh.pair();
        byte[] both = Crypto.hkdf(Crypto.x25519(own[0], owner), Crypto.concat(own[1], owner), ASK, 64);
        byte[] toOwner = Arrays.copyOfRange(both, 0, 32);
        byte[] toOpener = Arrays.copyOfRange(both, 32, 64);
        return new Opened(Crypto.b64url(own[1]), new Cipher() {
            private long sent;
            private Cipher hears;
            @Override public byte[] seal(byte[] plain) { return Crypto.seal(toOwner, sent++, plain); }
            @Override public byte[] open(byte[] frame) {
                if (hears != null) return hears.open(frame);
                if (frame.length < DRAWN + TAG) return null;
                hears = new Counter(toOwner, ofTalk(toOpener, Arrays.copyOf(frame, DRAWN))); // it only opens
                return hears.open(Arrays.copyOfRange(frame, DRAWN, frame.length));
            }
        });
    }

    /** The end of the device that is in, one for every talk; null when `e` is malformed. `box`: its own pair, private half first. */
    static Cipher answer(byte[][] box, Object e) { return answer(box, e, REAL); }

    static Cipher answer(byte[][] box, Object e, Fresh fresh) {
        byte[] other = key(e);
        if (other == null) return null;
        byte[] shared;
        try { shared = Crypto.x25519(box[0], other); } catch (RuntimeException badPoint) { return null; }
        byte[] both = Crypto.hkdf(shared, Crypto.concat(other, box[1]), ASK, 64);
        byte[] drawn = fresh.bytes(DRAWN);
        Cipher cipher = new Counter(ofTalk(Arrays.copyOfRange(both, 32, 64), drawn), Arrays.copyOfRange(both, 0, 32));
        return new Cipher() {
            private boolean said;
            @Override public byte[] open(byte[] frame) { return cipher.open(frame); }
            @Override public byte[] seal(byte[] plain) {
                byte[] sealed = cipher.seal(plain);
                if (said) return sealed;
                said = true;
                return Crypto.concat(drawn, sealed);
            }
        };
    }

    private static byte[] ofTalk(byte[] toOpener, byte[] drawn) { return Crypto.hkdf(toOpener, drawn, TALK, 32); }

    /** The 32 bytes of a key in base64url, else null. */
    private static byte[] key(Object text) {
        if (!(text instanceof String) || ((String) text).length() > 64) return null;
        try {
            byte[] raw = Crypto.fromB64url((String) text);
            return raw.length == 32 ? raw : null;
        } catch (IllegalArgumentException notBase64) { return null; }
    }
}
