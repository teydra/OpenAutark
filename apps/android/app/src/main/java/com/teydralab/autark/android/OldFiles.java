// Owns: what an ended process of the app left in one of its cache folders and nobody uses any more: files older than their
// time go, once per process and before this process puts its own first file there (24.12.2026; until then a capture used
// once stayed for ever). So nothing of the running process goes, however long it waits – a photo in the bubble's draft.
// Never: Android classes, a folder, a file with another ending or below `depth`, or a second sweep.
package com.teydralab.autark.android;

import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.stream.Stream;

public final class OldFiles {
    private final long keepMs;
    private final String ending;
    private final int depth;
    private boolean swept;

    /** Files whose name ends in `ending` ("" for all), at most `depth` levels down (1: only those right in the folder). */
    public OldFiles(long keepMs, String ending, int depth) {
        this.keepMs = keepMs;
        this.ending = ending;
        this.depth = depth;
    }

    /** The one sweep of this process; later calls do nothing, and one that comes while it runs waits for its end. Null
     *  (storage not mounted) does not use it up. How many files went. */
    public synchronized int once(File folder, long now) {
        if (swept || folder == null) return 0;
        swept = true;
        int gone = 0;
        try (Stream<Path> files = Files.walk(folder.toPath(), depth)) {
            for (Path file : files.filter(this::mine).toArray(Path[]::new)) if (old(file, now) && file.toFile().delete()) gone++;
        } catch (IOException | UncheckedIOException none) { /* no such folder yet, or Android just cleared it */ }
        return gone;
    }

    private boolean mine(Path file) { return Files.isRegularFile(file) && file.getFileName().toString().endsWith(ending); }

    private boolean old(Path file, long now) {
        try { return now - Files.getLastModifiedTime(file).toMillis() > keepMs; } catch (IOException gone) { return false; }
    }
}
