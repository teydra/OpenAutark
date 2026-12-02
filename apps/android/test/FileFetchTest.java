// Owns: FileFetch against a stand-in PC on a real loopback socket, with the clock and the pauses in the test's hand (no
// real waiting): a cut answer goes on with Range from the last byte, a 200 starts over, a 206 for another start drops
// the part and starts over, a wrong hash saves nothing, a
// second start of a running file asks nothing, two minutes without a new byte give up, new bytes reset that clock, and a
// 4xx or a too large file ends at once. Review of #67: a cancelled fetch ends without a word (5), a wait for a free thread
// is no silence (6), old cache files go at a start (7), and a 200 without a length or a 416 "bytes */N" (8).
// Never: a phone, Android's Downloads or a toast (PhoneDownloads).
package com.teydralab.autark.android;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.LinkedBlockingDeque;
import java.util.function.Function;

public final class FileFetchTest {
    private static final long LIMIT = 25L * 1024 * 1024;
    private static final byte[] BODY = bytes(300_000, 7);
    private static int assertions;

    public static void main(String[] args) throws Exception {
        resumesFromTheLastByte();
        startsOverOnAWholeAnswer();
        anotherRangeStartsOver();
        wrongHashSavesNothing();
        aRunningFileIsNotFetchedTwice();
        givesUpAfterTwoQuietMinutes();
        newBytesResetTheClock();
        refusalsEndAtOnce();
        aCancelledFetchEndsWithoutAWord();
        aWaitForAThreadIsNoSilence();
        oldCacheFilesGoAtAStart();
        noLengthAndAnEarlyEndAsksForTheRest();
        aWrongFileWithoutLengthIsDamagedOnceTheLengthIsKnown();
        aRangeNotSatisfiableForTheWholePartIsTheFile();
        System.out.println(assertions + " file fetch assertions passed.");
    }

    private static void aCancelledFetchEndsWithoutAWord() throws Exception {
        try (Run run = new Run(LIMIT)) {
            run.pc.next(head -> whole(BODY, 100_000));
            run.pc.next(head -> whole(BODY, BODY.length)); // the new tap's request
            run.start(BODY);
            check(run.time.next() && run.parts().length == 1, "the first try keeps a part");
            check(run.fetch.cancel(url -> false) == 0, "another origin's cancel leaves it");
            check(run.fetch.cancel(url -> url.getPort() == run.pc.server.getLocalPort()) == 1, "its origin's cancel ends it");
            check(run.start(BODY), "a new tap may fetch the file at once");
            check(!run.start(BODY), "and only once");
            check(run.time.next() && run.got.ends == 0 && run.parts().length == 0, "the old job's step removes its part, no toast");
            check(!run.start(BODY), "the old job's end does not free the new one");
            run.time.drain();
            check(run.got.ends == 1 && Arrays.equals(run.got.bytes, BODY) && run.got.refused == null && !run.got.lost, "the new tap's file, the old fetch said nothing");
            check(run.pc.heads.size() == 2 && !run.pc.heads.get(1).contains("Range:"), "the old part was not resumed");
            check(run.logged("cancelled") && run.parts().length == 0, "logged, nothing left in the cache");
        }
    }

    private static void aWaitForAThreadIsNoSilence() throws Exception {
        try (Run run = new Run(LIMIT)) {
            run.pc.next(head -> whole(BODY, 50_000));
            run.pc.then(head -> status(503));
            run.time.lag = 20_000; // every step starts 20 s late: the pool's four threads hang on other fetches
            run.start(BODY);
            run.time.drain();
            check(run.got.lost && run.pc.heads.size() == 8, "as many tries as without the wait (" + run.pc.heads.size() + ")");
            check(run.time.pauses.equals(Arrays.asList(0L, 1_000L, 2_000L, 5_000L, 15_000L, 30_000L, 30_000L, 30_000L, 7_000L)), "the same pauses: two minutes of the PC's silence (" + run.time.pauses + ")");
        }
    }

