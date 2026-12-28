package com.teydralab.autark.android.phonepc;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.security.UnrecoverableKeyException;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * KeyBox's lock on a real phone: AES-256-GCM under a key of its own in the Android Keystore, made there and never readable, not even
 * for this app. As phoneuse/KeptLogins closes a plan's sign-in, with one difference: opening never makes a key, because a new one
 * opens nothing.
 * Owns: the Keystore entry of the phone's PC. Never: keeps or logs what it closes.
 */
final class KeyLock implements KeyBox.Lock {
    private static final String STORE = "AndroidKeyStore", CIPHER = "AES/GCM/NoPadding";
    private final String alias;
    KeyLock(int id) { alias = Hosts.alias(id); }
    private static final int TAG_BITS = 128, SHORTEST_IV = 12;

    /** One byte for the length of the IV, the IV, the closed bytes with their tag. */
    @Override public byte[] close(byte[] open) throws GeneralSecurityException, IOException {
        SecretKey key = kept();
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, key != null ? key : made());
        byte[] iv = cipher.getIV(), body = cipher.doFinal(open);
        byte[] out = new byte[1 + iv.length + body.length];
        out[0] = (byte) iv.length;
        System.arraycopy(iv, 0, out, 1, iv.length);
        System.arraycopy(body, 0, out, 1 + iv.length, body.length);
        return out;
    }

    @Override public byte[] open(byte[] closed) throws GeneralSecurityException, IOException {
        int iv = closed.length > 0 ? closed[0] : 0;
        if (iv < SHORTEST_IV || closed.length <= 1 + iv) throw new GeneralSecurityException("not a closed key");
        SecretKey key = kept();
        if (key == null) throw new UnrecoverableKeyException("the Keystore has no key any more");
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, Arrays.copyOfRange(closed, 1, 1 + iv)));
        return cipher.doFinal(closed, 1 + iv, closed.length - 1 - iv);
    }

    @Override public void forget() throws GeneralSecurityException, IOException { store().deleteEntry(alias); }

    private static KeyStore store() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        return store;
    }

    private SecretKey kept() throws GeneralSecurityException, IOException {
        Key key = store().getKey(alias, null);
        return key instanceof SecretKey ? (SecretKey) key : null;
    }

    private SecretKey made() throws GeneralSecurityException {
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        generator.init(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return generator.generateKey();
    }
}
