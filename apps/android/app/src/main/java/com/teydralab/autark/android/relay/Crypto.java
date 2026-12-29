// Owns: the exact primitives Autark's PCs use for the meeting server and the peer channel (Ed25519 device keys,
// X25519, HKDF-SHA256, AES-256-GCM with counter nonces, base64url without padding), byte for byte as
// the desktop's link core apps/desktop/src/shared/link (crypto, handshake, channel, seal; vectors: test/relay/LinkVectorsTest),
// and the two codes of identity-sync P5 (shared/company/codes.ts: the Company ID and a user's Personal ID, 9 digits with a
// Luhn check digit; vectors: test/relay/CompanyVectorsTest). Never: stores keys or logs them.
package com.teydralab.autark.android.relay;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.bouncycastle.math.ec.rfc7748.X25519;
import org.bouncycastle.math.ec.rfc8032.Ed25519;

public final class Crypto {
    public static final SecureRandom RANDOM = new SecureRandom();

    private Crypto() {}

    public static String b64url(byte[] data) { return Base64.getUrlEncoder().withoutPadding().encodeToString(data); }

    /** Standard base64 with padding (HTTP headers, the PC's stream bytes). */
    public static String b64urlStd(byte[] data) { return Base64.getEncoder().encodeToString(data); }

    public static byte[] fromB64url(String text) { return Base64.getUrlDecoder().decode(text.replace("=", "")); }

    public static byte[] utf8(String text) { return text.getBytes(StandardCharsets.UTF_8); }

    public static byte[] random(int length) {
        byte[] out = new byte[length];
        RANDOM.nextBytes(out);
        return out;
    }

    public static byte[] concat(byte[]... parts) {
        int length = 0;
        for (byte[] part : parts) length += part.length;
        byte[] out = new byte[length];
        int at = 0;
        for (byte[] part : parts) { System.arraycopy(part, 0, out, at, part.length); at += part.length; }
        return out;
    }

    public static byte[] sha256(byte[] data) {
        try { return MessageDigest.getInstance("SHA-256").digest(data); }
        catch (GeneralSecurityException error) { throw new IllegalStateException(error); }
    }

    static byte[] sha512(byte[] data) {
        try { return MessageDigest.getInstance("SHA-512").digest(data); }
        catch (GeneralSecurityException error) { throw new IllegalStateException(error); }
    }

