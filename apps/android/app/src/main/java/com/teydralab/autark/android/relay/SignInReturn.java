// Owns: the end of a plan's sign-in in this phone's browser (task 2.1.110, Stanislaus 22.12.2026: "wenn ich im Browser
// bestätige, dass der Token da ist"). The provider sends the browser to localhost:<port> of the device it runs on; the CLI that
// asked waits on the PC. So the phone listens on that port itself (127.0.0.1 and ::1, whichever the browser tries first),
// takes the one answer that carries this sign-in's `state` and hands its query on; the PC gives it to its CLI. The answer is
// worthless without the CLI's own secret, which never leaves the PC.
// Never: listens beyond loopback, takes an answer of another sign-in, or writes the query into a log, a file or its own page.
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
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

public final class SignInReturn {
    /** The longest request head it reads (the PC takes a query of 8 192). */
    private static final int HEAD_MAX = 16 * 1024;
    private static final int SOCKET_MS = 15_000;

    private final List<ServerSocket> servers = new ArrayList<>();
    private final String path, state, back;
    private final Consumer<String> heard;
    private volatile boolean closed;

    /** Listens on loopback `port` (0: any free one, for a test) for `path` with this `state`; `back`: the address of the page's
     *  "Back to Autark" link; `heard` gets the query (without "?") on a thread of this listener, once per request that carries it.
     *  A port another app holds throws. */
    public SignInReturn(int port, String path, String state, String back, Consumer<String> heard) throws IOException {
        if (path == null || !path.startsWith("/") || state == null || state.length() < 16) throw new IOException("Not a sign-in this phone can take back.");
        this.path = path;
        this.state = state;
        this.back = back;
        this.heard = heard;
        ServerSocket first = bind("127.0.0.1", port);
        servers.add(first);
        try { servers.add(bind("::1", first.getLocalPort())); } catch (IOException none) { /* a phone without IPv6 loopback: the browser takes 127.0.0.1 */ }
        for (ServerSocket server : servers) {
            Thread accept = new Thread(() -> acceptLoop(server), "autark-signin");
            accept.setDaemon(true);
            accept.start();
        }
    }

    private static ServerSocket bind(String host, int port) throws IOException {
        ServerSocket socket = new ServerSocket();
        try {
            socket.setReuseAddress(true); // the last sign-in's connections in TIME_WAIT never hold the port
            socket.bind(new InetSocketAddress(InetAddress.getByName(host), port), 16);
            return socket;
        } catch (IOException taken) {
            socket.close();
            throw taken;
        }
    }

    public int port() { return servers.get(0).getLocalPort(); }

    public void close() {
        closed = true;
        for (ServerSocket server : servers) try { server.close(); } catch (IOException ignored) { /* closing */ }
    }

    private void acceptLoop(ServerSocket server) {
        while (!closed) {
            try {
                Socket socket = server.accept();
                Thread worker = new Thread(() -> serve(socket), "autark-signin-request"); // a browser opens connections it never uses
                worker.setDaemon(true);
                worker.start();
            } catch (IOException error) {
                if (closed || server.isClosed()) return;
            }
        }
    }

    private void serve(Socket socket) {
        String query = null;
        try {
            socket.setSoTimeout(SOCKET_MS);
            String target = target(socket.getInputStream());
            query = target == null ? null : queryFor(target, path, state);
            OutputStream out = socket.getOutputStream();
            if (query == null) answer(out, "404 Not Found", "Not here.");
            else answer(out, "200 OK", page(param(query, "error") == null, back));
        } catch (IOException | RuntimeException error) { // a failure on this thread ends this request, never the app
            /* closed below; an answer that was read still counts */
        } finally {
            try { socket.close(); } catch (IOException ignored) { /* closing */ }
        }
        if (query != null && !closed) heard.accept(query);
    }

    /** The query of `target` when it is this sign-in's answer, else null. A provider may append to the state it was given. */
    static String queryFor(String target, String path, String state) {
        int mark = target.indexOf('?');
        if (mark < 0 || !target.substring(0, mark).equals(path)) return null;
        String query = target.substring(mark + 1);
        String given = param(query, "state");
        return given != null && given.startsWith(state) && (param(query, "code") != null || param(query, "error") != null) ? query : null;
    }

    /** One value of a query, percent-decoded, or null when it is missing or empty. */
    static String param(String query, String name) {
        for (String part : query.split("&")) {
            int equals = part.indexOf('=');
            if (equals < 0 || !part.substring(0, equals).equals(name)) continue;
            try {
                String value = java.net.URLDecoder.decode(part.substring(equals + 1), "UTF-8");
                return value.isEmpty() ? null : value;
            } catch (java.io.UnsupportedEncodingException | IllegalArgumentException broken) { return null; }
        }
        return null;
    }

    /** What the browser shows for the moment until Autark is in front again – and the way back where Android keeps it behind. */
    static String page(boolean allowed, String back) {
        String title = allowed ? "Confirmed" : "Not signed in";
        String text = allowed ? "Autark finishes the sign-in." : "The sign-in was not allowed.";
        String link = back == null ? "" : "<a href=\"" + back.replace("&", "&amp;").replace("\"", "&quot;") + "\">Back to Autark</a>";
        return "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>" + title + "</title>"
                + "<style>:root{color-scheme:light dark}body{font:17px/1.5 system-ui,sans-serif;margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;box-sizing:border-box}"
                + "h1{font-size:22px;margin:0 0 4px}p{margin:0 0 24px}a{color:Canvas;background:CanvasText;text-decoration:none;border-radius:12px;padding:12px 20px}</style>"
                + "<h1>" + title + "</h1><p>" + text + "</p>" + link + "</html>";
    }

    private static void answer(OutputStream out, String status, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        out.write(("HTTP/1.1 " + status + "\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: " + bytes.length
                + "\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        out.write(bytes);
        out.flush();
    }

    /** A GET's target once its whole head was read, else null. */
    private static String target(InputStream in) throws IOException {
        ByteArrayOutputStream head = new ByteArrayOutputStream();
        int matched = 0;
        while (matched < 4) {
            int b = in.read();
            if (b < 0 || head.size() >= HEAD_MAX) return null;
            if (head.size() == 0 && b != 'G') return null; // a browser that tries https first hears "no" at once and comes back with http
            head.write(b);
            matched = (b == (matched % 2 == 0 ? '\r' : '\n')) ? matched + 1 : (b == '\r' ? 1 : 0);
        }
        String[] line = new String(head.toByteArray(), StandardCharsets.ISO_8859_1).split("\r\n", 2)[0].split(" ");
        return line.length == 3 && line[0].equals("GET") ? line[1] : null;
    }
}
