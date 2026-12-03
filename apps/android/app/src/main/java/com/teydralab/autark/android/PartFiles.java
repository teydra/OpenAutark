// Owns: the cache files of the port's 'download' chunks (download*.part, PhoneDownloads) a process that ended mid-download
// left behind – removed ONCE per process (the first call; MainActivity.onCreate runs again for every re-created activity),
// and never a part a download of this process still writes, however old its last write looks (a download can wait on the
// page for more than an hour). Review of #67, point 7, and Felix' review of 3c20c2d3. Pure Java so a host test runs it.
// Never: touches another file name, or a part registered with begin() and not yet end()ed.
package com.teydralab.autark.android;

import java.io.File;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

final class PartFiles {
    static final long STALE_MS = 60 * 60_000;
    private static final Set<String> ACTIVE = ConcurrentHashMap.newKeySet();
    private static final AtomicBoolean SWEPT = new AtomicBoolean();

    private PartFiles() { }

    /** A download of this process writes `part` from now on: no sweep removes it. */
    static void begin(File part) { if (part != null) ACTIVE.add(part.getAbsolutePath()); }

    /** The download is over (finished, failed or cancelled): `part` is an ordinary file again. */
    static void end(File part) { if (part != null) ACTIVE.remove(part.getAbsolutePath()); }

    /** The first call of this process sweeps `folder`; every later call (a re-created activity) does nothing and returns 0. */
    static int sweepOnce(File folder, long nowMs) {
        return SWEPT.compareAndSet(false, true) ? sweep(folder, nowMs) : 0;
    }

    /** Test only: the process starts again. */
    static void newProcess() {
        SWEPT.set(false);
        ACTIVE.clear();
    }

    /** Deletes the download*.part files in `folder` last written before `nowMs` - STALE_MS that no running download owns; returns how many went. */
    static int sweep(File folder, long nowMs) {
        File[] files = folder == null ? null : folder.listFiles();
        if (files == null) return 0;
        int gone = 0;
        for (File file : files) {
            String name = file.getName();
            if (file.isFile() && name.startsWith("download") && name.endsWith(".part") && file.lastModified() < nowMs - STALE_MS
                    && !ACTIVE.contains(file.getAbsolutePath()) && file.delete()) gone++;
        }
        return gone;
    }
}