    public static byte[] hmac(byte[] key, byte[] data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(data);
        } catch (GeneralSecurityException error) { throw new IllegalStateException(error); }
    }

    public static String hex(byte[] data) {
        StringBuilder out = new StringBuilder();
        for (byte b : data) out.append(String.format(java.util.Locale.ROOT, "%02x", b & 0xff));
        return out.toString();
    }

    /** The device fingerprint: sha256 (hex) of the raw Ed25519 public key. */
    public static String fingerprint(byte[] publicKey) { return hex(sha256(publicKey)); }

    /** The 9 digits of `text` (shared/company/codes.ts codeOf): 8 from its SHA-256, then the Luhn check digit. */
    public static String codeOf(String text) {
        byte[] digest = sha256(utf8(text));
        long high = ((digest[0] & 0xffL) << 24) | ((digest[1] & 0xffL) << 16) | ((digest[2] & 0xffL) << 8) | (digest[3] & 0xffL);
        String all = String.format(java.util.Locale.ROOT, "%010d", high * 4 + (digest[4] & 3));
        String payload = all.substring(all.length() - 8);
        return payload + luhn(payload);
    }

    /** The Luhn check digit of a digit string. */
    static int luhn(String payload) {
        int sum = 0;
        for (int i = 0; i < payload.length(); i++) {
            int digit = payload.charAt(payload.length() - 1 - i) - '0';
            if (i % 2 == 0) { digit *= 2; if (digit > 9) digit -= 9; }
            sum += digit;
        }
        return (10 - (sum % 10)) % 10;
    }

    /** True when the last of these 9 digits is the Luhn check digit of the first 8 (a typed code without a typo). */
    public static boolean codeOk(String digits) {
        return digits != null && digits.matches("\\d{9}") && luhn(digits.substring(0, 8)) == digits.charAt(8) - '0';
    }

    /** The 9-digit Remote ID of a fingerprint (remote/id.ts): 8 digits from a hash plus a Luhn check digit. */
    public static String remoteId(String fingerprint) { return codeOf("wf-remote-id-v1|" + fingerprint.toLowerCase(java.util.Locale.ROOT)); }

    /** The Company ID of a company key (raw Ed25519 public key, base64url): the Remote ID of its fingerprint. */
    public static String companyId(String companyPub) { return remoteId(fingerprint(fromB64url(companyPub))); }

    /** Only new companies use the +2 check digit. The key alone cannot tell which number it owns. */
    public static String companyId(String companyPub, boolean shifted) {
        if (!shifted) return companyId(companyPub);
        String code = codeOf("wf-company-id-v2|" + fingerprint(fromB64url(companyPub)));
        return code.substring(0, 8) + ((code.charAt(8) - '0' + 2) % 10);
    }

    static boolean shiftedCompanyId(String digits) {
        return digits != null && digits.matches("[0-9]{9}") && (luhn(digits.substring(0, 8)) + 2) % 10 == digits.charAt(8) - '0';
    }

    static boolean companyMatches(String pub, String digits) {
        return companyId(pub, shiftedCompanyId(digits)).equals(digits);
    }

    /** The Personal ID ("My ID") of user `n` in the company with this key. */
    public static String personalId(String companyPub, long n) { return codeOf("wf-personal-id-v1|" + companyPub + "|" + n); }

    // ------------------------------------------------------------------ Ed25519 device key

    public static byte[] newSeed() { return random(32); }

    public static byte[] ed25519Public(byte[] seed) {
        byte[] out = new byte[32];
        Ed25519.generatePublicKey(seed, 0, out, 0);
        return out;
    }

    public static byte[] sign(byte[] seed, byte[] message) {
        byte[] out = new byte[64];
        Ed25519.sign(seed, 0, message, 0, message.length, out, 0);
        return out;
    }

    public static boolean verify(byte[] publicKey, byte[] message, byte[] signature) {
        if (publicKey == null || publicKey.length != 32 || signature == null || signature.length != 64) return false;
        try { return Ed25519.verify(signature, 0, publicKey, 0, message, 0, message.length); }
        catch (RuntimeException error) { return false; }
    }

    // ------------------------------------------------------------------ X25519

    /** A fresh X25519 pair: [0] private, [1] public. */
    public static byte[][] x25519Pair() {
        byte[] secret = new byte[32];
        X25519.generatePrivateKey(RANDOM, secret);
        byte[] pub = new byte[32];
        X25519.generatePublicKey(secret, 0, pub, 0);
        return new byte[][] { secret, pub };
    }

    public static byte[] x25519(byte[] secret, byte[] peerPublic) {
        if (peerPublic == null || peerPublic.length != 32) throw new IllegalArgumentException("bad key");
        byte[] out = new byte[32];
        if (!X25519.calculateAgreement(secret, 0, peerPublic, 0, out, 0)) throw new IllegalArgumentException("weak key");
        return out;
    }

    // ------------------------------------------------------------------ HKDF and AES-GCM

    public static byte[] hkdf(byte[] ikm, byte[] salt, String info, int length) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(salt.length == 0 ? new byte[32] : salt, "HmacSHA256"));
            byte[] prk = mac.doFinal(ikm);
            mac.init(new SecretKeySpec(prk, "HmacSHA256"));
            byte[] out = new byte[length];
            byte[] previous = new byte[0];
            int at = 0;
            for (int i = 1; at < length; i++) {
                mac.update(previous);
                mac.update(utf8(info));
                mac.update((byte) i);
                previous = mac.doFinal();
                int take = Math.min(previous.length, length - at);
                System.arraycopy(previous, 0, out, at, take);
                at += take;
            }
            return out;
        } catch (GeneralSecurityException error) { throw new IllegalStateException(error); }
    }

    static byte[] nonce(long counter) {
        byte[] out = new byte[12];
        for (int i = 0; i < 8; i++) out[4 + i] = (byte) (counter >>> (56 - 8 * i));
        return out;
    }

    public static byte[] seal(byte[] key, long counter, byte[] plain) {
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce(counter)));
            return cipher.doFinal(plain);
        } catch (GeneralSecurityException error) { throw new IllegalStateException(error); }
    }

    /** The plain bytes, or null when the frame does not open with this key and counter. */
    public static byte[] open(byte[] key, long counter, byte[] sealed, int offset, int length) {
        if (length < 16) return null;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce(counter)));
            return cipher.doFinal(sealed, offset, length);
        } catch (GeneralSecurityException error) { return null; }
    }
}
