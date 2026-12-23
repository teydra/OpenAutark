package com.teydralab.autark.android.phonepc;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardOpenOption;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;

/**
 * The key that opens what the runtime on this phone stores encrypted: API keys, sign-ins, the company's private key. It lies closed
 * with this phone's own lock (KeyLock, Android's Keystore) beside the Linux, not in it, and goes to the
 * runtime over its stdin at each start (PcRun). Up to 0.1.8x the runtime kept it as a file among its data; that one is taken over, and
 * the runtime deletes the file itself once it was handed the same key (apps/desktop src/runtime/cli.ts, --key-in).
 * Owns: making, keeping and opening that one key. Never: makes a new one where data written with another is there, or deletes one that
 * does not open – everything stored would be unreadable for good, so that is the person's step (PhonePc.remove); and no log, no
 * message and no file holds it open.
 */
final class KeyBox {
    /** What closes and opens a few bytes with something only this phone has; a test plays it. */
    interface Lock {
        byte[] close(byte[] open) throws GeneralSecurityException, IOException;
        /** Fails when these bytes were closed by a lock that is gone; never makes a new one. */
        byte[] open(byte[] closed) throws GeneralSecurityException, IOException;
        void forget() throws GeneralSecurityException, IOException;
    }

    static final int SIZE = 32;
    /** The runtime's own names for its key and its database (host-node.ts, portability/backup.ts). */
    static final String OLD = "runtime.key", DATABASE = "workforce.db";
    /** Android's Keystore answers now and then with an error that is gone a moment later. */
    private static final int TRIES = 3;
    private static final long REST = 300;

    private final File box, next, data;
    private final Lock lock;

    /** `box`: the file the closed key lies in. `data`: the runtime's data folder as this side sees it. */
    KeyBox(File box, File data, Lock lock) { this.box = box; this.next = new File(box.getPath() + ".new"); this.data = data; this.lock = lock; }

    /** The key as the runtime reads it (base64), made at the first call; null when there is one and this phone cannot read it any more. */
    synchronized String key() throws IOException {
        byte[] key;
        // A power cut can take back the renaming of a key that is in use already: then it still lies beside its place.
        if (!box.isFile() && !new File(data, OLD).isFile() && next.isFile() && opened(Files.readAllBytes(next.toPath())) != null) name();
        if (box.isFile()) key = opened(Files.readAllBytes(box.toPath()));
        else {
            File old = new File(data, OLD);
            if (old.isFile()) key = read(old);
            else if (new File(data, DATABASE).exists()) key = null; // written with a key that is nowhere any more
            else new SecureRandom().nextBytes(key = new byte[SIZE]);
            if (key != null) keep(key);
        }
        return key == null ? null : Base64.getEncoder().encodeToString(key);
    }

    /** After everything it opens is gone. */
    synchronized void forget() throws IOException {
        Files.deleteIfExists(next.toPath());
        Files.deleteIfExists(box.toPath());
        try { lock.forget(); }
        catch (GeneralSecurityException | RuntimeException e) { throw new IOException("the phone's lock was not removed", e); }
    }

    private byte[] opened(byte[] closed) throws IOException {
        for (int left = TRIES; ; left--) {
            try {
                byte[] key = lock.open(closed);
                return key != null && key.length == SIZE ? key : null;
            } catch (GeneralSecurityException | RuntimeException shut) {
                if (left <= 1) return null;
                try { Thread.sleep(REST); } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new IOException("interrupted"); }
            }
        }
    }

    /** Closed, on the disk, and proven to open again before anything is written with it. */
    private void keep(byte[] key) throws IOException {
        File folder = box.getParentFile();
        try {
            if (folder != null && !folder.isDirectory() && !folder.mkdirs() && !folder.isDirectory()) throw new IOException("no folder for the key");
            try (FileOutputStream out = new FileOutputStream(next)) { out.write(lock.close(key)); out.getFD().sync(); }
            if (!Arrays.equals(key, lock.open(Files.readAllBytes(next.toPath())))) throw new IOException("the key did not come back as it was kept");
            name();
        } catch (GeneralSecurityException | RuntimeException e) {
            throw new IOException("this phone's lock did not take the key", e);
        } finally {
            Files.deleteIfExists(next.toPath());
        }
    }

    private void name() throws IOException {
        if (!next.renameTo(box)) throw new IOException("the key was not kept");
        try (FileChannel folder = FileChannel.open(box.getParentFile().toPath(), StandardOpenOption.READ)) { folder.force(true); }
        catch (IOException none) { /* a system that opens no folder (Windows, in the tests): key() finds it either way */ }
    }

    private static byte[] read(File old) throws IOException {
        try {
            byte[] key = Base64.getDecoder().decode(new String(Files.readAllBytes(old.toPath()), StandardCharsets.US_ASCII).trim());
            return key.length == SIZE ? key : null;
        } catch (IllegalArgumentException damaged) { return null; }
    }
}
