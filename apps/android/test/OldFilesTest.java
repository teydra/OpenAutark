// Owns: OldFiles – what an ended process left goes once it is old; a young file, another name, another folder and everything
// of the running process stay, however old it gets (24.12.2026: a photo waiting in the bubble's draft for more than three
// days went with the next photo). Never: a device test.
package com.teydralab.autark.android;

import java.io.File;
import java.nio.file.Files;

public final class OldFilesTest {
    private static final long HOUR = 3_600_000L, DAY = 24 * HOUR;
    private static int assertions;

    public static void main(String[] args) throws Exception {
        File root = Files.createTempDirectory("old-files").toFile();
        long now = System.currentTimeMillis();
        try {
            flat(new File(root, "bubble"), now);
            deep(new File(root, "shared"), now);
        } finally {
            remove(root);
        }
        System.out.println("OldFilesTest: " + assertions + " assertions passed");
    }

    private static void flat(File folder, long now) throws Exception {
        OldFiles bubble = new OldFiles(3 * DAY, "", 1);
        check(bubble.once(null, now) == 0, "no storage mounted: nothing to do, and the one sweep is not used up");
        File old = touch(folder, "photo-1.jpg", now - 4 * DAY), young = touch(folder, "photo-2.jpg", now - 2 * DAY);
        File below = touch(new File(folder, "kept"), "photo-3.jpg", now - 9 * DAY);
        check(bubble.once(folder, now) == 1 && !old.exists(), "what an ended process left goes once it is older than its time");
        check(young.exists() && below.exists() && folder.isDirectory(), "a younger file, a folder and what lies in it stay");
        File draft = touch(folder, "camera-4.jpg", now - 30 * DAY);
        check(bubble.once(folder, now) == 0 && draft.exists(), "a file of the running process stays, however long it waits in a draft");
        check(new OldFiles(3 * DAY, "", 1).once(new File(folder, "missing"), now) == 0, "no folder yet: nothing to do");
    }

    private static void deep(File base, long now) throws Exception {
        File token = new File(new File(base, "device"), "1");
        File part = touch(token, "part-1.part", now - 25 * HOUR), running = touch(token, "part-2.part", now - HOUR);
        File other = touch(token, "notes.txt", now - 25 * HOUR);
        File deeper = touch(new File(token, "more"), "part-3.part", now - 25 * HOUR);
        check(new OldFiles(DAY, ".part", 3).once(base, now) == 1 && !part.exists(), "a part three folders down goes");
        check(running.exists() && other.exists() && deeper.exists(), "a young part, another name and anything deeper stay");
    }

    private static File touch(File folder, String name, long modified) throws Exception {
        folder.mkdirs();
        File file = new File(folder, name);
        check(file.createNewFile() && file.setLastModified(modified), "file " + name);
        return file;
    }

    private static void remove(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File one : inside) remove(one);
        file.delete();
    }

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }
}
