// Owns: the company's local entrance – a listener on 127.0.0.1:<the company's port> only the app's own WebView passes (its
// first request carries the app's private gate cookie), the page's one origin, a secure context like https. Owner
// 27.11.2026: the interface is answered here from the app's own copy (UiFiles), with no channel. identity-sync P8
// (30.11.2026): nothing else goes through here any more – the page's data travels as frames over its port and the app's
// channel (PageLink), so no request is proxied to a device: an ```app frame the page fetched over the link
// (blocks.sandboxDoc) is kept here for a moment and served at /sandbox/frame/<key> with its sandbox policy – and with
// Connection-Allowlist when that policy leaves it no connection, because WebRTC heeds no policy (reachesNothing); any other
// path is a 404. The port never changes (the page's storage lives on its origin): when it is taken the entrance tries
// BIND_TRIES times and then says so.
// Never: listens beyond loopback, lets another app's connection through, proxies anything, or keeps more than FRAMES frames.
package com.teydralab.autark.android.relay;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

public final class Entrance {
    public static final String GATE_COOKIE = "autark_gate";
    /** Binding the company's port: tries, BIND_PAUSE_MS apart, before the entrance says it is taken. */
    static final int BIND_TRIES = 5;
    private static final long BIND_PAUSE_MS = 100;
    /** ```app frames kept at once (the newest stay). */
    static final int FRAMES = 16;
    private static final String FRAME_PATH = "/sandbox/frame/";