    private static void oldCacheFilesGoAtAStart() throws Exception {
        File folder = Files.createTempDirectory("sweep").toFile();
        long now = System.currentTimeMillis();
        File old = touch(folder, "download123.part", now - 2 * 3_600_000L);
        File young = touch(folder, "download456.part", now - 10 * 60_000L);
        File other = touch(folder, "capture-1.jpg.part", now - 2 * 3_600_000L);
        File tmp = touch(folder, "download789.tmp", now - 2 * 3_600_000L);
        try {
            check(FileFetch.sweep(folder, now) == 1 && !old.exists(), "a cache file older than an hour goes");
            check(young.exists() && other.exists() && tmp.exists(), "a younger one (a running fetch) and other files stay");
            check(FileFetch.sweep(new File(folder, "missing"), now) == 0, "no folder, nothing to do");
        } finally {
            for (File file : folder.listFiles()) Files.delete(file.toPath());
            Files.delete(folder.toPath());
        }
    }

    private static void noLengthAndAnEarlyEndAsksForTheRest() throws Exception {
        try (Run run = new Run(LIMIT)) {
            run.pc.next(head -> answer("200 OK", "Content-Type: application/pdf", BODY, 0, 100_000)); // no length, a clean early end
            run.pc.next(head -> rest(BODY, 100_000, BODY.length));
            run.start(BODY);
            run.time.drain();
            check(run.got.refused == null && run.got.ends == 1 && Arrays.equals(run.got.bytes, BODY), "the whole file, not DAMAGED (" + run.got.refused + ")");
            check(run.pc.heads.size() == 2 && run.pc.heads.get(1).contains("Range: bytes=100000-"), "the second request asks for the rest");
        }
    }

    private static void aWrongFileWithoutLengthIsDamagedOnceTheLengthIsKnown() throws Exception {
        byte[] other = bytes(BODY.length, 8);
        try (Run run = new Run(LIMIT)) {
            run.pc.next(head -> answer("200 OK", "Content-Type: application/pdf", other, 0, other.length));
            run.pc.next(head -> unsatisfied(other.length));
            run.start(BODY);
            run.time.drain();
            check(FileFetch.DAMAGED.equals(run.got.refused) && run.got.ends == 1, "refused as damaged (" + run.got.refused + ")");
            check(run.pc.heads.size() == 2 && run.pc.heads.get(1).contains("Range: bytes=" + other.length + "-") && run.parts().length == 0, "after one question for the length, nothing kept");
        }
    }

    private static void aRangeNotSatisfiableForTheWholePartIsTheFile() throws Exception {
        try (Run run = new Run(LIMIT)) {
            run.pc.next(head -> chunkedWithoutEnd(BODY)); // every byte, then the connection breaks before the last chunk
            run.pc.next(head -> unsatisfied(BODY.length));
            run.start(BODY);
            run.time.drain();
            check(run.got.ends == 1 && Arrays.equals(run.got.bytes, BODY) && run.got.refused == null, "a 416 for bytes */N with N bytes here is the file (" + run.got.refused + ")");
            check(run.pc.heads.size() == 2 && run.pc.heads.get(1).contains("Range: bytes=" + BODY.length + "-"), "asked once for the rest");
        }
        try (Run run = new Run(LIMIT)) {
            run.pc.next(head -> chunkedWithoutEnd(BODY));
            run.pc.next(head -> unsatisfied(BODY.length - 1)); // the PC's file is shorter than the part
            run.pc.next(head -> whole(BODY, BODY.length));
            run.start(BODY);
            run.time.drain();
            check(run.got.ends == 1 && Arrays.equals(run.got.bytes, BODY) && run.pc.heads.size() == 3 && !run.pc.heads.get(2).contains("Range:"), "another length starts over");
        }
    }

    private static void resumesFromTheLastByte() throws Exception {
        try (Run run = new Run(LIMIT)) {
            run.pc.next(head -> whole(BODY, 100_000)); // the channel dies after 100 000 bytes
            run.pc.next(head -> rest(BODY, 100_000, BODY.length));
            check(run.start(BODY), "a first start runs");
            check(run.time.next(), "the first try");
            check(run.parts().length == 1 && run.parts()[0].length() == 100_000 && run.got.ends == 0, "the part is kept");
            run.time.drain();
            check(run.got.ends == 1 && Arrays.equals(run.got.bytes, BODY), "the whole file, byte for byte");
            check(run.pc.heads.size() == 2 && !run.pc.heads.get(0).contains("Range:") && run.pc.heads.get(1).contains("\r\nRange: bytes=100000-\r\n"), "the second request asks for the rest");
            check(run.pc.heads.get(0).contains("Cookie: autark_gate=g4te") && run.pc.heads.get(1).contains("Cookie: autark_gate=g4te"), "both with the gate cookie");
            check(run.pc.heads.get(1).contains("Accept-Encoding: identity"), "the stored bytes");
            check(run.time.pauses.equals(Arrays.asList(0L, 1_000L)), "one second later (" + run.time.pauses + ")");
            check(run.logged("interrupted at byte 100000") && run.logged("resuming from byte 100000") && !run.logged("t0k"), "logged, without the token");
            check(run.parts().length == 0 && "application/pdf".equals(run.got.type), "nothing left in the cache, the PC's type");
        }
    }

