// The person's key on the disk (My ID, 24.12.2026): sealed with AES-256-GCM under a key that lives in the Android Keystore, made there
// and never exportable, as phoneuse/KeptLogins does it. Unlike there, opening makes no key in place of one that is missing, and it keeps
// apart that the Keystore has none (Elsewhere: a copied phone) and that it does not answer right now.
// The Keystore key asks for no fingerprint and no open screen: a person's devices talk while the phone lies on the table.
// Owns: that Keystore key, sealing and opening. Never: the file (PersonRecord), a company's key, a word about a failure in a log.
package com.teydralab.autark.android.person;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.nio.ByteBuffer;
import java.security.Key;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

public final class KeystoreSeal implements Seal {
    private static final String STORE = "AndroidKeyStore";
    private final String alias;
    KeystoreSeal(int slot) { alias = "autark-my-id" + (slot == 0 ? "" : "-" + slot); }
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int TAG_BITS = 128;
    private static final int LEAST_IV = 12;

    @Override public String id() { return "android-keystore"; }

    @Override public synchronized byte[] seal(byte[] plain) throws Exception {
        SecretKey key = kept();
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, key == null ? made() : key);
        byte[] iv = cipher.getIV();
        byte[] body = cipher.doFinal(plain);
        return ByteBuffer.allocate(1 + iv.length + body.length).put((byte) iv.length).put(iv).put(body).array();
    }

    @Override public synchronized byte[] open(byte[] sealed) throws Exception {
        int iv = sealed.length > 0 ? sealed[0] : 0;
        if (iv < LEAST_IV || sealed.length <= 1 + iv) throw new IllegalArgumentException("not sealed here");
        SecretKey key = kept();
        if (key == null) throw new Elsewhere();
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, Arrays.copyOfRange(sealed, 1, 1 + iv)));
        return cipher.doFinal(sealed, 1 + iv, sealed.length - 1 - iv);
    }

    /** The Keystore's key; null: it has none. A Keystore that does not answer throws: that is no "none". */
    private SecretKey kept() throws Exception {
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        Key key = store.getKey(alias, null);
        if (key == null && store.containsAlias(alias)) throw new IllegalStateException("the Keystore does not give its key");
        return (SecretKey) key;
    }

    private SecretKey made() throws Exception {
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        generator.init(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return generator.generateKey();
    }
}
