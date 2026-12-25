// Owns: the app's own interface at its entrance on a host JVM (owner 27.11.2026) – a real Entrance on loopback with a map
// for the APK's assets/ui: the interface's files, a navigation path, HEAD, the old service worker's end (/sw.js) and missing
// or unsafe paths are answered at once; identity-sync P8: nothing is proxied to a device any more – the PC's old data paths,
// sockets and POSTs are a 404, an ```app frame the page handed over is served with its sandbox policy; the gate still
// keeps other apps out; a taken company port is retried briefly and then reported, never swapped; the
// page's policy is the one runtime/http/static.ts sends while that file is there.
// 24.12.2026: index.html carries the mark of the pairing the entrance is open for, another pairing another one, nothing else does.
// Never: a WebView or a PC (a phone does that).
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
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class OwnUiTest {
    private static int assertions;

    public static void main(String[] args) throws Exception {
        Map<String, byte[]> assets = new HashMap<>();
        assets.put("index.html", bytes("<!doctype html><title>Autark</title>"));
        assets.put("main.js", bytes("console.log('main')"));
        assets.put("chunks/chat-ABCD1234.js", bytes("export {}"));
        assets.put("icons/icon-192.png", new byte[] { (byte) 0x89, 'P', 'N', 'G' });
        Entrance entrance = new Entrance(0, "g4te", new UiFiles(assets::get));
        try {
            interfaceFiles(entrance.port());
            dataPaths(entrance);
            frameNetwork(entrance);
        } finally {
            entrance.close();
        }
        pairingMark();
        rules();
        takenPort();
        sameCsp();
        System.out.println(assertions + " own interface assertions passed.");
    }

    private static void interfaceFiles(int port) throws Exception {
        Reply index = get(port, "GET / HTTP/1.1", true);
        check(index.status == 200 && index.body.equals("<!doctype html><title>Autark</title>"), "/ is the app's index.html: " + index.status);
        check(UiFiles.APP_CSP.equals(index.headers.get("content-security-policy")) && "text/html; charset=utf-8".equals(index.headers.get("content-type")), "index.html carries the page's policy and type");
        check("no-cache".equals(index.headers.get("cache-control")) && "close".equals(index.headers.get("connection")) && "nosniff".equals(index.headers.get("x-content-type-options")), "the shell revalidates, one request per connection");
        Reply route = get(port, "GET /chats/ch_1?from=notice HTTP/1.1", true);
        check(route.status == 200 && route.body.startsWith("<!doctype html>"), "a navigation path without an extension is index.html");
        Reply main = get(port, "GET /main.js HTTP/1.1", true);
        check(main.status == 200 && "text/javascript; charset=utf-8".equals(main.headers.get("content-type")) && "no-cache".equals(main.headers.get("cache-control")) && !main.headers.containsKey("content-security-policy"), "main.js: its type, revalidated, no policy");
        Reply chunk = get(port, "GET /chunks/chat-ABCD1234.js HTTP/1.1", true);
        check(chunk.status == 200 && "public, max-age=31536000, immutable".equals(chunk.headers.get("cache-control")), "a content-hashed chunk never changes");
        Reply icon = get(port, "GET /icons/icon-192.png HTTP/1.1", true);
        check(icon.status == 200 && "image/png".equals(icon.headers.get("content-type")) && "4".equals(icon.headers.get("content-length")), "an icon with its type and length");
        Reply head = get(port, "HEAD / HTTP/1.1", true);
        check(head.status == 200 && head.body.isEmpty() && "36".equals(head.headers.get("content-length")), "HEAD: the headers only");
        Reply worker = get(port, "GET /sw.js HTTP/1.1", true);
        check(worker.status == 200 && worker.body.contains("caches.delete(name)") && worker.body.contains("self.registration.unregister()")
                && worker.body.contains("if (names.length)") && "text/javascript; charset=utf-8".equals(worker.headers.get("content-type")) && "no-cache".equals(worker.headers.get("cache-control")),
                "/sw.js ends the old worker: caches gone, unregistered, a reload only where it found a cache");
        check(get(port, "GET /missing.js HTTP/1.1", true).status == 404, "a missing file is 404, not the shell");
        check(get(port, "GET /../secret HTTP/1.1", true).status == 404 && get(port, "GET /%2e%2e/secret HTTP/1.1", true).status == 404 && get(port, "GET /.env HTTP/1.1", true).status == 404, "no '..' and no dotfile, encoded or not");
        check(get(port, "GET / HTTP/1.1", false).status == 403, "without the gate cookie: 403, as before");
    }

    private static void dataPaths(Entrance entrance) throws Exception {
        int port = entrance.port();
        for (String line : new String[] { "GET /events HTTP/1.1", "GET /files/" + "ab".repeat(32) + " HTTP/1.1", "GET /sandbox/app?m=1 HTTP/1.1", "GET /turn/silero.onnx HTTP/1.1", "POST /rpc HTTP/1.1" }) {
            check(get(port, line, true).status == 404, line + ": nothing is proxied to a device (P8: the page's data goes over its link)");
        }
        check(get(port, "GET /ws HTTP/1.1\r\nConnection: Upgrade\r\nUpgrade: websocket", true).status == 404, "no socket through the entrance");
        String path = entrance.frame("msg_1-0", "<html>app</html>", "default-src 'none'; script-src 'unsafe-inline'");
        check("/sandbox/frame/msg_1-0".equals(path), "an app frame the page handed over: " + path);
        Reply frame = get(port, "GET /sandbox/frame/msg_1-0 HTTP/1.1", true);
        check(frame.status == 200 && frame.body.equals("<html>app</html>") && "default-src 'none'; script-src 'unsafe-inline'".equals(frame.headers.get("content-security-policy")) && "no-store".equals(frame.headers.get("cache-control")), "served with its sandbox policy, never kept by the WebView");
        check(get(port, "GET /sandbox/frame/msg_1-0 HTTP/1.1", false).status == 403, "the gate keeps other apps out of frames too");
        check(entrance.frame("../x", "a", "b") == null && get(port, "GET /sandbox/frame/other HTTP/1.1", true).status == 404, "a bad key is refused, an unknown frame is a 404");
    }

    /** The page learns from its own document under which pairing it runs (ui/pwa/pairing.ts reads the same name and form). */
    private static void pairingMark() throws Exception {
        byte[] one = new byte[32], other = new byte[32];
        java.util.Arrays.fill(one, (byte) 7);
        java.util.Arrays.fill(other, (byte) 8);
        String mark = PhoneConnection.mark(one);
        check("e0d27de6b5f8d4612ded3237985e9999".equals(mark), "the same key gives the mark the iPhone app gives (CoreTests/UiTests.swift): " + mark);
        check(!mark.equals(PhoneConnection.mark(other)) && !Crypto.fingerprint(one).contains(mark), "another key another mark, and it is no part of the fingerprint");
        Map<String, byte[]> assets = new HashMap<>();
        assets.put("index.html", bytes("<!doctype html><head><title>Ä</title></head>"));
        assets.put("main.js", bytes("const text = '<head>'"));
        Entrance entrance = new Entrance(0, "g4te", new UiFiles(assets::get), mark);
        try {
            String page = "<!doctype html><head><meta name=\"autark-pairing\" content=\"" + mark + "\"><title>Ä</title></head>";
            for (String line : new String[] { "GET / HTTP/1.1", "GET /index.html HTTP/1.1", "GET /chats/ch_1 HTTP/1.1" }) {
                Reply reply = get(entrance.port(), line, true);
                check(reply.status == 200 && page.equals(reply.body) && String.valueOf(bytes(page).length).equals(reply.headers.get("content-length")), line + ": the document names its pairing: " + reply.body);
            }
            check("const text = '<head>'".equals(get(entrance.port(), "GET /main.js HTTP/1.1", true).body), "no other file is touched");
        } finally {
            entrance.close();
        }
        // the connection the app opens for a pairing: its page gets the mark of that pairing's own key
        byte[] pc = Crypto.ed25519Public(other);
        PhoneConnection connection = new PhoneConnection(new PhoneConnection.Paired("ws://127.0.0.1:1/relay", Crypto.b64url(one), "dev_phone",
                Collections.singletonList(new PhoneConnection.Pc(Crypto.fingerprint(pc), Crypto.b64url(pc), "PC A", "dev_a", Collections.emptyList()))), (text, connected) -> {});
        try {
            String origin = connection.start(0, "g4te", new UiFiles(assets::get));
            String served = get(Integer.parseInt(origin.substring(origin.lastIndexOf(':') + 1)), "GET / HTTP/1.1", true).body;
            check(served.contains("<meta name=\"autark-pairing\" content=\"" + PhoneConnection.mark(Crypto.ed25519Public(one)) + "\">"), "the connection's page names the connection's own pairing: " + served);
        } finally {
            connection.stop();
        }
        byte[] html = assets.get("index.html");
        check(UiFiles.marked(html, null) == html && UiFiles.marked(html, "\"><script>") == html && UiFiles.marked(html, "") == html, "no mark, or one of another form: the document as it is");
    }

    /** 25.12.2026: a frame whose policy leaves it no connection gets no peer connection (WebRTC) either; every other answer stays as it was. */
    private static void frameNetwork(Entrance entrance) throws Exception {
        String header = "connection-allowlist";
        for (String policy : new String[] { sandboxCsp(), "default-src 'none'", "default-src 'none'; script-src 'unsafe-inline'", "DEFAULT-SRC *;Connect-Src 'NONE'", "connect-src 'none'; connect-src *" }) {
            check("(response-origin)".equals(framed(entrance, policy).headers.get(header)), "nothing to connect to, so only the place it came from: " + policy);
        }
        for (String policy : new String[] { "default-src 'none'; connect-src 'self'", "default-src 'none'; connect-src https: wss:", "default-src 'self'; script-src 'none'", "connect-src *; connect-src 'none'", "sandbox allow-scripts", "" }) {
            check(!framed(entrance, policy).headers.containsKey(header), "a policy with a connection, or that names none, stays as open as it says: " + policy);
        }
        for (String line : new String[] { "GET / HTTP/1.1", "GET /main.js HTTP/1.1", "GET /rpc HTTP/1.1" }) {
            check(!get(entrance.port(), line, true).headers.containsKey(header), line + ": the app's own page and its answers never carry it");
        }
    }

    private static Reply framed(Entrance entrance, String policy) throws IOException {
        Reply reply = get(entrance.port(), "GET " + entrance.frame("net_1-0", "<html>app</html>", policy) + " HTTP/1.1", true);
        check(reply.status == 200 && policy.equals(reply.headers.get("content-security-policy")), "the policy itself goes along unchanged: " + policy);
        return reply;
    }

    /** The policy a PC sends with a mini-app, read from its source (runtime/http/static.ts SANDBOX_CSP), so a change there is checked here. */
    private static String sandboxCsp() throws IOException {
        Path statics = Paths.get(System.getProperty("autark.android", "."), "../desktop/src/runtime/http/static.ts");
        Matcher list = Pattern.compile("SANDBOX_CSP = \\[(.*?)\\]\\.join\\('; '\\)", Pattern.DOTALL).matcher(new String(Files.readAllBytes(statics), StandardCharsets.UTF_8));
        check(list.find(), "SANDBOX_CSP is still a list in " + statics);
        Matcher rule = Pattern.compile("\"([^\"]+)\"|'([^'\n]+)'").matcher(list.group(1));
        StringBuilder policy = new StringBuilder();
        while (rule.find()) policy.append(policy.length() > 0 ? "; " : "").append(rule.group(1) != null ? rule.group(1) : rule.group(2));
        check(policy.toString().startsWith("default-src 'none'; ") && policy.toString().contains("; connect-src 'none'; "), "read whole: " + policy);
        return policy.toString();
    }

    private static void rules() {
        check(!UiFiles.ours("GET /ws HTTP/1.1\r\n\r\n") && !UiFiles.ours("GET /rpc HTTP/1.1\r\n\r\n") && !UiFiles.ours("GET /mcp HTTP/1.1\r\n\r\n")
                && !UiFiles.ours("GET /.well-known/workforce HTTP/1.1\r\n\r\n") && !UiFiles.ours("GET /peer/pair HTTP/1.1\r\n\r\n") && !UiFiles.ours("PUT /index.html HTTP/1.1\r\n\r\n"), "the PC's paths and other methods are not the interface's");
        check(UiFiles.ours("GET /wsx.js HTTP/1.1\r\n\r\n") && UiFiles.ours("GET /tasks HTTP/1.1\r\n\r\n") && UiFiles.ours("HEAD /manifest.webmanifest HTTP/1.1\r\n\r\n"), "a name that only starts like a data path is the interface's");
        check("/sandbox/frame/x".equals(Entrance.pathOf("GET /sandbox/frame/x?y=1 HTTP/1.1\r\n\r\n")) && Entrance.pathOf("BAD\r\n\r\n") == null, "the request's path without its query");
        check(UiFiles.type("x.webmanifest").equals("application/manifest+json") && UiFiles.type("a.wasm").equals("application/wasm") && UiFiles.type("odd.bin").equals("application/octet-stream"), "types as shared/files/mime.ts");
    }

    private static void takenPort() throws Exception {
        try (ServerSocket holder = new ServerSocket()) {
            holder.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0));
            long started = System.currentTimeMillis();
            try {
                new Entrance(holder.getLocalPort(), "g", new UiFiles(path -> null)).close();
                check(false, "a taken port must not be swapped for another");
            } catch (IOException taken) {
                long took = System.currentTimeMillis() - started;
                check(taken.getMessage().contains(String.valueOf(holder.getLocalPort())) && took >= (Entrance.BIND_TRIES - 1) * 90L && took < 2_000, "a taken company port is tried briefly, then reported (" + took + " ms)");
            }
        }
    }

    /** UiFiles.APP_CSP is the policy runtime/http/static.ts sends for index.html (read from that file while it is there). */
    private static void sameCsp() throws Exception {
        Path statics = Paths.get(System.getProperty("autark.android"), "../desktop/src/runtime/http/static.ts");
        if (!Files.exists(statics)) { System.out.println("static.ts is gone: APP_CSP is the app's own now."); return; }
        String text = new String(Files.readAllBytes(statics), StandardCharsets.UTF_8);
        int start = text.indexOf("export const APP_CSP = [");
        String block = text.substring(start, text.indexOf("].join", start));
        StringBuilder csp = new StringBuilder();
        Matcher part = Pattern.compile("^\\s*(?:\"([^\"]*)\"|'([^']*)'),", Pattern.MULTILINE).matcher(block);
        while (part.find()) csp.append(csp.length() == 0 ? "" : "; ").append(part.group(1) != null ? part.group(1) : part.group(2));
        check(csp.toString().equals(UiFiles.APP_CSP), "the page's policy equals the PC's APP_CSP: " + csp);
    }

    private static final class Reply {
        int status;
        final Map<String, String> headers = new HashMap<>();
        String body = "";
    }

    /** One request on its own connection (the entrance closes it after the answer). */
    private static Reply get(int port, String head, boolean gate) throws IOException {
        try (Socket socket = new Socket(InetAddress.getByName("127.0.0.1"), port)) {
            socket.setSoTimeout(30_000);
            OutputStream out = socket.getOutputStream();
            String request = head + "\r\nHost: 127.0.0.1:" + port + (gate ? "\r\nCookie: x=1; " + Entrance.GATE_COOKIE + "=g4te" : "") + (head.startsWith("POST") ? "\r\nContent-Length: 0" : "") + "\r\n\r\n";
            out.write(request.getBytes(StandardCharsets.US_ASCII));
            out.flush();
            InputStream in = socket.getInputStream();
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            for (int read; (read = in.read(buffer)) > 0; ) all.write(buffer, 0, read);
            String text = new String(all.toByteArray(), StandardCharsets.UTF_8);
            Reply reply = new Reply();
            int split = text.indexOf("\r\n\r\n");
            String[] lines = text.substring(0, Math.max(0, split)).split("\r\n");
            reply.status = Integer.parseInt(lines[0].split(" ")[1]);
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon > 0) reply.headers.put(lines[i].substring(0, colon).trim().toLowerCase(java.util.Locale.ROOT), lines[i].substring(colon + 1).trim());
            }
            reply.body = text.substring(split + 4);
            return reply;
        }
    }

    private static byte[] bytes(String text) { return text.getBytes(StandardCharsets.UTF_8); }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
