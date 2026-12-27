// Owns: the one spelling of a key and of a signature in a person's device list ("My ID", 23.12.2026), as the desktop's
// apps/desktop/src/shared/person/keys.ts, where the why of every rule stands: base64url with its unused last bits at zero, a point only
// in its shortest form, and never one of the few points of small order, neither as a key nor as the first half of a signature. And
// what counts beside the answer of the library that checks a signature.
// Written without java.util.regex: Android's own takes digits of every script for \d, the JDK's does not.
// Never: holds a private key.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import java.math.BigInteger;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

public final class Keys {
    private static final String LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    /** The last letter of 32 bytes carries two unused bits, that of 64 bytes four. */
    private static final String KEY_ENDS = "AEIMQUYcgkosw048";
    private static final String SIGNATURE_ENDS = "AQgw";

    private static final BigInteger P = BigInteger.ONE.shiftLeft(255).subtract(BigInteger.valueOf(19));
    /** The order of the main group: the second half of a signature is smaller. */
    private static final BigInteger ORDER = BigInteger.ONE.shiftLeft(252).add(new BigInteger("27742317777372353535851937790883648493"));

    /** The y of every point of small order: 0, 1, -1 and the two of order 8. */
    private static final BigInteger EIGHTH = new BigInteger("05fc536d880238b13933c6d305acdfd5f098eff289f4c345b027b2c28f95e826", 16);
    private static final Set<BigInteger> WEAK = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            BigInteger.ZERO, BigInteger.ONE, P.subtract(BigInteger.ONE), EIGHTH, P.subtract(EIGHTH))));

    /** Points found in the main group - keys, and what signatures begin with - so that each is worked out once and not at every check. */
    static final Set<BigInteger> ORDINARY = ConcurrentHashMap.newKeySet();
    private static final int MOST_ORDINARY = 4_000;

    private Keys() {}

    /** Whether `value` is the one spelling of a key a device can have. */
    public static boolean isKey(Object value) {
        return isLetters(value, 43, 43) && endsWithOneOf((String) value, KEY_ENDS) && isPlain(Crypto.fromB64url((String) value));
    }

    /** Whether `value` is the one spelling of a signature and does not begin with a point of small order. */
    public static boolean isSig(Object value) {
        return isLetters(value, 86, 86) && endsWithOneOf((String) value, SIGNATURE_ENDS) && isPlain(Arrays.copyOf(Crypto.fromB64url((String) value), 32));
    }

    /** Whether `value` is a text of `least` to `most` letters of base64url and nothing else. */
    static boolean isLetters(Object value, int least, int most) {
        if (!(value instanceof String)) return false;
        String text = (String) value;
        if (text.length() < least || text.length() > most) return false;
        for (int i = 0; i < text.length(); i++) if (LETTERS.indexOf(text.charAt(i)) < 0) return false;
        return true;
    }

    private static boolean endsWithOneOf(String text, String ends) { return ends.indexOf(text.charAt(text.length() - 1)) >= 0; }

    /** Whether these 32 bytes are neither a point of small order nor a second spelling of one: a y from 2^255-19 on is a small y again. */
    private static boolean isPlain(byte[] point) {
        BigInteger y = numberIn(point).clearBit(255); // the highest bit says which x is meant
        return y.compareTo(P) < 0 && !WEAK.contains(y);
    }

    /** The number in these bytes, little end first, as Ed25519 writes its numbers. */
    private static BigInteger numberIn(byte[] raw) {
        byte[] turned = new byte[raw.length];
        for (int i = 0; i < raw.length; i++) turned[i] = raw[raw.length - 1 - i];
        return new BigInteger(1, turned);
    }

    /**
     * Whether `key` signed exactly `text`. Of what is well spelled the library is asked first, so rubbish stays cheap; its yes counts only
     * for a signature and a key without a small part, on which every library agrees. One that throws says no.
     */
    public static boolean signedBy(Verify verify, String key, String text, String sig) {
        if (!isKey(key) || !isSig(sig)) return false;
        try {
            byte[] pub = Crypto.fromB64url(key);
            byte[] raw = Crypto.fromB64url(sig);
            if (!verify.fits(pub, text, raw) || numberIn(Arrays.copyOfRange(raw, 32, 64)).compareTo(ORDER) >= 0) return false;
            return inGroup(Arrays.copyOf(raw, 32)) && inGroup(pub);
        } catch (RuntimeException error) { return false; }
    }

    private static boolean inGroup(byte[] point) {
        BigInteger name = numberIn(point);
        if (ORDINARY.contains(name)) return true;
        if (!Signatures.inMainGroup(point)) return false;
        if (ORDINARY.size() >= MOST_ORDINARY) ORDINARY.clear();
        ORDINARY.add(name);
        return true;
    }
}
