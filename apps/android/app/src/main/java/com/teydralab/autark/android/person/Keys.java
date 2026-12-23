// Owns: the one spelling of a key and of a signature in a person's device list ("My ID", 23.12.2026), as the desktop's
// apps/desktop/src/shared/person/keys.ts, where the why of every rule stands: base64url with its unused last bits at zero, a point only
// in its shortest form, and never one of the few points of small order, neither as a key nor as the first half of a signature.
// Written without java.util.regex: Android's own takes digits of every script for \d, the JDK's does not.
// Never: checks a signature (Signatures), holds a private key.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import java.math.BigInteger;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

public final class Keys {
    private static final String LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    /** The last letter of 32 bytes carries two unused bits, that of 64 bytes four. */
    private static final String KEY_ENDS = "AEIMQUYcgkosw048";
    private static final String SIGNATURE_ENDS = "AQgw";

    /** The y of every point of small order: 0, 1, -1 and the two of order 8. */
    private static final BigInteger EIGHTH = new BigInteger("05fc536d880238b13933c6d305acdfd5f098eff289f4c345b027b2c28f95e826", 16);
    private static final Set<BigInteger> WEAK = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            BigInteger.ZERO, BigInteger.ONE, Signatures.P.subtract(BigInteger.ONE), EIGHTH, Signatures.P.subtract(EIGHTH))));

    private Keys() {}

    /** Whether `value` is the one spelling of a key a device can have. */
    public static boolean isKey(Object value) {
        return isLetters(value, 43, 43) && endsWithOneOf((String) value, KEY_ENDS) && isPlain(Crypto.fromB64url((String) value));
    }

    /** Whether `value` is a signature every library judges alike: its first half is a point. */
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
        BigInteger y = Signatures.yOf(point);
        return y.compareTo(Signatures.P) < 0 && !WEAK.contains(y);
    }

    /** Whether `key` signed exactly `text`. Both must have passed isKey and isSig. A library that throws says no. */
    static boolean signedBy(Verify verify, String key, String text, String sig) {
        try { return verify.fits(Crypto.fromB64url(key), text, Crypto.fromB64url(sig)); }
        catch (RuntimeException error) { return false; }
    }
}
