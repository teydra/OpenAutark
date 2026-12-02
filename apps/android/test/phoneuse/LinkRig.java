// Owns: the rig of UseLink's host tests (p22): the real UseLink on a host JVM against a loopback stand-in of the PC's /ws
// (the upgrade, the phone's masked frames kept as text, server frames the test sends, a reset or a clean close), a fake clock for
// the watchdog that counts its reads, and the link's own lock (reflection) so a test can hold back the socket's publication.
// The Android classes it touches are the stand-ins in test/standins. Never: the PC's protocol beyond what a test sends, or a phone.
package com.teydralab.autark.android.phoneuse;

import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

final class LinkRig implements AutoCloseable {
    /** The longest a test waits for something that must happen. */
    static final long BOUND_MS = 10_000;
    static final String DEVICE = "phone-under-test";

    /** A fake monotonic clock for the watchdog; counts how often the watchdog read it. */
    static final class FakeClock implements UseLink.Clock {
        private final AtomicLong value = new AtomicLong(5_000_000L);
        final AtomicInteger reads = new AtomicInteger();
        @Override public long now() { reads.incrementAndGet(); return value.get(); }
        long start() { return 5_000_000L; }
        void set(long ms) { value.set(ms); }
    }

    /** One connection the link made to the stand-in PC. */
    static final class Conn {
        final Socket socket;
        final List<String> frames = new CopyOnWriteArrayList<>();
        final CountDownLatch eof = new CountDownLatch(1);
        final String head;
        private final Object news = new Object();
        private final OutputStream out;

        Conn(Socket socket, String head) throws IOException { this.socket = socket; this.head = head; this.out = socket.getOutputStream(); }

        void add(String text) { synchronized (news) { frames.add(text); news.notifyAll(); } }

        /** The first frame the phone sent that holds `needle`, waiting at most `ms`; null when none came. */
        String await(String needle, long ms) throws InterruptedException {
            long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(ms);
            synchronized (news) {
                for (;;) {
                    for (String frame : frames) if (frame.contains(needle)) return frame;
                    long left = TimeUnit.NANOSECONDS.toMillis(end - System.nanoTime());
                    if (left <= 0) return null;
                    news.wait(left);
                }
            }
        }

        boolean has(String needle) { for (String frame : frames) if (frame.contains(needle)) return true; return false; }

        /** The phone ended this connection (its close frame or the socket's end) within `ms`. */
        boolean ended(long ms) throws InterruptedException { return eof.await(ms, TimeUnit.MILLISECONDS); }

        /** A text frame from the PC. */
        void send(String text) throws IOException {
            byte[] payload = text.getBytes(StandardCharsets.UTF_8);
            java.io.ByteArrayOutputStream frame = new java.io.ByteArrayOutputStream();
            frame.write(0x81);
            if (payload.length < 126) frame.write(payload.length);
            else if (payload.length < 65536) { frame.write(126); frame.write(payload.length >> 8); frame.write(payload.length & 0xff); }
            else throw new IOException("a test frame stays small");
            frame.write(payload);
            synchronized (out) { out.write(frame.toByteArray()); out.flush(); }
        }

        /** The PC's close frame, then the socket. */
        void closeClean() throws IOException {
            synchronized (out) { out.write(new byte[] { (byte) 0x88, 0 }); out.flush(); }
            socket.close();
        }

        /** A reset instead of a close: the phone's next write fails and its reader ends on an error. */
        void abort() throws IOException {
            socket.setSoLinger(true, 0);
            socket.close();
        }
    }

    /** The stand-in PC: accepts the phone's /ws connections, in order; the first upgrade can be held back. */
    static final class Pc implements AutoCloseable {
        final ServerSocket server;
        final LinkedBlockingQueue<Conn> accepted = new LinkedBlockingQueue<>();
        /** Opens when the first connection may be answered; open from the start unless `holdFirst`. */
        final CountDownLatch release = new CountDownLatch(1);
        /** The first connection's request was read and waits for `release`. */
        final CountDownLatch requested = new CountDownLatch(1);
        private final boolean holdFirst;
        private final AtomicInteger count = new AtomicInteger();

