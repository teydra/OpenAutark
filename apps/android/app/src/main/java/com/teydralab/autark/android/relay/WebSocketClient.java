// Owns: one RFC 6455 connection, dialled (wss via the platform's TLS with normal certificate checks, ws for local tests):
// the upgrade, masked frames, fragments, ping/pong and close; the time of the last frame of any kind (B-084: pings and
// pongs too) and kill(), which ends a stuck connection at once; close() never waits for a stuck send, and a failed
// connect leaves no socket open (B-084 review). F29: a caller may set the largest message and one bound for the connect
// and the upgrade answer (DirectPipe: a PC's 8 MB channel frames, a short try per address); [IPv6] hosts dial unbracketed.
// 24.12.2026 (My ID): the other end too – accepted() answers an upgrade that came to this phone (a person's own network); its frames go
// out unmasked and those that come in have to be masked. Who may come in is decided before it (the listener) and after it (the handshake).
// The listener has its socket (opened) before the first frame is read.
// Never: skips certificate checks or reconnects by itself.
package com.teydralab.autark.android.relay;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Consumer;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

public final class WebSocketClient {
    public interface Listener {
        /** The connection stands and nothing is read yet. The server's first frame may be here already, and its answer needs this socket. */
        default void opened(WebSocketClient socket) {}
        void text(String text);
        void binary(byte[] data);
        void closed(String reason);
        /** The other side's ping came and is answered; the processor is awake for it. */
        default void pinged() {}
        /** Asked on the reader thread as soon as the length of a message is known and before any memory is taken for it; false ends the connection. */
        default boolean takes(long bytes) { return true; }
    }

    /** Largest message accepted from the server (control frames ≤ 16 KiB, tunnel frames ≤ 64 KiB + header). */
    static final int MAX_MESSAGE = 70 * 1024;

    private final Socket socket;
    private final OutputStream out;
    private final DataInputStream in;
    private final Listener listener;
    private final int maxMessage;
    /** This phone dialled: its frames are masked and the other end's are not (RFC 6455, 5.1). */
    private final boolean dialled;
    /** Its own flag, not the send lock: kill() and the reader end the connection even while a send is stuck. */
    private final AtomicBoolean closed = new AtomicBoolean();
    /** One frame at a time; close() only tries it, so a send stuck on a dead link never holds up the caller of close(). */
    private final ReentrantLock sending = new ReentrantLock();
    private volatile long lastFrameAt = System.currentTimeMillis();
    /** Counts up with everything that arrives (only the reader thread counts). */
    private volatile long heard;
    /** A frame could not be written: the connection is gone, not silent. */
    private volatile boolean unsent;
    /** This side is closing. The other end may end the socket on the close frame before close() has shut it down; the reader must not name that as the reason. */
    private volatile boolean leaving;

    private WebSocketClient(Socket socket, InputStream in, Listener listener, int maxMessage, boolean dialled) throws IOException {
        this.socket = socket;
        this.out = socket.getOutputStream();
        this.in = new DataInputStream(in);
        this.listener = listener;
        this.maxMessage = maxMessage;
        this.dialled = dialled;
    }

    /** Connects and upgrades; the listener hears frames on a reader thread of its own. */
    public static WebSocketClient connect(String url, Listener listener) throws IOException { return connect(url, listener, ""); }

    /** The same with extra request header lines ("Cookie: …\r\n" – the phone's own socket through its local entrance). */
    public static WebSocketClient connect(String url, Listener listener, String headers) throws IOException {
        return connect(url, listener, headers, MAX_MESSAGE, 10_000, 15_000, false, null);
    }

    /** F29: with the largest message taken and one bound for the TCP connect and the upgrade answer (ms). */
    public static WebSocketClient connect(String url, Listener listener, int maxMessage, int timeoutMs) throws IOException {
        return connect(url, listener, "", maxMessage, timeoutMs, timeoutMs, false, null);
    }

    /** The same with their own bounds for the TCP connect and the upgrade answer (ms). */
    public static WebSocketClient connect(String url, Listener listener, int maxMessage, int connectMs, int answerMs) throws IOException {
        return connect(url, listener, maxMessage, connectMs, answerMs, false);
    }

