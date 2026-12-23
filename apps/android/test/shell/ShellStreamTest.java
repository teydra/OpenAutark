package com.teydralab.autark.android.shell;

import java.io.ByteArrayOutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;

/** The numbered calls of one ADB stream over a real socket: order, waiting reads, back-pressure and every way it ends. */
public final class ShellStreamTest {
    private static int checks;
    private static final boolean WINDOWS = System.getProperty("os.name").startsWith("Windows");

    /** What a call was told: its bytes, or ENDED. */
    private static final byte[] ENDED = {};

    private static final class Told implements ShellStream.Answer {
        final CompletableFuture<byte[]> answer = new CompletableFuture<>();
        @Override public void ok(byte[] data) { if (!answer.complete(data)) throw new IllegalStateException("answered twice"); }
        @Override public void ended() { if (!answer.complete(ENDED)) throw new IllegalStateException("answered twice"); }
        byte[] get() throws Exception { return answer.get(5, TimeUnit.SECONDS); }
        String text() throws Exception { return new String(get(), StandardCharsets.UTF_8); }
        boolean waits() throws Exception { try { answer.get(150, TimeUnit.MILLISECONDS); return false; } catch (TimeoutException waiting) { return true; } }
    }

    /** A stream and the helper's end of its socket. */
    private static final class Pair implements AutoCloseable {
        final Socket app, helper;
        final ShellStream stream;
        final AtomicInteger freed = new AtomicInteger();
        Pair() throws Exception {
            try (ServerSocket door = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
                app = new Socket(door.getInetAddress(), door.getLocalPort());
                helper = door.accept();
            }
            // As in the app; on Linux, and so on Android, that wakes a read that already waits, on Windows only closing does.
            stream = new ShellStream(app.getInputStream(), app.getOutputStream(), () -> { app.shutdownInput(); app.shutdownOutput(); if (WINDOWS) app.close(); }, () -> {
                freed.incrementAndGet();
                try { app.close(); } catch (java.io.IOException ignored) { /* gone */ }
            }).start();
        }
        Told read(long seq, long waitMs) { Told told = new Told(); stream.read(seq, waitMs, told); return told; }
        Told write(long seq, String text) { Told told = new Told(); stream.write(seq, text.getBytes(StandardCharsets.UTF_8), told); return told; }
        void says(String text) throws Exception { helper.getOutputStream().write(text.getBytes(StandardCharsets.UTF_8)); }
        void freedOnce(String when) throws Exception {
            for (int i = 0; i < 100 && freed.get() == 0; i++) Thread.sleep(20);
            Thread.sleep(50);
            check(freed.get() == 1, when + ": freed " + freed.get() + " times");
        }
        @Override public void close() throws Exception { stream.close(); helper.close(); }
    }

    public static void main(String[] args) throws Exception {
        writesInOrder();
        readsInOrder();
        helperEnds();
        wrongNumbers();
        slowReader();
        closedFromHere();
        System.out.println("ShellStreamTest: " + checks + " checks passed");
    }

    private static void writesInOrder() throws Exception {
        try (Pair pair = new Pair()) {
            Told second = pair.write(1, "world");
            check(second.waits(), "a write went out before the one in front of it");
            Told first = pair.write(0, "hello ");
            check(first.get() == null && second.get() == null, "a write was not taken");
            byte[] got = new byte[11];
            new java.io.DataInputStream(pair.helper.getInputStream()).readFully(got);
            check("hello world".equals(new String(got, StandardCharsets.UTF_8)), "the helper got " + new String(got, StandardCharsets.UTF_8));
        }
    }

    private static void readsInOrder() throws Exception {
        try (Pair pair = new Pair()) {
            Told late = pair.read(1, 5_000), early = pair.read(0, 5_000);
            check(early.waits() && late.waits(), "a read was answered before anything came");
            pair.says("one");
            check("one".equals(early.text()) && late.waits(), "the first bytes did not go to the lowest read alone");
            pair.says("two");
            check("two".equals(late.text()), "the second bytes got lost");
            byte[] nothing = pair.read(2, 60).get();
            check(nothing != ENDED && nothing.length == 0, "a read without news did not come back empty in its time");
        }
    }

    private static void helperEnds() throws Exception {
        try (Pair pair = new Pair()) {
            pair.says("last");
            pair.helper.shutdownOutput();
            check("last".equals(pair.read(0, 5_000).text()), "the last bytes got lost at the end");
            check(pair.read(1, 5_000).get() == ENDED, "a read after the end was not told so");
            check(pair.write(0, "x").get() == ENDED, "a write after the end was taken");
            pair.freedOnce("after the helper's end");
        }
    }

    private static void wrongNumbers() throws Exception {
        try (Pair pair = new Pair()) {
            Told first = pair.read(0, 5_000), twice = pair.read(0, 5_000);
            check(first.get() == ENDED && twice.get() == ENDED, "a number that came twice did not end the stream");
            pair.freedOnce("after a wrong number");
        }
    }

    /** Nobody reads: the helper has to wait, and nothing is lost once somebody does. */
    private static void slowReader() throws Exception {
        try (Pair pair = new Pair()) {
            byte[] much = new byte[24 * 1024 * 1024];
            for (int i = 0; i < much.length; i++) much[i] = (byte) (i * 31 >> 7);
            Thread helper = new Thread(() -> { try { pair.helper.getOutputStream().write(much); } catch (java.io.IOException gone) { /* the check below says so */ } });
            helper.start();
            helper.join(700);
            check(helper.isAlive(), "24 MB went in with nobody reading");
            ByteArrayOutputStream got = new ByteArrayOutputStream();
            for (long seq = 0; got.size() < much.length; seq++) {
                byte[] data = pair.read(seq, 5_000).get();
                check(data != ENDED && data.length <= ShellStream.MOST, "a read of " + data.length);
                got.write(data, 0, data.length);
            }
            check(Arrays.equals(got.toByteArray(), much), "the bytes came out different");
        }
    }

    private static void closedFromHere() throws Exception {
        try (Pair pair = new Pair()) {
            Told waiting = pair.read(0, 5_000), stuck = pair.write(3, "never");
            pair.stream.close();
            pair.stream.close();
            check(waiting.get() == ENDED && stuck.get() == ENDED, "a call was left without an answer");
            check(pair.helper.getInputStream().read() == -1, "the helper does not see the end");
            pair.freedOnce("closed twice");
        }
    }

    private static void check(boolean ok, String message) {
        checks++;
        if (!ok) throw new AssertionError(message);
    }
}