        Pc(boolean holdFirst) throws IOException {
            this.holdFirst = holdFirst;
            server = new ServerSocket();
            server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0));
            Thread thread = new Thread(this::acceptLoop, "link-rig-accept");
            thread.setDaemon(true);
            thread.start();
        }

        String origin() { return "http://127.0.0.1:" + server.getLocalPort(); }

        Conn next(long ms) throws InterruptedException { return accepted.poll(ms, TimeUnit.MILLISECONDS); }

        private void acceptLoop() {
            while (!server.isClosed()) {
                try {
                    Socket socket = server.accept();
                    boolean first = count.incrementAndGet() == 1;
                    Thread worker = new Thread(() -> serve(socket, first && holdFirst), "link-rig-conn");
                    worker.setDaemon(true);
                    worker.start();
                } catch (IOException error) { return; }
            }
        }

        private void serve(Socket socket, boolean hold) {
            Conn conn = null;
            try {
                java.io.InputStream raw = socket.getInputStream();
                StringBuilder head = new StringBuilder();
                while (!head.toString().endsWith("\r\n\r\n")) {
                    int b = raw.read();
                    if (b < 0) return;
                    head.append((char) b);
                }
                String key = "";
                for (String line : head.toString().split("\r\n")) if (line.toLowerCase(Locale.ROOT).startsWith("sec-websocket-key:")) key = line.substring(18).trim();
                if (hold) { requested.countDown(); if (!release.await(BOUND_MS, TimeUnit.MILLISECONDS)) return; }
                String accept = java.util.Base64.getEncoder().encodeToString(java.security.MessageDigest.getInstance("SHA-1")
                        .digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII)));
                OutputStream out = socket.getOutputStream();
                out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                out.flush();
                conn = new Conn(socket, head.toString());
                accepted.add(conn);
                DataInputStream in = new DataInputStream(raw);
                for (;;) {
                    int first = in.readUnsignedByte();
                    int second = in.readUnsignedByte();
                    int opcode = first & 0x0f;
                    long length = second & 0x7f;
                    if (length == 126) length = in.readUnsignedShort();
                    else if (length == 127) length = in.readLong();
                    byte[] mask = new byte[4];
                    if ((second & 0x80) != 0) in.readFully(mask);
                    byte[] payload = new byte[(int) length];
                    in.readFully(payload);
                    for (int i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
                    if (opcode == 0x8) return;
                    if (opcode == 0x1) conn.add(new String(payload, StandardCharsets.UTF_8));
                }
            } catch (IOException | java.security.NoSuchAlgorithmException | InterruptedException ignored) {
                // the phone ended it, or the test reset it
            } finally {
                if (conn != null) conn.eof.countDown();
                try { socket.close(); } catch (IOException ignored) { /* closing */ }
            }
        }

        @Override public void close() {
            try { server.close(); } catch (IOException ignored) { /* closing */ }
            release.countDown();
        }
    }

    final Pc pc;
    final FakeClock clock = new FakeClock();
    final UseLink link;
    final List<String> heard = new CopyOnWriteArrayList<>();
    final List<Boolean> listenerClosed = new CopyOnWriteArrayList<>();
    private final List<Thread> before = new ArrayList<>();

    LinkRig(boolean holdFirstUpgrade) throws Exception {
        com.teydralab.autark.android.AppNotices.events.clear();
        UseService.links.clear();
        pc = new Pc(holdFirstUpgrade);
        link = new UseLink(new android.content.Context(), pc.origin(), "gate", "token", DEVICE, new byte[32], pcs -> { });
        link.clock = clock;
        link.listen(new UseLink.Events() {
            @Override public void event(String name, java.util.Map<String, Object> data) { heard.add(name + " " + com.teydralab.autark.android.relay.Json.write(data)); }
            @Override public void closed() { listenerClosed.add(Boolean.TRUE); }
        });
        before.addAll(workers());
    }

    /** The link's own lock: while a test holds it the socket cannot be published (nor can a frame be looked at). */
    Object lock() throws Exception {
        java.lang.reflect.Field field = UseLink.class.getDeclaredField("lock");
        field.setAccessible(true);
        return field.get(link);
    }

    /** One watchdog evaluation now: wakes the watch loop and waits until it read the clock again. */
    void tick() throws Exception {
        int reads = clock.reads.get();
        Object lock = lock();
        synchronized (lock) { lock.notifyAll(); }
        long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(BOUND_MS);
        while (clock.reads.get() == reads) {
            if (System.nanoTime() > end) throw new AssertionError("the watchdog did not evaluate");
            Thread.sleep(5);
        }
    }

    /** The watchdog read the clock for the first time (its start), `n` reads in all. */
    void awaitReads(int n) throws Exception {
        long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(BOUND_MS);
        while (clock.reads.get() < n) {
            if (System.nanoTime() > end) throw new AssertionError("the watchdog never started");
            Thread.sleep(5);
        }
    }

    private static List<Thread> workers() {
        List<Thread> found = new ArrayList<>();
        for (Thread thread : Thread.getAllStackTraces().keySet()) if (thread.getName().equals("autark-phone-use") && thread.isAlive()) found.add(thread);
        return found;
    }

    /** The link's worker thread of this rig (it ends when the link is stopped). */
    Thread worker() {
        for (Thread thread : workers()) if (!before.contains(thread)) return thread;
        return null;
    }

    /** One link is up: hello, subscription and attach reached the PC on `conn`. */
    void awaitUp(Conn conn) throws Exception {
        if (conn.await("\"protocol\":1", BOUND_MS) == null) throw new AssertionError("no hello");
        if (conn.await("events.subscribe", BOUND_MS) == null) throw new AssertionError("no subscription");
        if (conn.await("phoneUse.attach", BOUND_MS) == null) throw new AssertionError("no attach");
    }

    @Override public void close() {
        link.stop();
        pc.close();
    }
}