    /** The same; `dialling` gets the socket before the network is asked. The bounds are for each wait, so a server that answers byte by byte passes them all: closing the socket ends the try. */
    public static WebSocketClient connect(String url, Listener listener, int maxMessage, int connectMs, int answerMs, Consumer<Socket> dialling) throws IOException {
        return connect(url, listener, "", maxMessage, connectMs, answerMs, false, dialling);
    }

    /** The same; `waits`: nothing is read before read() is called, for a listener that is there only later. */
    static WebSocketClient connect(String url, Listener listener, int maxMessage, int connectMs, int answerMs, boolean waits) throws IOException {
        return connect(url, listener, "", maxMessage, connectMs, answerMs, waits, null);
    }

    private static WebSocketClient connect(String url, Listener listener, String headers, int maxMessage, int connectMs, int answerMs, boolean waits, Consumer<Socket> dialling) throws IOException {
        if (headers.indexOf('\n') >= 0 && !headers.endsWith("\r\n")) throw new IOException("Bad header lines");
        URI uri = URI.create(url);
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        boolean tls = scheme.equals("wss");
        if (!tls && !scheme.equals("ws")) throw new IOException("Not a WebSocket address");
        String host = uri.getHost();
        int port = uri.getPort() > 0 ? uri.getPort() : (tls ? 443 : 80);
        if (host == null) throw new IOException("Not a WebSocket address");
        Socket raw = new Socket();
        if (dialling != null) dialling.accept(raw);
        try { return upgrade(raw, uri, host, port, tls, listener, headers, maxMessage, connectMs, answerMs, waits); }
        catch (IOException | RuntimeException error) { try { raw.close(); } catch (IOException ignored) { /* closing */ } throw error; } // a failed try leaves no socket open
    }

    private static WebSocketClient upgrade(Socket raw, URI uri, String host, int port, boolean tls, Listener listener, String headers, int maxMessage, int connectMs, int answerMs, boolean waits) throws IOException {
        boolean v6 = host.startsWith("[") && host.endsWith("]");
        raw.connect(new InetSocketAddress(v6 ? host.substring(1, host.length() - 1) : host, port), connectMs);
        raw.setTcpNoDelay(true);
        raw.setSoTimeout(answerMs); // the TLS handshake and the upgrade answer each get 15 s (a direct try less), never minutes
        Socket socket = raw;
        if (tls) {
            SSLSocket ssl = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(raw, host, port, true);
            SSLParameters parameters = ssl.getSSLParameters();
            parameters.setEndpointIdentificationAlgorithm("HTTPS"); // the server name must match its certificate
            ssl.setSSLParameters(parameters);
            ssl.setSoTimeout(answerMs); // Conscrypt's own sockets read the timeout from the TLS socket, the JDK's from the raw one
            ssl.startHandshake();
            // Android's platform verifier checks the name once more (the desktop JDK's default one is a placeholder that
            // refuses everything; there the endpoint identification above is the check).
            boolean android = System.getProperty("java.vendor", "").toLowerCase(Locale.ROOT).contains("android");
            if (android && !HttpsURLConnection.getDefaultHostnameVerifier().verify(host, ssl.getSession())) { ssl.close(); throw new IOException("Certificate does not match " + host); }
            socket = ssl;
        }
        socket.setSoTimeout(answerMs);
        String key = Crypto.b64urlStd(Crypto.random(16));
        String path = (uri.getRawPath() == null || uri.getRawPath().isEmpty() ? "/" : uri.getRawPath()) + (uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery());
        String request = "GET " + path + " HTTP/1.1\r\nHost: " + host + (uri.getPort() > 0 ? ":" + port : "") + "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                + "Sec-WebSocket-Key: " + key + "\r\nSec-WebSocket-Version: 13\r\nUser-Agent: AutarkAndroid\r\n" + headers + "\r\n";
        socket.getOutputStream().write(request.getBytes(StandardCharsets.US_ASCII));
        socket.getOutputStream().flush();
        InputStream input = socket.getInputStream();
        String head = readHead(input);
        if (!head.startsWith("HTTP/1.1 101")) { socket.close(); throw new IOException("The server did not accept the WebSocket (" + head.split("\r\n", 2)[0] + ")"); }
        String accept = acceptOf(key);
        if (!head.toLowerCase(Locale.ROOT).contains("sec-websocket-accept: " + accept.toLowerCase(Locale.ROOT))) { socket.close(); throw new IOException("Bad WebSocket accept"); }
        socket.setSoTimeout(0); // the relay pings every 30 s; RelayLink's watchdog and probe() end a silent connection
        WebSocketClient client = new WebSocketClient(socket, input, listener, maxMessage, true);
        listener.opened(client);
        if (!waits) client.read();
        return client;
    }

