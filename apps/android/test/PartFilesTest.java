// Owns: PartFiles.sweep – an hour-old download*.part goes, a younger one (a running download), another name and a missing
// folder stay as they are. Never: a device test.
package com.teydralab.autark.android;

import java.io.File;
import java.nio.file.Files;

public final class PartFilesTest {
    private static int assertions;

    public static void main(String[] args) throws Exception {
        File folder = Files.createTempDirectory("sweep").toFile();
        long now = System.currentTimeMillis();
        File old = touch(folder, "download123.part", now - 2 * 3_600_000L);
        File young = touch(folder, "download456.part", now - 10 * 60_000L);
        File other = touch(folder, "capture-1.jpg.part", now - 2 * 3_600_000L);
        File temp = touch(folder, "download789.tmp", now - 2 * 3_600_000L);
        File dir = new File(folder, "download-dir.part");
        check(dir.mkdir() && dir.setLastModified(now - 2 * 3_600_000L), "a folder with such a name");
        try {
            check(PartFiles.sweep(folder, now) == 1 && !old.exists(), "a cache part older than an hour goes");
            check(young.exists() && other.exists() && temp.exists() && dir.isDirectory(), "a younger one (a running download), other files and folders stay");
            check(PartFiles.sweep(folder, now) == 0, "a second sweep finds nothing");
            check(PartFiles.sweep(new File(folder, "missing"), now) == 0 && PartFiles.sweep(null, now) == 0, "no folder, nothing to do");
        } finally {
            for (File file : folder.listFiles()) Files.delete(file.toPath());
            Files.delete(folder.toPath());
        }
        System.out.println("PartFilesTest: " + assertions + " assertions passed");
    }

    private static File touch(File folder, String name, long modified) throws Exception {
        File file = new File(folder, name);
        check(file.createNewFile() && file.setLastModified(modified), "file " + name);
        return file;
    }

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }
}