    private final ServerSocket server;
    private final String gate;
    private final UiFiles ui;
    /** The mark of the pairing this entrance is open for; index.html carries it (UiFiles). */
    private final String pairing;
    private final Map<String, String[]> frames = new LinkedHashMap<String, String[]>(FRAMES, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, String[]> eldest) { return size() > FRAMES; }
    };
    private volatile boolean closed;

    /** Listens on 127.0.0.1:`port` (0: any free one, for a test); a port still taken after BIND_TRIES throws. */
    public Entrance(int port, String gate, UiFiles ui) throws IOException { this(port, gate, ui, null); }

    public Entrance(int port, String gate, UiFiles ui, String pairing) throws IOException {
        this.gate = gate;
        this.ui = ui;
        this.pairing = pairing;
        server = bind(port);
        Thread accept = new Thread(this::acceptLoop, "autark-entrance");
        accept.setDaemon(true);
        accept.start();
    }

    private static ServerSocket bind(int port) throws IOException {
        for (int attempt = 1; ; attempt++) {
            ServerSocket socket = new ServerSocket();
            try {
                socket.setReuseAddress(true); // a closed entrance's connections in TIME_WAIT never hold the port
                socket.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), port), 32);
                return socket;
            } catch (IOException taken) {
                socket.close();
                if (attempt >= BIND_TRIES) throw new IOException("Port " + port + " on this phone is taken by another app.", taken);
                try { Thread.sleep(BIND_PAUSE_MS); } catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new IOException("Interrupted.", error); }
            }
        }
    }

    public int port() { return server.getLocalPort(); }

    public String origin() { return originOf(port()); }

    /** The origin of the entrance on `port` (task_7h78g0xj: Forget knows a company's origin while its entrance is closed). */
    public static String originOf(int port) { return "http://127.0.0.1:" + port; }

    public void close() {
        closed = true;
        try { server.close(); } catch (IOException ignored) { /* closing */ }
    }

    /** An ```app frame the page fetched over the link (`key`: letters, digits, '-' and '_'); its address here. */
    public String frame(String key, String html, String policy) {
        if (key == null || !key.matches("[A-Za-z0-9_.-]{1,80}") || html == null || policy == null) return null;
        synchronized (frames) { frames.put(key, new String[] { html, policy }); }
        return FRAME_PATH + key;
    }

    private void acceptLoop() {
        while (!closed) {
            try {
                Socket socket = server.accept();
                Thread worker = new Thread(() -> serve(socket), "autark-entrance-request");
                worker.setDaemon(true);
                worker.start();
            } catch (IOException error) {
                if (closed) return;
            }
        }
    }

    private void serve(Socket socket) {
        try {
            socket.setSoTimeout(15_000);
            InputStream in = socket.getInputStream();
            byte[] head = readHead(in);
            String text = head == null ? null : new String(head, StandardCharsets.ISO_8859_1);
            OutputStream out = socket.getOutputStream();
            if (text == null || !hasGate(text)) { out.write("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII)); return; }
            if (UiFiles.ours(text)) { ui.answer(text, out, pairing); return; } // the app's own interface
            String path = pathOf(text);
            String[] frame = null;
            if (path != null && path.startsWith(FRAME_PATH)) synchronized (frames) { frame = frames.get(path.substring(FRAME_PATH.length())); }
            if (frame != null) { answer(out, "200 OK", "text/html; charset=utf-8", frame[1], frame[0]); return; }
            answer(out, "404 Not Found", "text/plain; charset=utf-8", null, "Not here.");
        } catch (IOException | RuntimeException error) { // a failure on this thread ends this request, never the app
            /* closed below */
        } finally {
            try { socket.close(); } catch (IOException ignored) { /* closing */ }
        }
    }

    private static void answer(OutputStream out, String status, String type, String policy, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        String headers = "HTTP/1.1 " + status + "\r\nContent-Type: " + type + "\r\nContent-Length: " + bytes.length + "\r\nCache-Control: no-store\r\n"
                + (policy != null ? "Content-Security-Policy: " + policy.replaceAll("[\r\n]", " ") + "\r\n" : "")
                + (policy != null && reachesNothing(policy) ? "Connection-Allowlist: (response-origin)\r\n" : "") + "Connection: close\r\n\r\n";
        out.write(headers.getBytes(StandardCharsets.US_ASCII));
        out.write(bytes);
        out.flush();
    }

    /** True when a frame's policy leaves it no connection: its connect-src, else its default-src, is exactly 'none' (the first
     *  of a name counts). A policy does not speak of peer connections (WebRTC); the Connection-Allowlist header closes those
     *  too, from WebView 152 on – an older one ignores it. The PC answers its frames by the same rule. */
    static boolean reachesNothing(String policy) {
        Map<String, String> rules = new HashMap<>();
        for (String rule : policy.split(";")) {
            String[] parts = rule.trim().split("\\s+", 2);
            rules.putIfAbsent(parts[0].toLowerCase(Locale.ROOT), parts.length > 1 ? parts[1].toLowerCase(Locale.ROOT) : "");
        }
        String sources = rules.containsKey("connect-src") ? rules.get("connect-src") : rules.get("default-src");
        return "'none'".equals(sources);
    }

    /** The request's path (no query), or null. */
    static String pathOf(String head) {
        String[] line = head.split("\r\n", 2)[0].split(" ");
        if (line.length != 3) return null;
        String target = line[1];
        int query = target.indexOf('?');
        return query >= 0 ? target.substring(0, query) : target;
    }

    /** True for a WebSocket upgrade (no page asks for one since P8; UiFiles never answers one). */
    static boolean upgrade(String head) {
        for (String line : head.split("\r\n")) {
            int colon = line.indexOf(':');
            if (colon > 0 && line.substring(0, colon).trim().equalsIgnoreCase("upgrade") && line.substring(colon + 1).trim().equalsIgnoreCase("websocket")) return true;
        }
        return false;
    }

    private boolean hasGate(String head) {
        for (String line : head.split("\r\n")) {
            int colon = line.indexOf(':');
            if (colon <= 0 || !line.substring(0, colon).trim().toLowerCase(Locale.ROOT).equals("cookie")) continue;
            for (String part : line.substring(colon + 1).split(";")) {
                String[] pair = part.trim().split("=", 2);
                if (pair.length == 2 && pair[0].equals(GATE_COOKIE) && constantEquals(pair[1], gate)) return true;
            }
        }
        return false;
    }

    private static boolean constantEquals(String a, String b) {
        return java.security.MessageDigest.isEqual(Crypto.sha256(Crypto.utf8(a)), Crypto.sha256(Crypto.utf8(b)));
    }

    /** The first request head (through the empty line), or null when it is not one. */
    private static byte[] readHead(InputStream in) throws IOException {
        ByteArrayOutputStream head = new ByteArrayOutputStream();
        int matched = 0;
        while (matched < 4) {
            int b = in.read();
            if (b < 0 || head.size() > 32 * 1024) return null;
            head.write(b);
            matched = (b == (matched % 2 == 0 ? '\r' : '\n')) ? matched + 1 : (b == '\r' ? 1 : 0);
        }
        return head.toByteArray();
    }
}