    /**
     * The other end: answers an upgrade request whose head was read from `input` already; `key`: its Sec-WebSocket-Key. Whoever dialled
     * speaks first, so nothing is read before read() is called – the listener has to be there by then.
     */
    static WebSocketClient accepted(Socket socket, InputStream input, String key, Listener listener, int maxMessage) throws IOException {
        WebSocketClient client = new WebSocketClient(socket, input, listener, maxMessage, false);
        client.out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + acceptOf(key) + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        client.out.flush();
        socket.setSoTimeout(0);
        listener.opened(client);
        return client;
    }

    /** Reads its frames on a thread of its own from now on. */
    void read() {
        Thread reader = new Thread(this::readLoop, "autark-relay-reader");
        reader.setDaemon(true);
        reader.start();
    }

    private static String acceptOf(String key) { return Crypto.b64urlStd(sha1(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")); }

    /** RFC 6455 fixes SHA-1 for the upgrade answer (not a security use). */
    private static byte[] sha1(String text) {
        try { return java.security.MessageDigest.getInstance("SHA-1").digest(text.getBytes(StandardCharsets.US_ASCII)); }
        catch (java.security.NoSuchAlgorithmException error) { throw new IllegalStateException(error); }
    }

    static String readHead(InputStream input) throws IOException {
        ByteArrayOutputStream head = new ByteArrayOutputStream();
        int matched = 0;
        while (matched < 4) {
            int b = input.read();
            if (b < 0) throw new IOException("Connection closed during the upgrade");
            head.write(b);
            if (head.size() > 16 * 1024) throw new IOException("Upgrade answer too long");
            matched = (b == (matched % 2 == 0 ? '\r' : '\n')) ? matched + 1 : (b == '\r' ? 1 : 0);
        }
        return head.toString("ISO-8859-1");
    }

    public void sendText(String text) throws IOException { send(0x1, text.getBytes(StandardCharsets.UTF_8)); }

    public void sendBinary(byte[] data) throws IOException { send(0x2, data); }

    /** A ping; the server's pong (or any other frame) moves lastFrameAt(). */
    public void ping() throws IOException { send(0x9, new byte[0]); }

    /** When the last frame of any kind (data, ping, pong, close), or a part of one, arrived – the connect time before the first one. */
    public long lastFrameAt() { return lastFrameAt; }

    /** Another number after anything arrived, also a part of a frame (Probe compares it): a big frame on a weak Wi-Fi is no silence. */
    long heard() { return heard; }

    public boolean isClosed() { return closed.get(); }

    /** The polite close frame when no send is under way, then the socket. On Android's main thread (a cancelled pairing,
     *  a company switch, forget) the write is refused with NetworkOnMainThreadException – the socket then just closes. */
    public void close() { close(1000); }

    /** The same with a number that says why. */
    void close(int code) {
        if (closed.get()) return;
        leaving = true;
        if (sending.tryLock()) {
            try { write(0x8, new byte[] { (byte) (code >>> 8), (byte) code }); } catch (IOException | RuntimeException ignored) { /* already gone, or the main thread */ }
            finally { sending.unlock(); }
        }
        shutdown("closed");
    }

    /** Ends a dead connection now: closes the socket without the send lock, so a writer stuck in a send fails at once. */
    public void kill() { shutdown(unsent ? Ended.UNSENT : Ended.SILENT); }

    private void send(int opcode, byte[] payload) throws IOException {
        sending.lock();
        try { write(opcode, payload); }
        catch (IOException error) { unsent = true; throw error; }
        finally { sending.unlock(); }
    }

    private void write(int opcode, byte[] payload) throws IOException {
        if (closed.get() && opcode != 0x8) throw new IOException("closed");
        ByteArrayOutputStream frame = new ByteArrayOutputStream(payload.length + 14);
        frame.write(0x80 | opcode);
        int length = payload.length;
        int masks = dialled ? 0x80 : 0;
        if (length < 126) frame.write(masks | length);
        else if (length < 65536) { frame.write(masks | 126); frame.write(length >>> 8); frame.write(length & 0xff); }
        else { frame.write(masks | 127); for (int i = 7; i >= 0; i--) frame.write((int) (((long) length) >>> (8 * i)) & 0xff); }
        if (dialled) {
            byte[] mask = Crypto.random(4);
            frame.write(mask, 0, 4);
            frame.write(masked(payload, mask), 0, length);
        } else frame.write(payload, 0, length);
        out.write(frame.toByteArray());
        out.flush();
    }

    private static byte[] masked(byte[] payload, byte[] mask) {
        byte[] out = new byte[payload.length];
        for (int i = 0; i < out.length; i++) out[i] = (byte) (payload[i] ^ mask[i & 3]);
        return out;
    }

    private void readLoop() {
        String reason = "closed";
        ByteArrayOutputStream message = new ByteArrayOutputStream();
        int messageType = 0;
        try {
            while (!closed.get()) {
                int first = in.readUnsignedByte();
                int second = in.readUnsignedByte();
                boolean fin = (first & 0x80) != 0;
                int opcode = first & 0x0f;
                long length = second & 0x7f;
                if (length == 126) length = in.readUnsignedShort();
                else if (length == 127) length = in.readLong();
                if (((second & 0x80) != 0) == dialled) throw new IOException(dialled ? "masked server frame" : "a frame without its mask");
                if (length > maxMessage || length < 0 || opcode >= 0x8 && (length > 125 || !fin) || !listener.takes(opcode == 0x0 ? message.size() + length : length)) throw new IOException("frame too large");
                byte[] mask = new byte[dialled ? 0 : 4];
                in.readFully(mask);
                byte[] payload = new byte[(int) length];
                for (int at = 0; at < payload.length; ) {
                    int part = in.read(payload, at, payload.length - at);
                    if (part < 0) throw new java.io.EOFException();
                    at += part;
                    arrived();
                }
                arrived();
                if (!dialled) payload = masked(payload, mask);
                if (opcode == 0x9) { send(0xA, payload); listener.pinged(); continue; }
                if (opcode == 0xA) continue;
                if (opcode == 0x8) { reason = "server closed (" + (payload.length >= 2 ? ((payload[0] & 0xff) << 8 | (payload[1] & 0xff)) : 1005) + ")"; break; }
                if (opcode == 0x1 || opcode == 0x2) { messageType = opcode; message.reset(); }
                else if (opcode != 0x0) throw new IOException("unknown opcode");
                message.write(payload, 0, payload.length);
                if (message.size() > maxMessage) throw new IOException("message too large");
                if (!fin) continue;
                byte[] whole = message.toByteArray();
                message.reset();
                if (messageType == 0x1) listener.text(new String(whole, StandardCharsets.UTF_8));
                else listener.binary(whole);
            }
        } catch (IOException | RuntimeException error) {
            if (!closed.get()) reason = error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
        }
        shutdown(leaving ? "closed" : reason);
    }

    private void arrived() {
        lastFrameAt = System.currentTimeMillis();
        heard++;
    }

    private void shutdown(String reason) {
        boolean first = closed.compareAndSet(false, true);
        try { socket.close(); }
        catch (IOException ignored) { /* closing */ }
        catch (RuntimeException mainThread) {
            // 16.11.2026 (owner's S23, Android 16): a TLS socket's close writes its close_notify, which Android refuses on
            // the main thread (NetworkOnMainThreadException) – a company switch crashed the app. The close runs on its own thread.
            Thread closer = new Thread(() -> { try { socket.close(); } catch (IOException | RuntimeException ignored) { /* closing */ } }, "autark-ws-close");
            closer.setDaemon(true);
            closer.start();
        }
        if (first) listener.closed(reason);
    }
}
