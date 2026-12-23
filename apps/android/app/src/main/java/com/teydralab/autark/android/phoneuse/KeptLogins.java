// Owns: the plan login kept between process starts (Einfach-Runde 29.11.2026; owner: the bubble said "PC not connected"
// although the phone can hear at the person's plan by itself): PlanHearing's login of each PC origin, encrypted with
// AES-256-GCM under a key that lives in the Android Keystore (made there, never exportable), as one file per PC origin in
// the app's no-backup folder – so after Android restarted the app, a dictation is heard at the plan without the PC until
// the token expires. Every failure (no key, a changed key, a damaged file) reads as "none kept": the PC is asked as before.
// Never: writes the login in clear, into a backup or a log, or names the PC origin in a file name (a hash of it).
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.Arrays;
import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class KeptLogins implements PlanHearing.Keep {
    private static final String ALIAS = "autark-plan-login";
    private static final String FOLDER = "plan-login";
    private static final int TAG_BITS = 128;
    private static volatile KeptLogins instance;
    private final File folder;

    private KeptLogins(Context context) { folder = new File(context.getNoBackupFilesDir(), FOLDER); }

    /** The one keep of this app (any thread). */
    static KeptLogins of(Context context) {
        KeptLogins kept = instance;
        if (kept == null) {
            synchronized (KeptLogins.class) {
                if (instance == null) instance = new KeptLogins(context.getApplicationContext());
                kept = instance;
            }
        }
        return kept;
    }

    @Override public synchronized String load(String place) {
        File file = file(place);
        if (file == null || !file.isFile()) return null;
        try {
            byte[] stored = Files.readAllBytes(file.toPath());
            int ivLength = stored.length > 0 ? stored[0] : 0;
            if (ivLength < 12 || stored.length <= 1 + ivLength) return null;
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(TAG_BITS, Arrays.copyOfRange(stored, 1, 1 + ivLength)));
            return new String(cipher.doFinal(stored, 1 + ivLength, stored.length - 1 - ivLength), StandardCharsets.UTF_8);
        } catch (AEADBadTagException damaged) {
            forget(place); // a key that changed or a damaged file never reads again
            return null;
        } catch (GeneralSecurityException | IOException | RuntimeException unreadable) {
            return null; // the Keystore may answer the next time: the login stays
        }
    }

    @Override public synchronized void save(String place, String value) {
        File file = file(place);
        if (file == null || value == null) return;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key());
            byte[] iv = cipher.getIV();
            byte[] body = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            if (!folder.isDirectory() && !folder.mkdirs()) return;
            File next = new File(folder, file.getName() + ".new");
            try (FileOutputStream out = new FileOutputStream(next)) {
                out.write(iv.length);
                out.write(iv);
                out.write(body);
                out.getFD().sync();
            }
            if (!next.renameTo(file)) { //noinspection ResultOfMethodCallIgnored
                next.delete();
            }
        } catch (GeneralSecurityException | IOException | RuntimeException unkept) {
            android.util.Log.w("autark", "plan login not kept: " + unkept.getClass().getName());
        }
    }

    /** The file goes, and one a process that ended mid-save left beside it. */
    @Override public synchronized boolean forget(String place) {
        if (place == null) return true;
        File file = file(place);
        boolean gone = file != null && gone(file) & gone(new File(folder, file.getName() + ".new"));
        if (!gone) android.util.Log.w("autark", "plan login not forgotten");
        return gone;
    }

    private static boolean gone(File file) { return file.delete() || !file.exists(); }

    /** The file of a PC origin: a hash of the origin, so no address stands on disk. */
    private File file(String place) {
        if (place == null) return null;
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(place.getBytes(StandardCharsets.UTF_8));
            StringBuilder name = new StringBuilder();
            for (int i = 0; i < 16; i++) name.append(String.format("%02x", hash[i] & 0xff));
            return new File(folder, name + ".bin");
        } catch (GeneralSecurityException noHash) {
            return null;
        }
    }

    /** The Keystore key, made there once. */
    private static SecretKey key() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        Key existing = store.getKey(ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return generator.generateKey();
    }
}
