package com.teydralab.autark.android.shell;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.IOException;
import java.math.BigInteger;
import java.security.GeneralSecurityException;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.RSAKeyGenParameterSpec;
import java.util.Date;
import javax.security.auth.x500.X500Principal;

/**
 * The key Autark shows adbd. It is made in the phone's keystore and never leaves it: no backup, log or PC can hold it.
 * Owns: making, finding and forgetting it, and what TLS may do with it. Never: the key's bytes – there is no way to read them.
 * TLS pads the signature itself and asks the keystore for the bare RSA step (Conscrypt, CryptoUpcalls). That is why the key allows no
 * digest and no padding; without it the handshake fails.
 * adbd compares only the public key, so the certificate's name and dates mean nothing to it.
 * Android drops a paired key seven days after the pairing (adb_allowed_connection_time). Connecting over TLS does not start the days anew,
 * pairing does (AOSP, AdbDebuggingManager: MSG_WIFI_DEVICE_CONNECTED and onPairingResult).
 */
final class AdbKey {
    private static final String STORE = "AndroidKeyStore";
    private static final String ALIAS = "autark-adb";
    /** What the person reads under Wireless debugging > Paired devices. adb splits at spaces, so it has none. */
    static final String NAME = "Autark";

    final PrivateKey secret;
    final X509Certificate certificate;

    private AdbKey(PrivateKey secret, X509Certificate certificate) { this.secret = secret; this.certificate = certificate; }

    /** The kept key, or a new one when there is none. The first time takes up to a few seconds. */
    static synchronized AdbKey of() throws AdbFailure {
        try {
            KeyStore store = store();
            if (!store.containsAlias(ALIAS)) make();
            PrivateKey secret = (PrivateKey) store.getKey(ALIAS, null);
            X509Certificate certificate = (X509Certificate) store.getCertificate(ALIAS);
            if (secret == null || certificate == null) throw new GeneralSecurityException("the keystore lists the key but does not give it");
            return new AdbKey(secret, certificate);
        } catch (GeneralSecurityException | IOException | RuntimeException failed) { // keystore trouble also comes as ProviderException
            throw new AdbFailure(AdbFailure.Kind.KEY, "the keystore did not give the adb key", failed);
        }
    }

    /** Whether a key is kept. It says nothing about adbd still knowing it; only connecting does. */
    static synchronized boolean kept() {
        try {
            return store().containsAlias(ALIAS);
        } catch (GeneralSecurityException | IOException | RuntimeException failed) {
            return false;
        }
    }

    /** Deletes the key. adbd still lists "Autark" until the person removes it there or Android drops it. */
    static synchronized void forget() throws AdbFailure {
        try {
            store().deleteEntry(ALIAS);
        } catch (GeneralSecurityException | IOException | RuntimeException failed) {
            throw new AdbFailure(AdbFailure.Kind.KEY, "the keystore did not delete the adb key", failed);
        }
    }

    /** The public half in adb's own form, with the name. */
    String publicKey() {
        RSAPublicKey key = (RSAPublicKey) certificate.getPublicKey();
        return AdbPairingTalk.publicKey(key.getModulus(), key.getPublicExponent(), NAME);
    }

    /** What Android calls this key by when it is to forget it: the MD5 of the public half. */
    String fingerprint() throws AdbFailure {
        try {
            byte[] sum = java.security.MessageDigest.getInstance("MD5").digest(java.util.Base64.getDecoder().decode(publicKey().split(" ")[0]));
            StringBuilder said = new StringBuilder();
            for (byte one : sum) said.append(said.length() == 0 ? "" : ":").append(String.format(java.util.Locale.ROOT, "%02X", one));
            return said.toString();
        } catch (GeneralSecurityException none) { throw new AdbFailure(AdbFailure.Kind.KEY, "no MD5 on this phone", none); }
    }

    private static KeyStore store() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        return store;
    }

    private static void make() throws GeneralSecurityException {
        KeyPairGenerator maker = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, STORE);
        maker.initialize(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_DECRYPT)
            .setAlgorithmParameterSpec(new RSAKeyGenParameterSpec(2048, RSAKeyGenParameterSpec.F4))
            .setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256)
            .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1, KeyProperties.SIGNATURE_PADDING_RSA_PSS)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setCertificateSubject(new X500Principal("CN=" + NAME))
            .setCertificateSerialNumber(BigInteger.ONE)
            .setCertificateNotBefore(new Date(0))
            .setCertificateNotAfter(new Date(4102444800000L)) // 2100: a wrong clock must not end the pairing
            .build());
        maker.generateKeyPair();
    }
}
