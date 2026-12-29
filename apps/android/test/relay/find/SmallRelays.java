// Several public relays inside the test's process (29.12.2026), each as good or as bad as the test wants it: one that refuses, never
// says that a subscription stands, takes no events, goes silent without closing, or loses, doubles and delays what it passes on.
// It counts what it was sent, so a test sees whether the limits of these servers were kept.
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.relay.Crypto;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

final class SmallRelays implements AutoCloseable {
    static final class Relay {
        final String host;
        private final ServerSocket server;
        final List<Line> lines = new CopyOnWriteArrayList<>();
        /** When each event came, in the test's milliseconds. */
        final List<Long> events = new CopyOnWriteArrayList<>();
        volatile boolean refuses, closesSubs, mute, silent, drips;
        /** Why every event is refused, or null. */
        volatile String no;
        volatile double loses, doubles;
        volatile long latest;
        Relay(String host, ServerSocket server) { this.host = host; this.server = server; }

        /** The lines die without a word, as when a phone leaves its Wi-Fi: the old sockets still look open. */
        void silence() { for (Line line : lines) line.dead = true; }
        void cut() { for (Line line : lines) line.shut(); }
        /** Topics asked for now, by line. */
        int asked() { int all = 0; for (Line line : lines) if (!line.dead) all += line.topics.size(); return all; }
    }

    static final class Line {
        final Socket socket;
        volatile Set<String> topics = new HashSet<>();
        volatile boolean dead;
        Line(Socket socket) { this.socket = socket; }

        void send(String text) {
            byte[] data = text.getBytes(StandardCharsets.UTF_8);
            byte[] head = data.length < 126 ? new byte[] {(byte) 0x81, (byte) data.length} : new byte[] {(byte) 0x81, 126, (byte) (data.length >> 8), (byte) data.length};
            frame(Crypto.concat(head, data));
        }

        synchronized void frame(byte[] frame) {
            if (dead) return;
            try {
                OutputStream out = socket.getOutputStream();
                out.write(frame);
                out.flush();
            } catch (IOException gone) { shut(); }
        }

        void shut() { try { socket.close(); } catch (IOException gone) { /* closed is closed */ } }
    }

    final Map<String, Relay> all = new LinkedHashMap<>();
    private final Due.Time time;
    private final Random random = new Random(7);
    private final ScheduledExecutorService later = Executors.newSingleThreadScheduledExecutor(work -> daemon(work, "relay-later"));

