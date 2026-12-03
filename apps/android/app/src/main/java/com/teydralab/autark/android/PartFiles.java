// Owns: the cache files of the port's 'download' chunks (download*.part, PhoneDownloads) a process that ended mid-download
// left behind – each app start removes the ones nobody has written for an hour (review of #67, point 7; the app's own
// fetch that point first meant went with 0.3.28). Pure Java so a host test runs it.
// Never: touches another file name, or a part a running download still writes (that one is younger than STALE_MS).
package com.teydralab.autark.android;

import java.io.File;

final class PartFiles {
    static final long STALE_MS = 60 * 60_000;

    private PartFiles() { }

    /** Deletes the download*.part files in `folder` last written before `nowMs` - STALE_MS; returns how many went. */
    static int sweep(File folder, long nowMs) {
        File[] files = folder == null ? null : folder.listFiles();
        if (files == null) return 0;
        int gone = 0;
        for (File file : files) {
            String name = file.getName();
            if (file.isFile() && name.startsWith("download") && name.endsWith(".part") && file.lastModified() < nowMs - STALE_MS && file.delete()) gone++;
        }
        return gone;
    }
}
