package com.teydralab.autark.android.shell;

import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.SocketTimeoutException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * What is said inside the TLS connection while pairing: one SPAKE2 message each way, then who each side is, encrypted with the key that
 * only the right six digits give.
 * Written from AOSP packages/modules/adb (Apache-2.0): pairing_connection/pairing_connection.cpp (packets and their order),
 * pairing_auth/aes_128_gcm.cpp (key and nonce), proto/pairing.proto (packet types); the public key's form from system/core
 * libcrypto_utils/android_pubkey.cpp (Apache-2.0).
 * Owns: the packets, their encryption, the public key's text. Never: the socket (AdbPairing) or Android classes, so that host tests run it.
 */
final class AdbPairingTalk {
    private static final byte VERSION = 1;
    private static final byte SPAKE2_MSG = 0;
    private static final byte PEER_INFO = 1;
    private static final int LONGEST = 2 * 8192;
    /** One type byte and 8191 bytes of data, always sent whole. */
    static final int PEER_INFO_SIZE = 8192;
    static final byte RSA_PUBLIC_KEY = 0;
    static final byte DEVICE_GUID = 1;

    /** Runs the client's side. exported is what TLS gives both ends of this one connection. Returns the phone's adb id. */
    static String run(InputStream from, OutputStream to, String code, byte[] exported, String publicKey) throws IOException {
        byte[] digits = code.getBytes(StandardCharsets.US_ASCII);
        byte[] password = Arrays.copyOf(digits, digits.length + exported.length);
        System.arraycopy(exported, 0, password, digits.length, exported.length);
        DataInputStream in = new DataInputStream(from);
        try {
            Spake2 spake = Spake2.client(password);
            send(to, SPAKE2_MSG, spake.message());
            byte[] theirs = read(in, SPAKE2_MSG);
            byte[] key = cipherKey(spake.key(theirs));
            send(to, PEER_INFO, crypt(Cipher.ENCRYPT_MODE, key, 0, peerInfo(RSA_PUBLIC_KEY, publicKey)));
            byte[] info;
            try {
                info = crypt(Cipher.DECRYPT_MODE, key, 0, read(in, PEER_INFO));
            } catch (SocketTimeoutException slow) {
                throw slow;
            } catch (AdbFailure strange) {
                throw strange;
            } catch (IOException | GeneralSecurityException refused) { // it decrypts ours first or closes: both mean another password
                throw new AdbFailure(AdbFailure.Kind.WRONG_CODE, "the phone's answer does not open with this code", refused);
            }
            if (info.length != PEER_INFO_SIZE || info[0] != DEVICE_GUID) throw new AdbFailure(AdbFailure.Kind.PROTOCOL, "no device id in the answer");
            return text(info);
        } catch (GeneralSecurityException broken) {
            throw new AdbFailure(AdbFailure.Kind.PROTOCOL, "the key exchange failed", broken);
        } finally {
            Arrays.fill(password, (byte) 0);
            Arrays.fill(digits, (byte) 0);
        }
    }

    static void send(OutputStream out, byte type, byte[] payload) throws IOException {
        out.write(ByteBuffer.allocate(6 + payload.length).put(VERSION).put(type).putInt(payload.length).put(payload).array());
        out.flush();
    }

    static byte[] read(DataInputStream in, byte type) throws IOException {
        byte version = in.readByte();
        byte got = in.readByte();
        int length = in.readInt();
        if (version != VERSION || got != type || length <= 0 || length > LONGEST) {
            throw new AdbFailure(AdbFailure.Kind.PROTOCOL, "pairing packet version " + version + ", type " + got + ", length " + length);
        }
        byte[] payload = new byte[length];
        in.readFully(payload);
        return payload;
    }

    /** HKDF-SHA256 (RFC 5869) without salt; one block is enough for the 16 bytes AES needs. */
    static byte[] cipherKey(byte[] shared) throws GeneralSecurityException {
        byte[] early = hmac(new byte[32], shared);
        byte[] info = "adb pairing_auth aes-128-gcm key\u0001".getBytes(StandardCharsets.US_ASCII); // the last byte is HKDF's block number
        return Arrays.copyOf(hmac(early, info), 16);
    }

    private static byte[] hmac(byte[] key, byte[] data) throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        return mac.doFinal(data);
    }

    /** Each direction counts its messages; the count, little-endian, is the nonce. */
    static byte[] crypt(int mode, byte[] key, long count, byte[] data) throws GeneralSecurityException {
        byte[] nonce = new byte[12];
        System.arraycopy(Spake2.littleEndian(BigInteger.valueOf(count), 8), 0, nonce, 0, 8);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
        return cipher.doFinal(data);
    }

    static byte[] peerInfo(byte type, String text) {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > PEER_INFO_SIZE - 2) throw new IllegalArgumentException("longer than a peer info");
        byte[] out = new byte[PEER_INFO_SIZE];
        out[0] = type;
        System.arraycopy(bytes, 0, out, 1, bytes.length);
        return out;
    }

    static String text(byte[] info) {
        int end = 1;
        while (end < info.length && info[end] != 0) end++;
        return new String(info, 1, end - 1, StandardCharsets.UTF_8);
    }

    /** The key as adb writes it: Android's own struct in base64, a space, and the name shown under "Paired devices" (no spaces in it). */
    static String publicKey(BigInteger modulus, BigInteger exponent, String name) {
        return Base64.getEncoder().encodeToString(keyStruct(modulus, exponent)) + " " + name;
    }

    /** Little-endian: length in words, -1/n mod 2^32, n, (2^2048)^2 mod n, the exponent. */
    static byte[] keyStruct(BigInteger modulus, BigInteger exponent) {
        if (modulus.bitLength() != 2048) throw new IllegalArgumentException("adb takes RSA keys of 2048 bits only");
        BigInteger word = BigInteger.ONE.shiftLeft(32);
        return ByteBuffer.allocate(524)
            .put(Spake2.littleEndian(BigInteger.valueOf(64), 4))
            .put(Spake2.littleEndian(word.subtract(modulus.modInverse(word)), 4))
            .put(Spake2.littleEndian(modulus, 256))
            .put(Spake2.littleEndian(BigInteger.ONE.shiftLeft(4096).mod(modulus), 256))
            .put(Spake2.littleEndian(exponent, 4))
            .array();
    }
}
