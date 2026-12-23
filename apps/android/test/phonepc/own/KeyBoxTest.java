package com.teydralab.autark.android.phonepc;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.util.Arrays;
import java.util.Base64;

/**
 * The phone PC's key with a played lock: one key for good, an older phone's file taken over and left for the runtime to delete, and
 * never a new key where data written with another one is there. The real lock (KeyLock) needs Android's Keystore. Run by apps/android/test.ps1.
 */
public final class KeyBoxTest {
    private static int checks;

    public static void main(String[] args) throws Exception {
        newKey();
        takenOver();
        unreadable();
        badLock();
        forgotten();
        System.out.println("KeyBoxTest: " + checks + " checks passed");
    }

    private static void newKey() throws Exception {
        Place place = new Place();
        String key = place.box().key();
        check(Base64.getDecoder().decode(key).length == 32, "a new key has 32 bytes");
        check(!key.equals(new Place().box().key()), "another phone gets another key");
        check(place.box().key().equals(key), "the next start gets the same key");
        check(!has(place.box, Base64.getDecoder().decode(key)), "the file does not hold the key open");
        check(place.names().equals("box"), "nothing half written stays: " + place.names());
        check(!new File(place.data, KeyBox.OLD).exists(), "no key file among the runtime's data");
        place.write(KeyBox.DATABASE, "x");
        check(place.box().key().equals(key), "with data there the same key still opens");
    }

    private static void takenOver() throws Exception {
        Place place = new Place();
        byte[] old = new byte[32];
        Arrays.fill(old, (byte) 7);
        String text = Base64.getEncoder().encodeToString(old);
        place.write(KeyBox.OLD, text + "\n");
        place.write(KeyBox.DATABASE, "x");
        check(text.equals(place.box().key()), "an older phone's key is taken over");
        check(new File(place.data, KeyBox.OLD).isFile(), "its file is the runtime's to delete");
        Files.delete(new File(place.data, KeyBox.OLD).toPath());
        check(text.equals(place.box().key()), "and stays the key once the file is gone");

        for (String damaged : new String[] { "", "not base64 !", Base64.getEncoder().encodeToString(new byte[31]) }) {
            Place broken = new Place();
            broken.write(KeyBox.OLD, damaged);
            check(broken.box().key() == null, "a damaged key file is no key");
            check(!broken.box.exists() && new File(broken.data, KeyBox.OLD).isFile(), "and nothing is made or deleted for it");
        }
    }

    private static void unreadable() throws Exception {
        Place lost = new Place();
        lost.write(KeyBox.DATABASE, "x");
        check(lost.box().key() == null, "data without its key: no new one is made");
        check(!lost.box.exists(), "and none is kept");

        Place place = new Place();
        String key = place.box().key();
        byte[] kept = Files.readAllBytes(place.box.toPath());
        place.lock.gone = true;
        check(place.box().key() == null, "a lock that is gone: no key");
        check(Arrays.equals(kept, Files.readAllBytes(place.box.toPath())), "and the closed one stays as it is");
        place.lock.gone = false;
        place.lock.failures = 1;
        check(key.equals(place.box().key()), "one passing error of the lock is not the end of the key");
        Files.write(place.box.toPath(), new byte[0]);
        check(place.box().key() == null && place.box.isFile(), "an empty file is no key and is not replaced");
    }

    private static void badLock() throws Exception {
        Place place = new Place();
        place.lock.lies = true;
        check(fails(place), "a lock that gives other bytes back: not started with that key");
        check(place.names().isEmpty(), "and nothing is kept: " + place.names());
        place.lock.lies = false;
        place.lock.shut = true;
        check(fails(place), "a lock that does not close");
        check(place.names().isEmpty(), "nothing is kept either");
        place.lock.shut = false;
        check(place.box().key() != null, "the next start makes one");
    }

    private static void forgotten() throws Exception {
        Place place = new Place();
        String key = place.box().key();
        place.box().forget();
        check(!place.box.exists() && place.lock.forgotten, "removed with its lock");
        place.lock.gone = false;
        check(!key.equals(place.box().key()), "a new start has a new key");
        place.box().forget();
        place.box().forget(); // twice does no harm: a removal that was interrupted runs again
    }

    private static boolean fails(Place place) {
        try { place.box().key(); return false; } catch (IOException expected) { return true; }
    }

    private static boolean has(File file, byte[] key) throws IOException {
        String all = new String(Files.readAllBytes(file.toPath()), StandardCharsets.ISO_8859_1);
        return all.contains(new String(key, StandardCharsets.ISO_8859_1)) || all.contains(Base64.getEncoder().encodeToString(key));
    }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError(what);
    }

    /** A phone's two folders, and its lock. */
    private static final class Place {
        final File root, data, box;
        final Mirror lock = new Mirror();
        Place() throws IOException {
            root = Files.createTempDirectory("keybox").toFile();
            data = new File(root, "data");
            check(data.mkdir(), "a folder for the test");
            box = new File(root, "key/box");
            for (File file : new File[] { root, data, new File(data, KeyBox.OLD), new File(data, KeyBox.DATABASE), box.getParentFile(), box }) file.deleteOnExit();
        }
        KeyBox box() { return new KeyBox(box, data, lock); }
        void write(String name, String text) throws IOException { Files.write(new File(data, name).toPath(), text.getBytes(StandardCharsets.US_ASCII)); }
        String names() { String[] names = box.getParentFile().list(); return names == null ? "" : String.join(",", names); }
    }

    private static final class Mirror implements KeyBox.Lock {
        boolean gone, lies, shut, forgotten;
        int failures;
        @Override public byte[] close(byte[] open) throws GeneralSecurityException {
            if (shut) throw new GeneralSecurityException("shut");
            return turned(open);
        }
        @Override public byte[] open(byte[] closed) throws GeneralSecurityException {
            if (gone || failures-- > 0) throw new GeneralSecurityException("gone");
            byte[] open = turned(closed);
            if (lies) open[0]++;
            return open;
        }
        @Override public void forget() { forgotten = true; }
        private static byte[] turned(byte[] in) {
            byte[] out = new byte[in.length];
            for (int i = 0; i < in.length; i++) out[i] = (byte) (in[i] ^ 0x5A);
            return out;
        }
    }
}
