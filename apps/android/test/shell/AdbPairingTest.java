package com.teydralab.autark.android.shell;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.PipedInputStream;
import java.io.PipedOutputStream;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;

/**
 * Pairing with adbd as far as a PC can prove it: the curve and SPAKE2's points against their seeds, both sides reaching one key, a wrong
 * code failing on both, and the public key against AOSP's own test vector. The proof against a real adbd ran on emulators.
 */
public final class AdbPairingTest {
    /** kKey2048 of AOSP system/core libcrypto_utils/tests/android_pubkey_test.cpp (Apache-2.0). */
    private static final String AOSP_KEY = "QAAAAAV1YdEz8C0SRfuuBwIVTzoro7xJvRQHoMCfDFJgd5+iMdCn+37e+8kFwJf3dJnm0Qimwlla2Dcd4EheY0QEiwUg9iVnOLK2+b62HX8bcYrrt/gBwV73"
        + "/kgIJw8nKmQaQ43PWjNcGMX05/7u0xJirWF4mgOwr6uRV0a/GMa8DGtVzdrEzJhGkZm8o8pshqYcj8r49ooAjgXXE0Pi8hoT81ATpPJOQbE2eFVMXifFwEvY"
        + "k6p+8JAIECZybbkhrk0BS1Ud5x5eMW5i0TMmy9v+cpjIBhwS3/x05Xpv9aNjCOMCaE18cAXslX4kpLxMzTkUtSqPweNO+vhwUI/Vjse1MolNu2rBwaJCV1e9"
        + "Ktym/ciGRGoDXU0o4d60qaUDYXpfsQkXK5yiVCitNMlfbJ+40ql4p6qzES9lm05nDMwgNr8mK07A1L0iZMQcVmnbX4nhdWiNDqscEBrAEl1vvQm7R8vnNO9W"
        + "q+rD6X+aPektFGElN1w7S69aS8iZGjKPVAfTV4o9KveefpIqUOnY29YD045UMs6Hk5LndeFreBqFwkahMbvHuR3RceDim5wNo8+TTYd7ZdnaTNlqpjbCx+Mz"
        + "4sOD0XJUMIFeNCxh7vRIl7aqR2oFCdhNkK+oToLkjrXiZYZn6VtLmmgIMPYliyDaJm+9DaXYansBL6t7tf5iNy2UQy9NFgEAAQA=";
    private static int checks;

    public static void main(String[] args) throws Exception {
        curve();
        seeds();
        passwordScalar();
        agreement();
        publicKey();
        pairs();
        wrongCode();
        closed();
        strangers();
        System.out.println("AdbPairingTest: " + checks + " checks passed");
    }