    private static void startsOverOnAWholeAnswer() throws Exception {
        try (Run run = new Run(LIMIT)) {
            run.pc.next(head -> whole(BODY, 120_000));
            run.pc.next(head -> whole(BODY, BODY.length)); // 200 although a Range was asked
            run.start(BODY);
            run.time.drain();
            check(run.pc.heads.get(1).contains("Range: bytes=120000-"), "asked for the rest");
            check(Arrays.equals(run.got.bytes, BODY), "from the beginning: the right file, not 120 000 bytes too many");
            check(run.logged("200 instead of 206"), "logged");
        }
    }

    private static void anotherRangeStartsOver() throws Exception {
        try (Run run = new Run(LIMIT)) {
            run.pc.next(head -> whole(BODY, 100_000));
            run.pc.next(head -> rest(BODY, 90_000, BODY.length)); // a 206, but from byte 90 000 instead of 100 000
            run.pc.next(head -> whole(BODY, BODY.length));
            run.start(BODY);
            run.time.drain();
            check(run.pc.heads.size() == 3 && run.pc.heads.get(1).contains("Range: bytes=100000-") && !run.pc.heads.get(2).contains("Range:"), "after another range the next request starts at the beginning");
            check(run.got.ends == 1 && Arrays.equals(run.got.bytes, BODY), "the whole file, nothing glued to the wrong place");
            check(run.parts().length == 0, "nothing left in the cache");
        }
    }

    private static void wrongHashSavesNothing() throws Exception {
        byte[] other = bytes(BODY.length, 8);
        try (Run run = new Run(LIMIT)) {
            run.pc.next(head -> whole(BODY, 100_000));
            run.pc.next(head -> rest(other, 100_000, other.length)); // the rest of another file
            run.start(BODY);
            run.time.drain();
            check(run.got.ends == 1 && run.got.bytes == null && FileFetch.DAMAGED.equals(run.got.refused), "refused, nothing handed on");
            check(run.parts().length == 0 && run.pc.heads.size() == 2, "the part is gone, no further try");
            check(run.logged("hash mismatch"), "logged");
            check(run.start(BODY), "a tap may try again");
        }
    }

    private static void aRunningFileIsNotFetchedTwice() throws Exception {
        try (Run run = new Run(LIMIT)) {
            run.pc.next(head -> whole(BODY, BODY.length));
            check(run.start(BODY), "the first tap");
            check(!run.start(BODY), "the second tap while it waits");
            run.time.drain();
            check(run.pc.heads.size() == 1 && run.got.ends == 1, "one request, one end");
            check(!run.start(BODY), "still running until the file is stored");
            run.got.release.run();
            check(run.start(BODY), "then it may be fetched again");
        }
    }

    private static void givesUpAfterTwoQuietMinutes() throws Exception {
        try (Run run = new Run(LIMIT)) {
            run.pc.next(head -> whole(BODY, 50_000));
            run.pc.then(head -> status(503)); // the entrance has no PC any more
            run.start(BODY);
            for (int i = 0; i < 8; i++) check(run.time.next(), "try " + i);
            check(run.got.ends == 0 && run.parts().length == 1 && run.parts()[0].length() == 50_000, "the part waits");
            run.time.drain();
            check(run.got.ends == 1 && run.got.lost && run.got.bytes == null, "lost");
            check(run.time.pauses.equals(Arrays.asList(0L, 1_000L, 2_000L, 5_000L, 15_000L, 30_000L, 30_000L, 30_000L, 7_000L)), "1, 2, 5, 15, 30 s, then 30 s, the last cut to the two minutes (" + run.time.pauses + ")");
            check(run.time.now == FileFetch.GIVE_UP_MS && run.pc.heads.size() == 8, "at two minutes, no try after them");
            check(run.parts().length == 0 && run.logged("gave up at byte 50000"), "the part is gone, logged");
            check(run.start(BODY), "a tap may try again");
        }
        // A PC that starts over every time brings no byte further than before: that is no progress either.
        try (Run run = new Run(LIMIT)) {
            run.pc.then(head -> whole(BODY, 40_000));
            run.start(BODY);
            run.time.drain();
            check(run.got.lost && run.time.now == FileFetch.GIVE_UP_MS, "the same bytes again do not reset the clock");
        }
    }

