// Owns: the phone's encrypted offline copy of recent messages (FCMX0UP4) – one file per company
// in noBackupFilesDir/offline/<company>.bin (allowBackup=false and data_extraction_rules exclude everything; never
// exported), AES-256-GCM with a key per company that never leaves the AndroidKeyStore (alias offline.<company>; deleting
// it leaves the file unreadable), the company bound into the cipher (associated data) and the account checked inside
// (OfflineCopy.owns). The person's switch per company (prefs 'offline', on.<company>, default off): off deletes file and
// key. V4: only on a phone with a screen lock – KeyguardManager.isDeviceSecure() is checked on every write and read, and
// without one every company's copy goes; no biometric prompt; on API 35+ the Keystore additionally enforces an unlocked phone. V6: the highest time seen per
// company (seen.<company>); a clock before it deletes the copy; expired chats are deleted at every start (sweepAll) and
// with every write, and never returned. C: drop on Forget, on 4403 and on a new pairing (MainActivity), dropAll without
// a screen lock. Every call is synchronized and runs off the main thread (NativePort's offline worker).
// Never: holds chat text in memory beyond one call, logs a line's text, or reads another company's file.
package com.teydralab.autark.android;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Log;
import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.Map;
import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class OfflineVault {
    private OfflineVault() {}

    private static final String TAG = "AutarkOffline";
    private static final String STORE = "AndroidKeyStore";
    private static final String ALIAS = "offline.";
    private static final String PREFS = "offline";
    private static final String DIR = "offline";
    private static final byte[] MAGIC = { 'A', 'O', 'V', '1' };
    private static final int TAG_BITS = 128;
    private static final String DROP_ALL = "drop.every-company";


    /** The person's switch for this company (default off). */
    static synchronized boolean on(Context context, String company) {
        return company != null && !prefs(context).getBoolean(DROP_ALL, false) && !resetPending(context, company) && !pending(context, company) && prefs(context).getBoolean("on." + company, false);
    }

    /** Sets the switch; off deletes this company's copy and key at once . */
    static synchronized void set(Context context, String company, boolean on) {
        if (company == null) return;
        if (on && (!resetPending(context, company) || clear(context, company)) && (!pending(context, company) || finishDrop(context, company))) {
            prefs(context).edit().putBoolean("on." + company, true).commit();
        } else if (!on) clear(context, company);
    }

    /** V4: the phone has a screen lock (PIN, pattern, password or biometrics with one). */
    static boolean secure(Context context) {
        KeyguardManager keyguard = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
        return keyguard != null && keyguard.isDeviceSecure();
    }

    /** The page's write (A: the named chats replaced whole, the rest of `keep` kept as it was); nothing without the switch or a screen lock. */
    static synchronized void put(Context context, String company, String account, List<?> chats, List<?> keep) {
        long now = System.currentTimeMillis();
        if (!ready(context, company, now)) return;
        Map<String, Object> stored = read(context, company);
        Map<String, Object> next = OfflineCopy.fresh(OfflineCopy.put(stored, company, account, chats, keep, now), now);
        if (stored != null && !OfflineCopy.owns(stored, company, account) && !drop(context, company)) return; // another account's copy goes first
        write(context, company, next);
    }

    /** The chats that may show now for this company and account (empty when none may); a copy of another account goes. */
    static synchronized List<Map<String, Object>> get(Context context, String company, String account) {
        long now = System.currentTimeMillis();
        if (!ready(context, company, now)) return Collections.emptyList();
        Map<String, Object> stored = read(context, company);
        if (stored == null) return Collections.emptyList();
        if (!OfflineCopy.owns(stored, company, account)) { drop(context, company); return Collections.emptyList(); }
        return OfflineCopy.visible(stored, now);
    }

    /** One chat leaves the copy (deleted or refused on the PC, gone from the list). */
    static synchronized boolean dropChat(Context context, String company, String chatId) {
        long now = System.currentTimeMillis();
        if (!ready(context, company, now)) return drop(context, company);
        Map<String, Object> stored = read(context, company);
        if (stored == null) return drop(context, company);
        if (!beginDrop(context, company)) { finishDrop(context, company); return false; }
        Map<String, Object> next = OfflineCopy.fresh(OfflineCopy.without(stored, chatId), now);
        // AtomicFile.finishWrite() reports some failures only to the log. Read the actual committed version back.
        if (write(context, company, next) && Json.write(next).equals(Json.write(read(context, company)))) return forgetDrop(context, company);
        return finishDrop(context, company); // an old copy may still include the forbidden row
    }

    /** A pairing or account ended; its choice to opt in cannot carry to the next one. */
    static synchronized boolean clear(Context context, String company) {
        if (company == null) return false;
        boolean saved = oweClear(context, company);
        boolean deleted = finishDrop(context, company);
        return saved && deleted && finishReset(context, company);
    }

    /** Called before scheduling the worker; a process death must not lose the native part of Forget. */
    static boolean oweClear(Context context, String company) {
        return prefs(context).edit().putBoolean("reset." + company, true)
                .remove("on." + company).remove("seen." + company).commit();
    }

    private static boolean resetPending(Context context, String company) {
        return prefs(context).getBoolean("reset." + company, false);
    }

    private static boolean finishReset(Context context, String company) {
        if (prefs(context).edit().remove("reset." + company).commit()) return true;
        oweClear(context, company);
        return false;
    }

    /** Journal per company; a crash between file, key, and preference deletion cannot reopen the stale copy. */
    private static boolean pending(Context context, String company) {
        return prefs(context).getBoolean("drop." + company, false);
    }

    private static boolean beginDrop(Context context, String company) {
        return prefs(context).edit().putBoolean("drop." + company, true).commit();
    }

    private static boolean forgetDrop(Context context, String company) {
        if (prefs(context).edit().remove("drop." + company).commit()) return true;
        prefs(context).edit().putBoolean("drop." + company, true).commit();
        return false;
    }

    static synchronized boolean drop(Context context, String company) {
        if (company == null) return false;
        boolean saved = beginDrop(context, company);
        boolean deleted = finishDrop(context, company);
        return saved && deleted;
    }

    private static boolean finishDrop(Context context, String company) {
        File file = file(context, company);
        new AtomicFile(file).delete();
        boolean fileGone = removeFile(file) & removeFile(new File(file.getPath() + ".bak"))
                & removeFile(new File(file.getPath() + ".new"));
        boolean keyGone = false;
        try {
            KeyStore keys = keyStore();
            if (keys.containsAlias(ALIAS + company)) keys.deleteEntry(ALIAS + company);
            keyGone = !keys.containsAlias(ALIAS + company);
        } catch (GeneralSecurityException | IOException error) {
            Log.w(TAG, "the key could not be deleted: " + error.getClass().getSimpleName());
        }
        if (!fileGone || !keyGone) return false;
        return forgetDrop(context, company);
    }

    private static boolean removeFile(File file) {
        try { java.nio.file.Files.deleteIfExists(file.toPath()); return true; }
        catch (IOException | SecurityException error) {
            Log.w(TAG, "an offline copy file could not be deleted", error);
            return false;
        }
    }

    /** Only the device-wide loss of screen lock clears every vault. Forget clears one company through clear(). */
    static synchronized boolean dropAll(Context context) {
        SharedPreferences prefs = prefs(context);
        boolean marked = prefs.edit().putBoolean(DROP_ALL, true).commit();
        File[] files = dir(context).listFiles();
        boolean filesGone = files != null;
        if (files != null) for (File file : files) filesGone &= removeFile(file);
        boolean keysGone = false;
        try {
            KeyStore keys = keyStore();
            for (Enumeration<String> aliases = keys.aliases(); aliases.hasMoreElements(); ) {
                String alias = aliases.nextElement();
                if (alias.startsWith(ALIAS)) keys.deleteEntry(alias);
            }
            keysGone = true;
            for (Enumeration<String> aliases = keys.aliases(); aliases.hasMoreElements(); ) {
                if (aliases.nextElement().startsWith(ALIAS)) keysGone = false;
            }
        } catch (GeneralSecurityException | IOException error) {
            keysGone = false;
            Log.w(TAG, "the keys could not be deleted: " + error.getClass().getSimpleName());
        }
        if (!marked || !filesGone || !keysGone) return false;
        if (prefs.edit().remove(DROP_ALL).commit()) return true;
        prefs.edit().putBoolean(DROP_ALL, true).commit();
        return false;
    }

    /** At every start (MainActivity): without a screen lock all goes; else each company's expired chats leave the phone (V6). */
    static synchronized void sweepAll(Context context) {
        for (String key : prefs(context).getAll().keySet()) {
            if (key.matches("reset[.]c[0-9]{1,6}")) clear(context, key.substring(6));
            else if (key.matches("drop[.]c[0-9]{1,6}")) finishDrop(context, key.substring(5));
        }
        if (!secure(context)) { dropAll(context); return; }
        if (prefs(context).getBoolean(DROP_ALL, false) && !dropAll(context)) return;
        long now = System.currentTimeMillis();
        File[] files = dir(context).listFiles();
        if (files == null) return;
        for (File file : files) {
            String name = file.getName();
            if (!name.endsWith(".bin")) continue;
            String company = name.substring(0, name.length() - 4);
            if (!ready(context, company, now)) continue;
            Map<String, Object> stored = read(context, company);
            if (stored != null) write(context, company, OfflineCopy.fresh(stored, now));
        }
    }

    /** The switch is on, the phone has a screen lock and its clock did not run back (V6); else what is kept goes. */
    private static boolean ready(Context context, String company, long now) {
        if (company == null) return false;
        if (resetPending(context, company) && !clear(context, company)) return false;
        if (pending(context, company) && !finishDrop(context, company)) return false;
        if (!secure(context)) { dropAll(context); return false; }
        if (prefs(context).getBoolean(DROP_ALL, false) && !dropAll(context)) return false;
        if (!on(context, company)) { drop(context, company); return false; }
        SharedPreferences prefs = prefs(context);
        long seen = prefs.getLong("seen." + company, 0);
        if (OfflineCopy.clockBack(now, seen)) { drop(context, company); return false; }
        if (!prefs.edit().putLong("seen." + company, now).commit()) return false;
        KeyguardManager keyguard = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
        if (keyguard == null || keyguard.isDeviceLocked()) return false;
        return true;
    }

    /** The decrypted copy, or null (none, or unreadable – then it goes). */
    private static Map<String, Object> read(Context context, String company) {
        File file = file(context, company);
        if (!file.exists()) return null;
        try {
            byte[] data = new AtomicFile(file).readFully();
            ByteBuffer in = ByteBuffer.wrap(data);
            byte[] magic = new byte[MAGIC.length];
            in.get(magic);
            if (!java.util.Arrays.equals(magic, MAGIC)) throw new GeneralSecurityException("not a copy");
            byte[] iv = new byte[in.get() & 0xff];
            in.get(iv);
            byte[] sealed = new byte[in.remaining()];
            in.get(sealed);
            SecretKey key = key(company, false);
            if (key == null) throw new GeneralSecurityException("no key");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
            cipher.updateAAD(aad(company));
            return Json.object(new String(cipher.doFinal(sealed), StandardCharsets.UTF_8));
        } catch (AEADBadTagException | KeyPermanentlyInvalidatedException broken) {
            drop(context, company); // tampered with, or the key is gone with the screen lock
            return null;
        } catch (GeneralSecurityException | IOException | RuntimeException error) {
            // locked phone or keystore trouble: nothing shows; a file that is no copy goes
            Log.w(TAG, "the copy could not be read: " + error.getClass().getSimpleName());
            if (error instanceof IllegalArgumentException || error instanceof java.nio.BufferUnderflowException || "not a copy".equals(error.getMessage()) || "no key".equals(error.getMessage())) drop(context, company);
            return null;
        }
    }

    private static boolean write(Context context, String company, Map<String, Object> copy) {
        AtomicFile file = new AtomicFile(file(context, company));
        FileOutputStream out = null;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key(company, true));
            cipher.updateAAD(aad(company));
            byte[] sealed = cipher.doFinal(Json.write(copy).getBytes(StandardCharsets.UTF_8));
            byte[] iv = cipher.getIV();
            out = file.startWrite();
            out.write(MAGIC);
            out.write(iv.length);
            out.write(iv);
            out.write(sealed);
            file.finishWrite(out);
            return true;
        } catch (GeneralSecurityException | IOException error) {
            if (out != null) file.failWrite(out); // the last copy stays as it was (a locked phone writes at the next chance)
            Log.w(TAG, "the copy could not be written: " + error.getClass().getSimpleName());
            return false;
        }
    }

    private static SecretKey key(String company, boolean create) throws GeneralSecurityException, IOException {
        KeyStore keys = keyStore();
        Key found = keys.getKey(ALIAS + company, null);
        if (found instanceof SecretKey) return (SecretKey) found;
        if (!create) return null;
        KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(ALIAS + company, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256)
                .setRandomizedEncryptionRequired(true); // V4: no setUserAuthenticationRequired – no biometric prompt
        // Android documented unlock/biometric failures on 12–14; ready() checks the lock status on all versions.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) spec.setUnlockedDeviceRequired(true);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        generator.init(spec.build());
        return generator.generateKey();
    }

    private static KeyStore keyStore() throws GeneralSecurityException, IOException {
        KeyStore keys = KeyStore.getInstance(STORE);
        keys.load(null);
        return keys;
    }

    private static byte[] aad(String company) { return ("autark-offline|" + company).getBytes(StandardCharsets.UTF_8); }

    private static SharedPreferences prefs(Context context) { return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    private static File dir(Context context) {
        File dir = new File(context.getNoBackupFilesDir(), DIR);
        if (!dir.isDirectory() && !dir.mkdirs()) Log.w(TAG, "no folder for the copy");
        return dir;
    }

    /** Company ids are c1, c2, … (Companies); anything else never names a file. */
    private static File file(Context context, String company) {
        if (!company.matches("c[0-9]{1,6}")) throw new IllegalArgumentException("company");
        return new File(dir(context), company + ".bin");
    }
}
