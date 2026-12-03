// Owns: PartFiles – an hour-old download*.part goes, a younger one (a running download), another name and a missing
// folder stay as they are; the sweep runs once per process (a re-created activity does not repeat it) and spares an old
// part a running download of the process owns. Never: a device test.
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

            // Felix' review of 3c20c2d3: MainActivity.onCreate runs again for every re-created activity (rotation, theme, process-kept restart).
            // A download of this process can wait for the page for more than an hour; a later start must not take its part.
            PartFiles.newProcess();
            File leftover = touch(folder, "download-left.part", now - 5 * 3_600_000L);
            check(PartFiles.sweepOnce(folder, now) == 1 && !leftover.exists(), "the process' first start removes what an ended process left");
            File running = touch(folder, "download-running.part", now - 2 * 3_600_000L); // begun, last written over an hour ago
            PartFiles.begin(running);
            File ended = touch(folder, "download-ended.part", now - 2 * 3_600_000L); // nobody owns it any more
            check(PartFiles.sweepOnce(folder, now) == 0 && running.exists() && ended.exists(), "the second onCreate of the process sweeps nothing");
            check(PartFiles.sweep(folder, now) == 1 && running.exists() && !ended.exists(), "even a sweep of its own spares the part a running download owns, and takes the ended one");
            PartFiles.end(running);
            check(PartFiles.sweep(folder, now) == 1 && !running.exists(), "a part whose download ended is an ordinary old part again");
            PartFiles.newProcess();
            File begunLate = touch(folder, "download-late.part", now - 3 * 3_600_000L);
            PartFiles.begin(begunLate);
            check(PartFiles.sweepOnce(folder, now) == 0 && begunLate.exists(), "the first sweep spares a part of a download that began before it ran");
            PartFiles.end(begunLate);
            PartFiles.end(null);
            PartFiles.begin(null);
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
