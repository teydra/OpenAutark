// Owns: fetching one stored file of the PC (/files/<sha256> on the local entrance) into a cache file so that a lost
// connection to the PC does not lose it (owner's UX 1.12.2026, F25 relay-only: an 8 MiB attachment never arrived). A fetch
// that breaks (the entrance closes or answers 5xx) goes on after 1, 2, 5, 15, 30, then every 30 s, keeps what it has and
// asks for the rest with Range: bytes=<n>- (runtime/http/files.ts answers 206); a 200 instead starts over. Every byte
// further than before resets the 2-minute clock; when it runs out nothing is kept. The whole file is handed on only when
// its SHA-256 is the id in its address. The pauses are scheduled, never slept; a step that waited for a free thread past
// its time does not count that wait as silence (review of #67, point 6). A file already running is not fetched twice.
// A 416 "bytes */N" with N bytes here is a finished file; a 200 without a length that ends early is tried again with a
// Range (its hash is wrong while the length is unknown), and is DAMAGED only once the PC named the length (point 8).
// cancel() ends the fetches of an origin the phone left (another company, a Forget) without a word to the person
// (point 5); sweep() removes the cache files an ended process left (point 7).
// Never: uses Android (PhoneDownloads does: toasts, Downloads, the cookie), logs an address (it carries the device
// token), or hands on a part of a file or one with another hash.
package com.teydralab.autark.android;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Predicate;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class FileFetch {
    public interface Clock { long millis(); }
    /** Runs `task` after `delayMs` on a thread that may block on the network. */
    public interface Later { void after(long delayMs, Runnable task); }
    /** How one fetch ends, on a Later thread; exactly one of the three is called. */
    public interface End {
        /** The whole file, its hash checked, and the PC's Content-Type (or null). The caller moves or deletes it, then runs
         *  `release`: until then the same file is not fetched again. */
        void whole(File file, String type, Runnable release);
        /** Nothing to save, and trying again would not help: `reason` is a sentence for the person. */
        void refused(String reason);
        /** No new byte for GIVE_UP_MS: the connection to the PC is lost; the part is gone. */
        void lost();
    }

    static final long GIVE_UP_MS = 120_000;
    static final long[] PAUSES_MS = { 1_000, 2_000, 5_000, 15_000, 30_000 };
    static final String TOO_LARGE = "The file is larger than 25 MB.";
    static final String DAMAGED = "It did not arrive intact. Tap the file to try again.";
    static final String NO_ROOM = "The phone could not store it.";
    private static final int CONNECT_MS = 15_000, READ_MS = 30_000;
    private static final Pattern RANGE = Pattern.compile("bytes (\\d{1,15})-\\d{1,15}/(\\d{1,15})");
    private static final Pattern UNSATISFIED = Pattern.compile("bytes \\*/(\\d{1,15})");
    /** A cache file older than this is no running fetch's (one with no new byte for GIVE_UP_MS ends). */
    static final long STALE_MS = 60 * 60_000;

    private final long limit;
    private final Clock clock;
    private final Later later;
    private final Map<String, Job> running = new HashMap<>();

    public FileFetch(long limit, Clock clock, Later later) {
        this.limit = limit;
        this.clock = clock;
        this.later = later;
    }

    /**
     * Starts fetching `url` (the file with the SHA-256 `sha`) into a cache file in `folder`, with the Cookie header `cookie`
     * gives at each try; `log` hears what happens on the way. False when this file is already being fetched.
     */
    public boolean start(URL url, String sha, Supplier<String> cookie, File folder, Consumer<String> log, End end) {
        Job job = new Job(url, sha, cookie, folder, log, end);
        synchronized (running) { if (running.putIfAbsent(sha, job) != null) return false; }
        job.schedule(0);
        return true;
    }

    /**
     * Ends every fetch whose address `which` accepts (its origin the phone left) and that has not handed its file on: its
     * part goes, no End is called, and a request on its way is cut. Returns how many. Any thread.
     */
    public int cancel(Predicate<URL> which) {
        List<Job> ended = new ArrayList<>();
        synchronized (running) { for (Job job : running.values()) if (which.test(job.url)) ended.add(job); }
        for (Job job : ended) job.cancel();
        return ended.size();
    }

    /** Deletes the cache files (download*.part) in `folder` last written before `nowMs` - STALE_MS: an ended process's. */
    public static int sweep(File folder, long nowMs) {
        File[] parts = folder == null ? null : folder.listFiles((dir, name) -> name.startsWith("download") && name.endsWith(".part"));
        int gone = 0;
        if (parts == null) return 0;
        for (File part : parts) if (part.isFile() && part.lastModified() < nowMs - STALE_MS && part.delete()) gone++;
        return gone;
    }

    private void release(String sha, Job job) {
        synchronized (running) { running.remove(sha, job); }
    }

    /** Ends a fetch for good: trying again would bring the same. */
    private static final class Refused extends IOException {
        private static final long serialVersionUID = 1L;
        Refused(String reason) { super(reason); }
    }

    /** One file on its way; its steps run one after another, each scheduled by the one before. */
    private final class Job {
        private final URL url;
        private final String sha;
        private final Supplier<String> cookie;
        private final File folder;
        private final Consumer<String> log;
        private final End end;
        private File part;
        private String type;
        /** The file's size as the PC said it, -1 while unknown. */
        private long total = -1;
        /** The furthest byte so far: only one past it is new (a start from the beginning brings old ones again). */
        private long furthest;
        /** The clock at the last new byte (or the first try). */
        private long heard;
        /** Interruptions since the last new byte: which pause comes next. */
        private int tries;
        /** The clock when the scheduled step was meant to run: a later start waited for a thread, not for the PC. */
        private long due;
        /** Set by cancel() (any thread): the next look ends the job without a word. */
        private volatile boolean cancelled;
        /** The request on its way, which cancel() cuts. */
        private volatile HttpURLConnection http;

        Job(URL url, String sha, Supplier<String> cookie, File folder, Consumer<String> log, End end) {
            this.url = url;
            this.sha = sha;
            this.cookie = cookie;
            this.folder = folder;
            this.log = log;
            this.end = end;
        }

        void schedule(long delayMs) {
            due = clock.millis() + delayMs;
            later.after(delayMs, this::step);
        }

        void cancel() {
            cancelled = true;
            release(sha, this); // the file may be fetched anew at once; this job's late steps only remove its part
            HttpURLConnection open = http;
            if (open != null) new Thread(open::disconnect, "fetch-cancel").start(); // the caller may be the main thread: no socket work there
        }

        void step() {
            try {
                if (cancelled) { quit(); return; }
                long late = clock.millis() - due;
                if (part == null) {
                    heard = clock.millis();
                    try { part = File.createTempFile("download", ".part", folder); } catch (IOException error) { throw new Refused(NO_ROOM); }
                } else if (late > 0) heard += late; // the wait for a free thread is no silence of the PC
                if (total < 0 || part.length() != total) { // something is still missing
                    if (clock.millis() - heard >= GIVE_UP_MS) { giveUp(); return; }
                    receive();
                    if (total >= 0 && part.length() < total) throw new IOException("the connection closed before the end");
                }
                check();
            } catch (Refused error) {
                if (cancelled) quit(); else refuse(error.getMessage());
            } catch (IOException error) {
                if (cancelled) quit(); else interrupted(error);
            } catch (RuntimeException | Error error) { // an Error too: else the file stays "already saving" until the app ends
                log.accept(name() + " failed: " + error.getClass().getSimpleName());
                if (cancelled) quit(); else refuse("Something went wrong on this phone.");
            }
        }

        /** One request for what is still missing, appended to the part. */
        private void receive() throws IOException {
            long from = part.length();
            HttpURLConnection http = (HttpURLConnection) url.openConnection();
            this.http = http;
            if (cancelled) { http.disconnect(); throw new IOException("cancelled"); } // cancel() ran before it could cut this one
            try {
                // A silent try never runs past the moment this fetch gives up.
                int left = (int) Math.max(1_000, GIVE_UP_MS - (clock.millis() - heard));
                http.setConnectTimeout(Math.min(CONNECT_MS, left));
                http.setReadTimeout(Math.min(READ_MS, left));
                http.setUseCaches(false);
                http.setInstanceFollowRedirects(false); // keep the gate and the request at the local entrance
                http.setRequestProperty("Accept-Encoding", "identity"); // the stored bytes: a Range counts them
                String gate = cookie.get();
                if (gate != null) http.setRequestProperty("Cookie", gate);
                if (from > 0) {
                    http.setRequestProperty("Range", "bytes=" + from + "-");
                    log.accept(name() + " resuming from byte " + from);
                }
                int code = http.getResponseCode();
                if (code == 206 && from > 0) {
                    String header = http.getHeaderField("Content-Range");
                    Matcher range = RANGE.matcher(header == null ? "" : header.trim());
                    if (!range.matches() || Long.parseLong(range.group(1)) != from) {
                        if (!part.delete()) throw new Refused(NO_ROOM); // the next try starts at the beginning
                        throw new IOException("the PC answered another range");
                    }
                    total = Long.parseLong(range.group(2));
                } else if (code == 200) {
                    if (from > 0) log.accept(name() + " answered 200 instead of 206, starting over");
                    from = 0;
                    total = http.getContentLengthLong();
                } else if (code == 416 && from > 0) {
                    String header = http.getHeaderField("Content-Range");
                    Matcher size = UNSATISFIED.matcher(header == null ? "" : header.trim());
                    if (!size.matches()) throw new Refused("The PC answered HTTP 416.");
                    if (Long.parseLong(size.group(1)) == from) { total = from; return; } // nothing was missing: the check decides
                    if (!part.delete()) throw new Refused(NO_ROOM); // the part does not fit the PC's file: the next try starts at the beginning
                    throw new IOException("the PC's file has another length");
                } else if (code >= 500 || code < 0) throw new IOException("the PC answered HTTP " + code); // 503: no PC at the entrance
                else throw new Refused("The PC answered HTTP " + code + ".");
                if (total > limit) throw new Refused(TOO_LARGE);
                type = http.getContentType();
                try (InputStream in = http.getInputStream()) { keep(in, from); }
            } finally {
                this.http = null;
                http.disconnect();
            }
        }

        private void keep(InputStream in, long from) throws IOException {
            try (OutputStream file = open(from > 0)) {
                byte[] buffer = new byte[64 * 1024];
                long at = from;
                for (int read; (read = in.read(buffer)) > 0; ) {
                    if (cancelled) throw new IOException("cancelled");
                    at += read;
                    if (at > limit) throw new Refused(TOO_LARGE);
                    try { file.write(buffer, 0, read); } catch (IOException error) { throw new Refused(NO_ROOM); }
                    if (at > furthest) { furthest = at; heard = clock.millis(); tries = 0; }
                }
            }
        }

        private OutputStream open(boolean append) throws Refused {
            try { return new FileOutputStream(part, append); } catch (IOException error) { throw new Refused(NO_ROOM); }
        }

        private void check() throws IOException {
            MessageDigest digest;
            try { digest = MessageDigest.getInstance("SHA-256"); } catch (NoSuchAlgorithmException error) { throw new IllegalStateException(error); }
            try (InputStream in = new FileInputStream(part)) {
                byte[] buffer = new byte[64 * 1024];
                for (int read; (read = in.read(buffer)) > 0; ) digest.update(buffer, 0, read);
            } catch (IOException error) { throw new Refused(NO_ROOM); }
            StringBuilder hex = new StringBuilder(64);
            for (byte b : digest.digest()) hex.append(String.format(Locale.ROOT, "%02x", b & 0xff));
            if (!hex.toString().equals(sha)) {
                // A 200 without a length that ended early ends cleanly too: the next try asks for the rest, and its answer
                // (206, or 416 bytes */N) names the length; a wrong file is DAMAGED once that length is here.
                if (total < 0) throw new IOException("the PC named no length and the hash does not match yet");
                log.accept(name() + " hash mismatch after " + part.length() + " bytes (got " + hex.substring(0, 8) + "), nothing saved");
                throw new Refused(DAMAGED);
            }
            if (cancelled) { quit(); return; }
            File done = part;
            part = null;
            end.whole(done, type, () -> release(sha, this));
        }

        private void interrupted(IOException why) {
            if (total >= 0 && part.length() == total) { schedule(0); return; } // all here: only the check is left
            long quiet = clock.millis() - heard;
            if (quiet >= GIVE_UP_MS) { giveUp(); return; }
            long pause = Math.min(PAUSES_MS[Math.min(tries, PAUSES_MS.length - 1)], GIVE_UP_MS - quiet);
            tries++;
            log.accept(name() + " interrupted at byte " + part.length() + " (" + say(why) + "), next try in " + pause + " ms");
            schedule(pause);
        }

        private void giveUp() {
            log.accept(name() + " gave up at byte " + part.length() + ": no new byte for " + GIVE_UP_MS / 1000 + " s");
            drop();
            end.lost();
        }

        private void refuse(String reason) {
            log.accept(name() + " not saved: " + reason);
            drop();
            end.refused(reason);
        }

        /** The part goes and the file may be fetched anew. */
        private void drop() {
            if (part != null && !part.delete()) log.accept("cache file left");
            part = null;
            release(sha, this);
        }

        /** Cancelled: the part goes, nobody hears of it (the person left this origin). */
        private void quit() {
            log.accept(name() + " cancelled: the phone left its PC's origin");
            drop();
        }

        /** The file in the log: the start of its hash, never its address. */
        private String name() { return "file " + sha.substring(0, Math.min(8, sha.length())); }
    }

    /** An error in a log line, without any address it might quote. */
    private static String say(IOException error) {
        String message = error.getMessage();
        return error.getClass().getSimpleName() + (message == null ? "" : ": " + message.replaceAll("(?i)(https?://|token=)\\S+", "…"));
    }
}