    private static void curve() {
        for (Spake2.Point p : new Spake2.Point[] {Spake2.BASE, Spake2.M, Spake2.N}) {
            check(onCurve(p), "a fixed point is not on the curve");
            // M and N are hashes, so they may carry a part of order eight: that is why the password's number is a multiple of eight.
            BigInteger order = p == Spake2.BASE ? Spake2.L : Spake2.L.shiftLeft(3);
            check(same(Spake2.add(Spake2.times(p, order.subtract(BigInteger.ONE)), p), Spake2.times(p, BigInteger.ZERO)), "a fixed point has another order");
        }
        check(!same(Spake2.M, Spake2.N), "M and N are the same");
        Spake2.Point five = Spake2.times(Spake2.BASE, BigInteger.valueOf(5));
        Spake2.Point sum = Spake2.add(Spake2.times(Spake2.BASE, BigInteger.valueOf(2)), Spake2.times(Spake2.BASE, BigInteger.valueOf(3)));
        check(same(five, sum) && onCurve(affine(five)), "2B + 3B is not 5B");
        check(same(Spake2.add(five, Spake2.negate(Spake2.BASE)), Spake2.times(Spake2.BASE, BigInteger.valueOf(4))), "5B - B is not 4B");
        // RFC 8032, 7.1, test 1: the public key of a known secret
        byte[] secret = sha512(Spake2.hex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60"));
        secret[0] &= (byte) 0xf8;
        secret[31] = (byte) (secret[31] & 0x7f | 0x40);
        byte[] big = new byte[32];
        for (int i = 0; i < 32; i++) big[i] = secret[31 - i];
        check(Arrays.equals(Spake2.encode(Spake2.times(Spake2.BASE, new BigInteger(1, big))),
            Spake2.hex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a")), "RFC 8032's public key comes out differently");
    }

    /** BoringSSL's rule: hash the seed until the hash is a point. */
    private static void seeds() {
        check(same(fromSeed("edwards25519 point generation seed (M)"), Spake2.M), "M does not come from its seed");
        check(same(fromSeed("edwards25519 point generation seed (N)"), Spake2.N), "N does not come from its seed");
    }

    private static Spake2.Point fromSeed(String seed) {
        byte[] value = seed.getBytes(StandardCharsets.US_ASCII);
        while (true) {
            value = sha("SHA-256", value);
            Spake2.Point point = Spake2.decode(value);
            if (point != null) return point;
        }
    }

    private static void passwordScalar() {
        for (int i = 0; i < 50; i++) {
            byte[] hash = sha512(new byte[] {(byte) i});
            BigInteger scalar = Spake2.passwordScalar(hash);
            byte[] big = new byte[64];
            for (int k = 0; k < 64; k++) big[k] = hash[63 - k];
            check(scalar.and(BigInteger.valueOf(7)).signum() == 0 && scalar.mod(Spake2.L).equals(new BigInteger(1, big).mod(Spake2.L)),
                "the password's number is not cleared the way BoringSSL does it");
        }
    }

    private static void agreement() throws Exception {
        for (int i = 0; i < 5; i++) {
            byte[] password = ("12345" + i).getBytes(StandardCharsets.US_ASCII);
            Spake2 client = Spake2.client(password), server = Spake2.server(password);
            byte[] one = client.key(server.message()), other = server.key(client.message());
            check(one.length == 64 && Arrays.equals(one, other), "both sides know the code and reach different keys");
        }
        Spake2 client = Spake2.client(new byte[] {1}), server = Spake2.server(new byte[] {2});
        byte[] mine = client.key(server.message());
        check(!Arrays.equals(mine, server.key(client.message())), "different codes reach one key");
        boolean stopped = false;
        try { client.key(server.message()); } catch (IllegalStateException once) { stopped = true; }
        check(stopped, "one exchange could be used twice");
        for (byte[] bad : new byte[][] {new byte[31], notAPoint()}) {
            boolean refused = false;
            try { Spake2.client(new byte[] {1}).key(bad); } catch (GeneralSecurityException no) { refused = true; }
            check(refused, "something that is no point was taken");
        }
    }

    private static byte[] notAPoint() {
        byte[] bytes = new byte[32];
        for (int y = 2; ; y++) {
            bytes[0] = (byte) y;
            if (Spake2.decode(bytes) == null) return bytes;
        }
    }

    private static void publicKey() {
        byte[] theirs = Base64.getDecoder().decode(AOSP_KEY);
        check(theirs.length == 524, "the test vector is not whole");
        byte[] big = new byte[256];
        for (int i = 0; i < 256; i++) big[i] = theirs[8 + 255 - i];
        BigInteger modulus = new BigInteger(1, big);
        check(Arrays.equals(theirs, AdbPairingTalk.keyStruct(modulus, BigInteger.valueOf(65537))), "the key's struct differs from AOSP's");
        check(AdbPairingTalk.publicKey(modulus, BigInteger.valueOf(65537), "Autark").equals(AOSP_KEY + " Autark"), "the key's text is not base64, space, name");
        boolean refused = false;
        try { AdbPairingTalk.keyStruct(modulus.shiftRight(1), BigInteger.valueOf(65537)); } catch (IllegalArgumentException no) { refused = true; }
        check(refused, "a key of another length was taken");
    }

    private static void pairs() throws Exception {
        Phone phone = new Phone("123456");
        check("adb-SERIAL-abc".equals(phone.pair("123456")), "the phone's id did not come back");
        check((AOSP_KEY + " Autark").equals(phone.learned), "the phone did not learn the key");
    }

    private static void wrongCode() throws Exception {
        Phone phone = new Phone("123456");
        check(kind(phone, "123457") == AdbFailure.Kind.WRONG_CODE, "a wrong code is not told as one");
        check(phone.learned == null && phone.refused, "the phone took a key with a wrong code");
        phone = new Phone("123456");
        phone.answersNothing = true;
        check(kind(phone, "123457") == AdbFailure.Kind.WRONG_CODE, "a phone that only closes is not told as a wrong code");
    }

    private static void closed() throws Exception {
        boolean ended = false;
        try {
            AdbPairingTalk.run(new ByteArrayInputStream(new byte[0]), new ByteArrayOutputStream(), "123456", new byte[64], "k Autark");
        } catch (AdbFailure wrong) {
            ended = false;
        } catch (IOException end) {
            ended = true; // AdbPairing words it as PROTOCOL; it says nothing about the code
        }
        check(ended, "a connection closed before the exchange counts as a wrong code");
    }

    private static void strangers() throws Exception {
        for (byte[] bytes : new byte[][] {{2, 0, 0, 0, 0, 1, 0}, {1, 1, 0, 0, 0, 1, 0}, {1, 0, 0, 0, 0, 0}, {1, 0, 0x7f, 0, 0, 0}, {1, 0, -1, -1, -1, -1}}) {
            AdbFailure.Kind kind = null;
            try { AdbPairingTalk.read(new DataInputStream(new ByteArrayInputStream(bytes)), (byte) 0); } catch (AdbFailure no) { kind = no.kind; }
            check(kind == AdbFailure.Kind.PROTOCOL, "a packet of another kind or length was taken: " + Arrays.toString(bytes));
        }
    }

    private static AdbFailure.Kind kind(Phone phone, String code) throws Exception {
        try { phone.pair(code); return null; } catch (AdbFailure failed) { return failed.kind; }
    }

    /** adbd's side: writes its own message first at each step, as pairing_connection.cpp does. */
    private static final class Phone {
        private final String code;
        boolean answersNothing, refused;
        String learned;

        Phone(String code) { this.code = code; }

        String pair(String typed) throws Exception {
            byte[] exported = new byte[64];
            Arrays.fill(exported, (byte) 0x5a);
            PipedInputStream atPhone = new PipedInputStream(32 * 1024), atApp = new PipedInputStream(32 * 1024);
            PipedOutputStream fromApp = new PipedOutputStream(atPhone), fromPhone = new PipedOutputStream(atApp);
            Exception[] trouble = new Exception[1];
            Thread thread = new Thread(() -> {
                try (fromPhone) {
                    ByteArrayOutputStream password = new ByteArrayOutputStream();
                    password.write(code.getBytes(StandardCharsets.US_ASCII));
                    password.write(exported);
                    Spake2 spake = Spake2.server(password.toByteArray());
                    DataInputStream in = new DataInputStream(atPhone);
                    AdbPairingTalk.send(fromPhone, (byte) 0, spake.message());
                    byte[] key = AdbPairingTalk.cipherKey(spake.key(AdbPairingTalk.read(in, (byte) 0)));
                    byte[] sealed = AdbPairingTalk.crypt(Cipher.ENCRYPT_MODE, key, 0, AdbPairingTalk.peerInfo(AdbPairingTalk.DEVICE_GUID, "adb-SERIAL-abc"));
                    check(sealed.length == 8192 + 16, "a peer info has another size than adbd expects");
                    if (!answersNothing) AdbPairingTalk.send(fromPhone, (byte) 1, sealed);
                    byte[] info;
                    try {
                        info = AdbPairingTalk.crypt(Cipher.DECRYPT_MODE, key, 0, AdbPairingTalk.read(in, (byte) 1));
                    } catch (GeneralSecurityException other) {
                        refused = true;
                        return;
                    }
                    check(info[0] == AdbPairingTalk.RSA_PUBLIC_KEY, "the key is not announced as one");
                    learned = AdbPairingTalk.text(info);
                } catch (Exception failed) {
                    trouble[0] = failed;
                }
            });
            thread.start();
            try {
                return AdbPairingTalk.run(atApp, fromApp, typed, exported, AOSP_KEY + " Autark");
            } finally {
                thread.join(10_000);
                if (trouble[0] != null) throw trouble[0];
            }
        }
    }

    private static Spake2.Point affine(Spake2.Point p) { return Spake2.decode(Spake2.encode(p)); }
    private static boolean same(Spake2.Point p, Spake2.Point q) { return Arrays.equals(Spake2.encode(p), Spake2.encode(q)); }

    /** -x² + y² = 1 + d·x²·y², with d worked out here again. */
    private static boolean onCurve(Spake2.Point p) {
        BigInteger d = BigInteger.valueOf(121665).negate().multiply(BigInteger.valueOf(121666).modInverse(Spake2.P));
        BigInteger xx = p.x.multiply(p.x), yy = p.y.multiply(p.y);
        return yy.subtract(xx).subtract(BigInteger.ONE).subtract(d.multiply(xx).multiply(yy)).mod(Spake2.P).signum() == 0;
    }

    private static byte[] sha512(byte[] data) { return sha("SHA-512", data); }
    private static byte[] sha(String name, byte[] data) {
        try { return MessageDigest.getInstance(name).digest(data); } catch (GeneralSecurityException never) { throw new AssertionError(never); }
    }

    private static synchronized void check(boolean right, String wrong) {
        if (!right) throw new AssertionError(wrong);
        checks++;
    }
}
