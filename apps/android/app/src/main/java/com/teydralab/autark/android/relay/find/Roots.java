// Owns: where two devices meet on public relays (29.12.2026), byte for byte as the PC's shared/link/find/roots.ts: the root of two
// paired devices and of a device's door, and from a root the topic of the hour, the key that seals and the order of the relays. A
// relay sees random text on a random topic.
//   place   the bytes the relay order is worked out from: for a pair and a door the listener's fingerprint, one inbox for all of them;
//           where a pairing begins (a number, a QR code, a join code) the root itself, and its talk stays with the one it began on
// The find key is the X25519 form of the Ed25519 device key that every signed list already holds. Its secret stays with the keeper of
// the device key (DeviceKey.pairRoot), which hands out the pair's root alone.
// A sealed message: base64 of iv (12) | AES-256-GCM of (length, 4 bytes big-endian | JSON | zeros up to one of SIZES) and its tag.
// Vectors: apps/desktop/test/link-vectors/find-v1.json.
// Never: what a message says (Messages), relays, sockets or time.
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.relay.Crypto;
import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.TreeMap;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

public final class Roots {
    static final int HOUR = 3600, IV = 12, TAG = 16, HEAD = 4;
    /** The plain sizes a message is filled up to, and the characters each of them gives. */
    static final int[] SIZES = {512, 1024, 2048, 4096, 6116}, CHARS = {720, 1404, 2768, 5500, 8192};
    /** The longest JSON a message can hold, in bytes. */
    static final int MAX_JSON = 6116 - HEAD;

    private static final byte[] NONE = new byte[0];
    private static final BigInteger P = BigInteger.ONE.shiftLeft(255).subtract(BigInteger.valueOf(19));

    private Roots() {}

    // ------------------------------------------------------------------ the roots

    /** The X25519 public key of an Ed25519 one: u = (1 + y) / (1 - y), y without the sign bit. */
    static byte[] findPublic(byte[] devicePublic) {
        need(devicePublic, 32);
        BigInteger y = new BigInteger(1, turned(devicePublic)).clearBit(255).mod(P);
        BigInteger u = y.add(BigInteger.ONE).multiply(BigInteger.ONE.subtract(y).mod(P).modPow(P.subtract(BigInteger.valueOf(2)), P)).mod(P);
        byte[] big = u.toByteArray(), out = new byte[32];
        for (int i = 0; i < Math.min(32, big.length); i++) out[i] = big[big.length - 1 - i];
        return out;
    }

    private static byte[] turned(byte[] bytes) {
        byte[] out = new byte[bytes.length];
        for (int i = 0; i < bytes.length; i++) out[i] = bytes[bytes.length - 1 - i];
        return out;
    }

    /** The root of two devices, for the keeper of `mine`: `seed` is its Ed25519 seed. Throws for a key that gives nothing secret. */
    public static byte[] pair(byte[] seed, byte[] theirDevicePublic) {
        need(seed, 32);
        byte[] secret = Arrays.copyOf(digest("SHA-512", seed), 32), shared = null;
        try {
            shared = Crypto.x25519(secret, findPublic(theirDevicePublic));
            String mine = Strict.hex(place(Crypto.ed25519Public(seed))), theirs = Strict.hex(place(theirDevicePublic));
            byte[] a = place(Crypto.ed25519Public(seed)), b = place(theirDevicePublic);
            return Crypto.hkdf(shared, mine.compareTo(theirs) < 0 ? Crypto.concat(a, b) : Crypto.concat(b, a), "wf-root-pair-v1", 32);
        } finally {
            Arrays.fill(secret, (byte) 0);
            if (shared != null) Arrays.fill(shared, (byte) 0);
        }
    }

    /** Where the listener with this device key stands with its pairs and its door. */
    static byte[] place(byte[] listenerPublic) { need(listenerPublic, 32); return Crypto.sha256(listenerPublic); }

    /** The door of a device, for one it does not know yet. */
    static byte[] door(byte[] listenerPublic) { return Crypto.sha256(Strict.utf8("wf-root-door-v1|" + Strict.hex(place(listenerPublic)))); }

    /** Where a pairing goes on: the root, and the bytes its relays are ordered by. */
    static final class Meeting {
        final byte[] root, place;
        Meeting(byte[] root, byte[] place) { this.root = root; this.place = place; }
    }

    private static Meeting meeting(byte[] root) { return new Meeting(root, root); }

