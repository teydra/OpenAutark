// Owns: host checks of the website APK's download against a local server: a broken connection goes on by itself behind the
// last byte, what another try cannot change ends at once, a person back in the app ends the wait, and SelfUpdate is wired
// to it (read from the source). Never: claims Android's install session or a real phone's network.
package com.teydralab.autark.android;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.teydralab.autark.android.phoneuse.Again;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Random;

public final class UpdateFetchTest {
    private interface Answer { void to(HttpExchange exchange, int from) throws IOException; }

    private static final byte[] FILE = new byte[300_000];
    private static int checks;

    public static void main(String[] args) throws Exception {
        new Random(7).nextBytes(FILE);
        goesOnBehindTheLastByte();
        skipsWhatAServerWithoutRangesSendsAgain();
        waitsOutABusyServer();
        endsAtOnceWhereATryChangesNothing();
        aPersonBackInTheAppEndsTheWait();
        stopEndsIt();
        goesOnBehindAnEarlierRun();
        selfUpdateIsWired();
        System.out.println("UpdateFetchTest: " + checks + " checks passed");
    }

    private static void goesOnBehindTheLastByte() throws Exception {
        Run run = new Run(Again.PAGE, cut(206, 100_000), cut(206, 100_000), cut(206, FILE.length));
        check(Arrays.equals(run.bytes(), FILE));
        check(run.sha256.equals(UpdateRelease.hex(MessageDigest.getInstance("SHA-256").digest(FILE))));
        check(run.asked.equals(Arrays.asList("0", "100000", "200000")));
        check(run.waits.equals(Arrays.asList(100_000L, 200_000L)));
    }

    private static void skipsWhatAServerWithoutRangesSendsAgain() throws Exception {
        Run run = new Run(Again.PAGE, cut(200, 100_000), (exchange, from) -> send(exchange, 200, 0, FILE.length));
        check(Arrays.equals(run.bytes(), FILE) && run.asked.size() == 2);
    }

    private static void waitsOutABusyServer() throws Exception {
        Run run = new Run(Again.PAGE, status(503), status(429), cut(206, FILE.length));
        check(Arrays.equals(run.bytes(), FILE) && run.asked.size() == 3 && run.waits.equals(Arrays.asList(0L, 0L)));
    }

    private static void endsAtOnceWhereATryChangesNothing() throws Exception {
        refused("the server answered 404", new Run(Again.SEND, status(404)), 1);
        refused("the server answered 416", new Run(Again.PAGE, cut(206, 100_000), status(416)), 2); // shorter than the release says
        refused("the server answered 206", new Run(Again.PAGE, cut(206, 100_000), (exchange, from) -> send(exchange, 206, 50_000, FILE.length)), 2);
        refused("the file is larger than the release says", new Run(Again.SEND, (exchange, from) -> {
            exchange.sendResponseHeaders(200, FILE.length + 1);
            exchange.getResponseBody().write(FILE); // the byte too many is only announced: what came would pass for the whole file
            exchange.close();
        }), 1);
        OutputStream full = new OutputStream() {
            @Override public void write(int one) throws IOException { throw new IOException("No space left on device"); }
        };
        refused("No space left on device", new Run(Again.SEND, full, cut(206, FILE.length)), 1);
    }

    private static void aPersonBackInTheAppEndsTheWait() throws Exception {
        long started = System.nanoTime();
        Run run = new Run(Again.WORK, cut(206, 100_000), cut(206, FILE.length)) { // a minute, unless someone looks
            @Override void waiting(UpdateFetch fetch) { fetch.now(); }
        };
        check(Arrays.equals(run.bytes(), FILE) && System.nanoTime() - started < 20_000_000_000L);
    }

    private static void stopEndsIt() throws Exception {
        long started = System.nanoTime();
        refused("the download was stopped", new Run(Again.WORK, cut(206, 100_000), cut(206, FILE.length)) { // in the middle of a wait
            @Override void waiting(UpdateFetch fetch) { fetch.stop(); }
        }, 1);
        check(System.nanoTime() - started < 20_000_000_000L);
    }