    private static void newBytesResetTheClock() throws Exception {
        byte[] small = bytes(100, 3);
        try (Run run = new Run(LIMIT)) {
            run.pc.next(head -> whole(small, 10));
            run.pc.then(head -> { int from = from(head); return rest(small, from, Math.min(small.length, from + 10)); });
            run.start(small);
            while (run.time.next()) run.time.now += 100_000; // ten tries, each long after the one before
            check(Arrays.equals(run.got.bytes, small) && !run.got.lost, "arrived after far more than two minutes");
            check(run.time.now > 800_000 && run.time.pauses.stream().skip(1).allMatch(pause -> pause == 1_000L), "every new byte starts the pauses anew (" + run.time.pauses + ")");
        }
    }

    private static void refusalsEndAtOnce() throws Exception {
        try (Run run = new Run(LIMIT)) {
            run.pc.then(head -> status(404));
            run.start(BODY);
            run.time.drain();
            check("The PC answered HTTP 404.".equals(run.got.refused) && run.pc.heads.size() == 1 && run.parts().length == 0, "a 404 ends it");
        }
        try (Run run = new Run(LIMIT)) {
            run.pc.next(head -> "HTTP/1.1 302 Found\r\nLocation: /\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
            run.start(BODY);
            run.time.drain();
            check("The PC answered HTTP 302.".equals(run.got.refused) && run.pc.heads.size() == 1 && run.parts().length == 0, "a redirect is not followed");
        }
        try (Run run = new Run(1_000)) {
            run.pc.then(head -> whole(BODY, BODY.length));
            run.start(BODY);
            run.time.drain();
            check(FileFetch.TOO_LARGE.equals(run.got.refused) && run.pc.heads.size() == 1 && run.parts().length == 0, "too large ends it");
        }
    }

    // ------------------------------------------------------------------ the stand-ins

    /** The clock and the scheduled steps: a step runs when the test says so, the clock then stands at its time. */
    public static final class Time implements FileFetch.Clock, FileFetch.Later {
        public long now;
        /** How much later than its time each step starts (a pool with no free thread). */
        public long lag;
        public final List<Long> pauses = new ArrayList<>();
        private final ArrayDeque<Long> delays = new ArrayDeque<>();
        private final ArrayDeque<Runnable> steps = new ArrayDeque<>();
        @Override public long millis() { return now; }
        @Override public void after(long delayMs, Runnable task) { delays.add(delayMs); steps.add(task); }
        public boolean next() {
            Runnable step = steps.poll();
            if (step == null) return false;
            long delay = delays.remove();
            pauses.add(delay);
            now += delay + lag;
            step.run();
            return true;
        }
        void drain() { for (int i = 0; next(); i++) if (i > 100) throw new AssertionError("a fetch that never ends"); }
    }

    /** How a fetch ended. */
    public static final class Got implements FileFetch.End {
        public int ends;
        public byte[] bytes;
        String type, refused;
        boolean lost;
        Runnable release;
        @Override public void whole(File file, String type, Runnable release) {
            ends++;
            this.type = type;
            this.release = release;
            try { bytes = Files.readAllBytes(file.toPath()); } catch (IOException error) { throw new AssertionError(error); }
            if (!file.delete()) throw new AssertionError("the file stays");
        }
        @Override public void refused(String reason) { ends++; refused = reason; }
        @Override public void lost() { ends++; lost = true; }
    }

    private static final class Run implements AutoCloseable {
        final Pc pc = new Pc();
        final Time time = new Time();
        final Got got = new Got();
        final File folder = Files.createTempDirectory("fetch").toFile();
        final List<String> log = new CopyOnWriteArrayList<>();
        final FileFetch fetch;
        Run(long limit) throws IOException { fetch = new FileFetch(limit, time, time); }
        boolean start(byte[] expected) throws Exception {
            String sha = sha(expected);
            URL url = new URL("http://127.0.0.1:" + pc.server.getLocalPort() + "/files/" + sha + "?token=t0k");
            return fetch.start(url, sha, () -> "autark_gate=g4te", folder, log::add, got);
        }
        File[] parts() { return folder.listFiles(); }
        boolean logged(String text) { return log.stream().anyMatch(line -> line.contains(text)); }
        @Override public void close() throws IOException {
            pc.server.close();
            for (File file : parts()) Files.delete(file.toPath());
            Files.delete(folder.toPath());
        }
    }

    /** Answers each connection with the next scripted bytes (then the standing answer), and closes it. */
    private static final class Pc {
        final ServerSocket server = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
        final List<String> heads = new CopyOnWriteArrayList<>();
        private final LinkedBlockingDeque<Function<String, byte[]>> script = new LinkedBlockingDeque<>();
        private volatile Function<String, byte[]> standing = head -> status(500);

        Pc() throws IOException {
            Thread accept = new Thread(() -> {
                while (!server.isClosed()) {
                    try (Socket socket = server.accept()) {
                        String head = readHead(socket.getInputStream());
                        heads.add(head);
                        Function<String, byte[]> answer = script.poll();
                        socket.getOutputStream().write((answer == null ? standing : answer).apply(head));
                        socket.getOutputStream().flush();
                        socket.shutdownOutput();
                    } catch (IOException closed) { /* the test is over, or the client left */ }
                }
            }, "fetch-test-pc");
            accept.setDaemon(true);
            accept.start();
        }

        void next(Function<String, byte[]> answer) { script.add(answer); }
        void then(Function<String, byte[]> answer) { standing = answer; }
    }

    private static String readHead(InputStream in) throws IOException {
        StringBuilder head = new StringBuilder();
        while (head.indexOf("\r\n\r\n") < 0) {
            int b = in.read();
            if (b < 0) break;
            head.append((char) b);
        }
        return head.toString();
    }

    private static int from(String head) {
        int at = head.indexOf("Range: bytes=") + "Range: bytes=".length();
        return Integer.parseInt(head.substring(at, head.indexOf('-', at)));
    }

    /** A 200 that promises all of `body` and sends its first `sent` bytes. */
    private static byte[] whole(byte[] body, int sent) {
        return answer("200 OK", "Content-Type: application/pdf\r\nContent-Length: " + body.length, body, 0, sent);
    }

    /** A 206 for the bytes from `from` that sends them up to `until`. */
    private static byte[] rest(byte[] body, int from, int until) {
        return answer("206 Partial Content", "Content-Type: application/pdf\r\nContent-Range: bytes " + from + "-" + (body.length - 1) + "/" + body.length + "\r\nContent-Length: " + (body.length - from), body, from, until);
    }

    private static byte[] status(int code) {
        return answer(code + " No", "Content-Length: 0", new byte[0], 0, 0);
    }

    /** A 416 for a Range past the end of a file of `size` bytes. */
    private static byte[] unsatisfied(int size) {
        return answer("416 Range Not Satisfiable", "Content-Range: bytes */" + size + "\r\nContent-Length: 0", new byte[0], 0, 0);
    }

    /** A 200 without a length: all of `body` as one chunk, then the connection closes before the last (empty) chunk. */
    private static byte[] chunkedWithoutEnd(byte[] body) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] head = ("HTTP/1.1 200 OK\r\nContent-Type: application/pdf\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n"
                + Integer.toHexString(body.length) + "\r\n").getBytes(StandardCharsets.US_ASCII);
        out.write(head, 0, head.length);
        out.write(body, 0, body.length);
        out.write('\r');
        out.write('\n');
        return out.toByteArray();
    }

    private static File touch(File folder, String name, long modified) throws IOException {
        File file = new File(folder, name);
        Files.write(file.toPath(), new byte[] { 1 });
        if (!file.setLastModified(modified)) throw new IOException("could not date " + name);
        return file;
    }

    private static byte[] answer(String status, String headers, byte[] body, int from, int until) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] head = ("HTTP/1.1 " + status + "\r\n" + headers + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII);
        out.write(head, 0, head.length);
        out.write(body, from, until - from);
        return out.toByteArray();
    }

    private static byte[] bytes(int length, long seed) {
        byte[] out = new byte[length];
        new Random(seed).nextBytes(out);
        return out;
    }

    public static String sha(byte[] data) throws Exception {
        StringBuilder hex = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(data)) hex.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        return hex.toString();
    }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