    /** Where whoever has these nine digits asks a person's devices, or a company's main PC. */
    static Meeting number(String number, boolean company) {
        if (!number.matches("[0-9]{9}")) throw new IllegalArgumentException("a number has nine digits");
        return meeting(Crypto.sha256(Strict.utf8("wf-root-" + (company ? "company" : "person") + "-v1|" + number)));
    }

    /** From the 16 random bytes in a QR code. */
    static Meeting qr(byte[] value) {
        need(value, 16);
        return meeting(Crypto.sha256(Crypto.concat(Strict.utf8("wf-root-qr-v1|"), value)));
    }

    /** From the last 43 characters of a join code. */
    static Meeting code(String last43) {
        if (!last43.matches("[A-Za-z0-9_-]{43}")) throw new IllegalArgumentException("43 characters are needed");
        return meeting(Crypto.sha256(Strict.utf8("wf-root-code-v1|" + last43)));
    }

    /** What an `ask` and its `take` share from here on. Throws for a key that gives nothing secret. */
    static Meeting talk(byte[] mine, byte[] theirs, byte[] q, Meeting began) {
        need(q, 16);
        return new Meeting(Crypto.hkdf(Crypto.x25519(mine, theirs), q, "wf-root-talk-v1", 32), began.place);
    }

    // ------------------------------------------------------------------ topic, order, keys

    static byte[] derive(byte[] root, String label) { return Crypto.hkdf(root, NONE, "no-server/find/1/" + label, 32); }

    static long hour(long seconds) { return Math.floorDiv(seconds, (long) HOUR); }

    /** The topic of an hour: 64 hex characters, the event's `p` tag. `topicKey`: derive(root, "topic"). */
    static String topic(byte[] topicKey, long hour) { return Strict.hex(Crypto.hmac(topicKey, Strict.utf8("t" + hour))); }

    /** All relays of the list in the order both sides walk them: the smallest value first. */
    static List<String> order(byte[] place, List<String> relays) {
        byte[] rank = derive(place, "rank");
        TreeMap<String, String> ranked = new TreeMap<>();
        for (String relay : relays) ranked.put(Strict.hex(Crypto.hmac(rank, Strict.utf8(relay))), relay);
        return new ArrayList<>(ranked.values());
    }

    // ------------------------------------------------------------------ the seal

    /** The content of an event. `iv`: 12 fresh random bytes, never used twice. */
    static String seal(byte[] sealKey, byte[] json, byte[] iv) {
        need(iv, IV);
        int size = 0;
        for (int one : SIZES) if (size == 0 && HEAD + json.length <= one) size = one;
        if (size == 0) throw new IllegalArgumentException("a message holds at most " + MAX_JSON + " bytes");
        byte[] plain = ByteBuffer.allocate(size).putInt(json.length).put(json).array();
        try { return Strict.b64(Crypto.concat(iv, cipher(Cipher.ENCRYPT_MODE, sealKey, iv).doFinal(plain))); }
        catch (GeneralSecurityException error) { throw new IllegalStateException(error); }
    }

    /** The JSON bytes in an event's content; null: another length or spelling, another key, or changed. What the filling holds is not looked at. */
    static byte[] open(byte[] sealKey, String content) {
        int size = 0;
        for (int i = 0; i < CHARS.length; i++) if (content.length() == CHARS[i]) size = SIZES[i];
        if (size == 0) return null;
        byte[] all = Strict.b64(content);
        if (all == null || all.length != IV + size + TAG) return null;
        try {
            byte[] plain = cipher(Cipher.DECRYPT_MODE, sealKey, Arrays.copyOf(all, IV)).doFinal(all, IV, all.length - IV);
            int length = ByteBuffer.wrap(plain).getInt();
            return length >= 0 && length <= size - HEAD ? Arrays.copyOfRange(plain, HEAD, HEAD + length) : null;
        } catch (GeneralSecurityException error) { return null; }
    }

    private static Cipher cipher(int mode, byte[] key, byte[] iv) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(TAG * 8, iv));
        return cipher;
    }

    private static byte[] digest(String name, byte[] data) {
        try { return MessageDigest.getInstance(name).digest(data); } catch (GeneralSecurityException error) { throw new IllegalStateException(error); }
    }

    private static void need(byte[] bytes, int length) { if (bytes.length != length) throw new IllegalArgumentException(length + " bytes are needed"); }
}
