// Owns: the way of the website APK's bytes from the release's address into the one open install session, hashed as they
// pass. A connection that breaks is opened again by itself (phoneuse/Again, the caller's pace; every byte that came
// starts the pace over) and goes on behind the last byte with an HTTP Range; now() ends a wait at once, for a person who
// is back in the app, and stop() ends the download. What an earlier run of the app loaded counts too: `from` bytes and
// their digest. A server that ignores the Range sends the known bytes again, and they are skipped.
// Never: begins the session's file anew, tries again what another try cannot change (Refused: a missing or larger file,
// a full phone), or judges the bytes – SelfUpdate compares size and SHA-256 with the release.
package com.teydralab.autark.android;

import com.teydralab.autark.android.phoneuse.Again;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

final class UpdateFetch {
    /** Where the download stands: the bytes that are in the session, and whether it waits for its next try. */
    interface Steps { void at(long read, boolean waiting); }

    /** Another try would end the same way. */
    static final class Refused extends IOException {
        private static final long serialVersionUID = 1L;
        Refused(String message) { super(message); }
    }

    private final String url;
    private final long total;
    private final Again.Pace pace;
    private final Steps steps;
    private final Object wait = new Object();
    private boolean hurry;
    private volatile boolean stopped;
    private volatile HttpURLConnection current;

    UpdateFetch(String url, long total, Again.Pace pace, Steps steps) {
        this.url = url; this.total = total; this.pace = pace; this.steps = steps;
    }

    /** Writes exactly `total` bytes to `out`, however often the connection breaks, and returns their SHA-256 in hex. */
    String into(OutputStream out) throws IOException, NoSuchAlgorithmException { return into(out, 0, MessageDigest.getInstance("SHA-256")); }

    /** The same behind the first `from` bytes, which are in the file already and in `digest`. */
    String into(OutputStream out, long from, MessageDigest digest) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        long read = from;
        int broken = 0;
        while (read < total) {
            long before = read;
            HttpURLConnection connection = null;
            try {
                if (stopped) throw new Refused("the download was stopped");
                current = connection = (HttpURLConnection) new URL(url).openConnection();
                try (InputStream in = open(connection, read)) {
                    while (read < total) {
                        if (stopped) throw new Refused("the download was stopped");
                        int n = in.read(buffer);
                        if (n <= 0) throw new EOFException("the connection ended early");
                        if (read + n > total) throw new Refused("the file is larger than the release says");
                        write(out, buffer, n);
                        digest.update(buffer, 0, n);
                        read += n;
                        steps.at(read, false);
                    }
                }
            } catch (Refused error) {
                throw error;
            } catch (IOException error) {
                if (read >= total) break; // whole already, only the connection's end failed
                broken = read > before ? 1 : broken + 1;
                steps.at(read, true);
                if (pause(Again.againIn(broken, pace))) broken = 0;
            } finally {
                if (connection != null) connection.disconnect();
            }
        }
        return UpdateRelease.hex(digest.digest());
    }

    /** A person looks at the app again: a download that waits tries at once. */
    void now() {
        synchronized (wait) { hurry = true; wait.notifyAll(); }
    }

    /** Ends the download, also one that waits: into() ends with Refused. */
    void stop() {
        stopped = true;
        HttpURLConnection open = current;
        if (open != null) open.disconnect();
        now();
    }

    boolean stopped() { return stopped; }

    /** The answer's bytes from `from` on. */
    private InputStream open(HttpURLConnection connection, long from) throws IOException {
        connection.setConnectTimeout(15_000);
        connection.setReadTimeout(30_000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("Accept-Encoding", "identity"); // a Range counts the file's own bytes
        if (from > 0) connection.setRequestProperty("Range", "bytes=" + from + "-");
        int status = connection.getResponseCode();
        if (status == 408 || status == 429 || status >= 500) throw new IOException("the server answered " + status);
        String range = connection.getHeaderField("Content-Range");
        boolean fits = status == 200 || status == 206 && from > 0 && range != null && range.startsWith("bytes " + from + "-");
        if (!fits) throw new Refused("the server answered " + status);
        long length = connection.getContentLengthLong(); // -1: not told; then the bytes themselves show it
        if (length >= 0 && (status == 200 ? length : from + length) > total) throw new Refused("the file is larger than the release says");
        InputStream in = connection.getInputStream();
        if (status == 200) skip(in, from);
        return in;
    }

    private static void skip(InputStream in, long bytes) throws IOException {
        byte[] known = new byte[64 * 1024];
        for (long left = bytes; left > 0; ) {
            int n = in.read(known, 0, (int) Math.min(known.length, left));
            if (n <= 0) throw new EOFException("the connection ended early");
            left -= n;
        }
    }

    private static void write(OutputStream out, byte[] bytes, int count) throws Refused {
        try { out.write(bytes, 0, count); }
        catch (IOException error) { throw new Refused(error.getMessage() == null ? "Android did not take the file" : error.getMessage()); }
    }

    /** True when now() ended the wait. */
    private boolean pause(long ms) throws InterruptedIOException {
        long end = System.nanoTime() + ms * 1_000_000L;
        synchronized (wait) {
            try {
                for (long left = ms; !hurry && left > 0; left = (end - System.nanoTime()) / 1_000_000L) wait.wait(left);
            } catch (InterruptedException error) { throw new InterruptedIOException("the download was stopped"); }
            boolean asked = hurry;
            hurry = false;
            return asked;
        }
    }
}