    /** The app was closed in the middle: the first bytes are in the file and in the digest, and are never asked for again. */
    private static void goesOnBehindAnEarlierRun() throws Exception {
        byte[] whole = FILE.clone();
        for (int from : new int[] { 120_000, FILE.length }) {
            Run run = new Run(Again.PAGE, null, from, cut(206, 100_000), cut(206, FILE.length));
            check(Arrays.equals(run.bytes(), Arrays.copyOfRange(whole, from, whole.length)));
            check(run.sha256.equals(UpdateRelease.hex(MessageDigest.getInstance("SHA-256").digest(whole))));
            check(run.asked.equals(from == FILE.length ? Collections.emptyList() : Arrays.asList("120000", "220000")));
        }
    }

    private static void selfUpdateIsWired() throws IOException {
        String site = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"),
                "app/src/site/java/com/teydralab/autark/android/SelfUpdate.java")), StandardCharsets.UTF_8);
        check(site.contains("new UpdateFetch(") && site.contains("Again.SEND") && !site.contains("openConnection("));
        String attach = site.substring(site.indexOf("static void attach("), site.indexOf("static void start("));
        check(attach.contains(".now()"));
    }

    private static void refused(String message, Run run, int requests) {
        check(run.error instanceof UpdateFetch.Refused && message.equals(run.error.getMessage()));
        check(run.asked.size() == requests);
    }

    /** One download from a server that gives these answers in turn. */
    private static class Run {
        final List<String> asked = Collections.synchronizedList(new ArrayList<>());
        final List<Long> waits = new ArrayList<>();
        private final ByteArrayOutputStream file = new ByteArrayOutputStream();
        private UpdateFetch fetch;
        String sha256;
        Exception error;

        Run(Again.Pace pace, Answer... answers) throws Exception { this(pace, null, answers); }

        Run(Again.Pace pace, OutputStream target, Answer... answers) throws Exception { this(pace, target, 0, answers); }

        Run(Again.Pace pace, OutputStream target, int begun, Answer... answers) throws Exception {
            HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            server.createContext("/", exchange -> {
                String range = exchange.getRequestHeaders().getFirst("Range");
                String from = range == null ? "0" : range.replaceAll("\\D", "");
                asked.add(from);
                answers[Math.min(asked.size(), answers.length) - 1].to(exchange, Integer.parseInt(from));
            });
            server.start();
            try {
                fetch = new UpdateFetch("http://127.0.0.1:" + server.getAddress().getPort() + "/autark.apk", FILE.length, pace, (read, waiting) -> {
                    if (!waiting) return;
                    waits.add(read);
                    waiting(fetch);
                });
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                digest.update(FILE, 0, begun);
                sha256 = begun == 0 ? fetch.into(target == null ? file : target) : fetch.into(file, begun, digest);
            } catch (IOException failure) {
                error = failure;
            } finally {
                server.stop(0);
            }
        }

        void waiting(UpdateFetch running) { /* the pace decides */ }

        byte[] bytes() { if (error != null) throw new AssertionError(error); return file.toByteArray(); }
    }

    /** `count` bytes at most, then the connection is cut; the first answer to a request without a Range is a 200. */
    private static Answer cut(int status, int count) {
        return (exchange, from) -> send(exchange, from == 0 ? 200 : status, from, Math.min(count, FILE.length - from));
    }

    private static Answer status(int code) {
        return (exchange, from) -> { exchange.sendResponseHeaders(code, -1); exchange.close(); };
    }

    private static void send(HttpExchange exchange, int status, int from, int count) throws IOException {
        if (status == 206) exchange.getResponseHeaders().set("Content-Range", "bytes " + from + "-" + (FILE.length - 1) + "/" + FILE.length);
        int sent = Math.min(count, FILE.length - from);
        exchange.sendResponseHeaders(status, FILE.length - from);
        OutputStream body = exchange.getResponseBody();
        body.write(FILE, from, sent);
        body.flush();
        exchange.close();
    }

    private static void check(boolean value) { checks++; if (!value) throw new AssertionError("Unexpected download result at check " + checks); }
}