    SmallRelays(int count, Due.Time time) throws IOException {
        this.time = time;
        for (int i = 0; i < count; i++) {
            Relay relay = new Relay("relay" + i + ".example", new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")));
            all.put(relay.host, relay);
            daemon(() -> accept(relay), relay.host).start();
        }
    }

    private static Thread daemon(Runnable work, String name) {
        Thread thread = new Thread(work, name);
        thread.setDaemon(true);
        return thread;
    }

    List<String> hosts() { return new ArrayList<>(all.keySet()); }
    String url(String host) { return "ws://127.0.0.1:" + all.get(host).server.getLocalPort(); }
    /** The first `count` relays in the order of who listens at `place`. */
    List<Relay> first(byte[] place, int count) {
        List<Relay> out = new ArrayList<>();
        for (String host : Roots.order(place, hosts()).subList(0, count)) out.add(all.get(host));
        return out;
    }

    private void accept(Relay relay) {
        while (!relay.server.isClosed()) {
            try {
                Socket socket = relay.server.accept();
                if (relay.refuses) { socket.close(); continue; }
                if (relay.drips) { daemon(() -> drip(socket), relay.host + "-drip").start(); continue; }
                daemon(() -> serve(relay, socket), relay.host + "-line").start();
            } catch (IOException closed) { return; }
        }
    }

    /** Answers the upgrade byte by byte and never ends. */
    private static void drip(Socket socket) {
        try { for (;;) { socket.getOutputStream().write('H'); Thread.sleep(50); } } catch (IOException | InterruptedException over) { /* hung up */ }
    }

    private void serve(Relay relay, Socket socket) {
        Line line = new Line(socket);
        try {
            DataInputStream in = new DataInputStream(new java.io.BufferedInputStream(socket.getInputStream()));
            String key = null;
            for (String head = head(in); !head.isEmpty(); head = head(in)) if (head.toLowerCase(java.util.Locale.ROOT).startsWith("sec-websocket-key:")) key = head.substring(18).trim();
            String accept = Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-1").digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII)));
            line.frame(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            relay.lines.add(line);
            while (true) {
                int op = in.readUnsignedByte() & 15, length = in.readUnsignedByte() & 127;
                if (length == 126) length = in.readUnsignedShort();
                else if (length == 127) length = (int) in.readLong();
                byte[] mask = new byte[4], data = new byte[length];
                in.readFully(mask);
                in.readFully(data);
                for (int i = 0; i < length; i++) data[i] ^= mask[i & 3];
                if (line.dead) continue;
                if (op == 8) break;
                if (op == 9) line.frame(new byte[] {(byte) 0x8a, 0});
                if (op == 1) said(relay, line, new String(data, StandardCharsets.UTF_8));
            }
        } catch (Exception over) { /* the line is over */ }
        relay.lines.remove(line);
        line.shut();
    }

    private static String head(DataInputStream in) throws IOException {
        StringBuilder line = new StringBuilder();
        for (int c = in.read(); c != '\n'; c = in.read()) {
            if (c < 0) throw new EOFException();
            if (c != '\r') line.append((char) c);
        }
        return line.toString();
    }

    private void said(Relay relay, Line line, String text) {
        List<Object> said = Strict.list(Strict.read(text));
        if (said.get(0).equals("REQ")) {
            if (relay.closesSubs) { line.send("[\"CLOSED\",\"f\",\"restricted: members only\"]"); return; }
            Set<String> topics = new HashSet<>();
            for (Object filter : said.subList(2, said.size())) for (Object topic : Strict.list(Strict.object(filter).get("#p"))) topics.add((String) topic);
            line.topics = topics;
            if (!relay.mute) line.send("[\"EOSE\",\"f\"]");
        } else if (said.get(0).equals("CLOSE")) line.topics = new HashSet<>();
        else if (said.get(0).equals("EVENT")) {
            Map<String, Object> event = Strict.object(said.get(1));
            relay.events.add(time.elapsed());
            if (relay.no != null) { line.send("[\"OK\",\"" + event.get("id") + "\",false,\"" + relay.no + "\"]"); return; }
            if (!relay.mute) line.send("[\"OK\",\"" + event.get("id") + "\",true,\"\"]");
            pass(relay, event);
        }
    }

    /** Gives an event to who asked for its topic, as this relay does it. */
    void pass(Relay relay, Map<String, Object> event) {
        if (relay.silent) return;
        String topic = (String) Strict.list(Strict.list(event.get("tags")).get(0)).get(1), text = "[\"EVENT\",\"f\"," + Strict.write(event) + "]";
        for (Line line : relay.lines) {
            if (!line.topics.contains(topic)) continue;
            int times;
            long wait;
            synchronized (random) {
                times = random.nextDouble() < relay.loses ? 0 : random.nextDouble() < relay.doubles ? 2 : 1;
                wait = relay.latest == 0 ? 0 : random.nextInt((int) relay.latest);
            }
            for (int i = 0; i < times; i++) {
                if (wait == 0) line.send(text);
                else later.schedule(() -> line.send(text), Math.max(1, time.real(wait * (i + 1))), TimeUnit.MILLISECONDS);
            }
        }
    }

    @Override public void close() throws IOException {
        later.shutdownNow();
        for (Relay relay : all.values()) { relay.server.close(); relay.cut(); }
    }
}
