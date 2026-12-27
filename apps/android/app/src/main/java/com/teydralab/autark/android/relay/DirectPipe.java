// Owns: this phone's own socket straight to a PC's peer listener (F29 stage 1, 16.11.2026) – `<address>/peer/phone`
// as ws:// or wss:// (the PC's LAN, tailnet, router-mapped or IPv6 address from phoneUse.attach) – as a Pipe: plain text
// frames for the handshake, binary for the encrypted channel, a PC's 8 MB frames like a tunnel. The PC pings it every
// 30 s, as the meeting server pings its link; checkAlive() ends it after 65 s without a frame, probe() asks whether it still
// lives (resume, a network change; Probe: late after 2 s, ended after 5 s).
// 24.12.2026 (My ID): the same socket between two devices of one person on their own network, dialled (dial) or taken in (accepted). These
// are small until proved: a message longer than Pipe.UNPROVED is read only once the listener says that the other end has proved its key.
// Never: decides trust (the pinned handshake in PeerChannel does), reconnects, or dials anything but http(s) addresses.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public final class DirectPipe implements Pipe, WebSocketClient.Listener {
    /** A PC's channel frames are at most 8 MB (devices/channel.ts), the same as a tunnel joins. */
    static final int MAX_MESSAGE = 8 * 1024 * 1024 + 1024;
    /** One try per address: the TCP connect and the upgrade answer each within this. */
    static final int CONNECT_MS = 1_500;
    /** The upgrade answer's bound when the tunnel already carries the page (PhoneConnection.tryDirect): a busy PC answers late, and nobody waits for it. */
    static final int UPGRADE_ANSWER_MS = 5_000;
    private static final long WATCHDOG_MS = 65_000;
    /** Addresses tried per PC (the PC lists at most 8). */
    static final int MAX_ADDRESSES = 8;

    private volatile WebSocketClient ws;
    private volatile Probe probe;
    private volatile Pipe.Listener listener;
    private volatile boolean closed;
    /** Its frames are read once somebody listens: whoever dialled this phone speaks first, and the meeting server does too. */
    private volatile boolean waits;
    /** Between a person's own devices: small until proved. */
    private volatile boolean bounded;
    private volatile String why = Ended.HERE;

    private DirectPipe() {}

    /** Opens `url` (ws://host:port/peer/phone); throws when nothing answers within CONNECT_MS. */
    public static DirectPipe open(String url) throws IOException { return open(url, CONNECT_MS); }

    /** The same with `answerMs` for the upgrade answer (the TCP connect keeps CONNECT_MS). */
    static DirectPipe open(String url, int answerMs) throws IOException { return dial(url, MAX_MESSAGE, CONNECT_MS, answerMs, false, false); }

    /** To another device of the same person (My ID): small until proved, and nothing is read before somebody listens. */
    public static DirectPipe dial(String url, int connectMs, int answerMs) throws IOException { return dial(url, MAX_MESSAGE, connectMs, answerMs, true, true); }

    /** The line of a device that asks to join My ID: nothing is read before somebody listens, and no message is longer than `most`. */
    public static DirectPipe dial(String url, int most, int connectMs, int answerMs) throws IOException { return dial(url, most, connectMs, answerMs, true, false); }

    /** The person's connection to the meeting server (My ID): the server speaks first, so nothing is read before somebody listens. */
    public static DirectPipe server(String url) throws IOException { return dial(url, WebSocketClient.MAX_MESSAGE, 10_000, 15_000, true, false); }

    private static DirectPipe dial(String url, int most, int connectMs, int answerMs, boolean waits, boolean bounded) throws IOException {
        DirectPipe pipe = new DirectPipe();
        pipe.waits = waits;
        pipe.bounded = bounded;
        pipe.ws = WebSocketClient.connect(url, pipe, most, connectMs, answerMs, waits);
        pipe.probe = new Probe(pipe.ws);
        if (pipe.closed) throw new IOException("The PC closed the direct connection.");
        return pipe;
    }

    /** A connection that came to this phone; its request was read from `input` already (`key`: its Sec-WebSocket-Key). */
    public static DirectPipe accepted(java.net.Socket socket, java.io.InputStream input, String key) throws IOException { return accepted(socket, input, key, MAX_MESSAGE, true); }

    /** The same for a device that asks to join My ID: no message on it is longer than `most`. */
    static DirectPipe accepted(java.net.Socket socket, java.io.InputStream input, String key, int most) throws IOException { return accepted(socket, input, key, most, false); }

    private static DirectPipe accepted(java.net.Socket socket, java.io.InputStream input, String key, int most, boolean bounded) throws IOException {
        DirectPipe pipe = new DirectPipe();
        pipe.waits = true;
        pipe.bounded = bounded;
        pipe.ws = WebSocketClient.accepted(socket, input, key, pipe, most);
        pipe.probe = new Probe(pipe.ws);
        return pipe;
    }

    /** `http(s)://host:port` → `ws(s)://host:port/peer/phone`; null for anything else. */
    static String url(String address) {
        if (address == null || address.length() > 200) return null;
        try {
            URI uri = URI.create(address);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if ((!scheme.equals("http") && !scheme.equals("https")) || uri.getHost() == null || uri.getRawUserInfo() != null) return null;
            return (scheme.equals("https") ? "wss" : "ws") + "://" + uri.getHost() + (uri.getPort() > 0 ? ":" + uri.getPort() : "") + "/peer/phone";
        } catch (IllegalArgumentException error) { return null; }
    }

    /**
     * 29.11.2026: `url(address)` naming the PC meant (`?to=<fingerprint>`): on a PC with several companies the address
     * may lead to another company's listener, which answers 421 before the upgrade (http/peer.ts misdirected) – that
     * socket never opens, so Route.first takes the address of the right one instead of a handshake that is refused.
     */
    static String url(String address, String fingerprint) {
        String url = url(address);
        if (url == null || fingerprint == null || !fingerprint.matches("[0-9a-fA-F]{16,128}")) return url;
        return url + "?to=" + fingerprint.toLowerCase(Locale.ROOT);
    }

    /** One opener per usable address, those on this phone's own networks first, else in the PC's order (`fingerprint`: the PC meant; null names none). */
    static List<Route.Opener> openers(List<String> addresses, String fingerprint) { return openers(addresses, fingerprint, CONNECT_MS, ownNets()); }

    /** The same with the upgrade answer's bound (`answerMs`) and the phone's own IPv4 networks (`nets`, {address, prefix}). */
    static List<Route.Opener> openers(List<String> addresses, String fingerprint, int answerMs, List<int[]> nets) {
        List<Route.Opener> out = new ArrayList<>();
        for (String address : nearFirst(addresses, nets)) {
            String url = url(address, fingerprint);
            if (url != null && out.size() < MAX_ADDRESSES) out.add(Route.keyed(url, () -> open(url, answerMs))); // Route tries the one that last carried a channel first
        }
        return out;
    }

    static List<Route.Opener> openers(List<String> addresses) { return openers(addresses, null, CONNECT_MS, java.util.Collections.<int[]>emptyList()); }

    /**
     * 08.12.2026: the addresses on one of this phone's own IPv4 networks first, the rest in the PC's order. A PC lists its
     * tailnet address first (pwa/urls.ts peerAddresses), and every address that never answers holds the next one back by
     * Route.STAGGER_MS – the home LAN's address could start late in its window on a phone without the tailnet.
     */
    static List<String> nearFirst(List<String> addresses, List<int[]> nets) {
        List<String> near = new ArrayList<>(), rest = new ArrayList<>();
        for (String address : addresses) (onNet(address, nets) ? near : rest).add(address);
        near.addAll(rest);
        return near;
    }

    static boolean onNet(String address, List<int[]> nets) {
        Integer ip = ipv4(address);
        if (ip == null) return false;
        for (int[] net : nets) {
            int mask = net[1] <= 0 ? 0 : (int) (0xFFFFFFFFL << (32 - Math.min(32, net[1])));
            if (net[1] >= 8 && (ip & mask) == (net[0] & mask)) return true; // a /0../7 "network" says nothing
        }
        return false;
    }

    /** The IPv4 literal of an http(s) address as one int, or null (a name, IPv6). */
    static Integer ipv4(String address) {
        try {
            String host = URI.create(address).getHost();
            if (host == null || !host.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return null;
            int out = 0;
            for (String part : host.split("\\.")) { int b = Integer.parseInt(part); if (b > 255) return null; out = (out << 8) | b; }
            return out;
        } catch (IllegalArgumentException error) { return null; }
    }

    /**
     * The own networks to order `addresses` by; none when they would change nothing: a single address, or a PC on this phone
     * itself, whose loopback address stays first (OnThisPhone). Reading them asks the system for every interface, which held
     * each dial back by 0.7 to 3.8 s on a busy machine with 42 of them (23.12.2026).
     */
    static List<int[]> ownNets(List<String> addresses) {
        if (addresses.size() < 2 || onLoopback(addresses.get(0))) return new ArrayList<>();
        return ownNets();
    }

    private static boolean onLoopback(String address) {
        Integer ip = ipv4(address);
        return ip != null && ip >>> 24 == 127;
    }

    /** This phone's own IPv4 networks now ({address, prefix length}); none when they can't be read. */
    static List<int[]> ownNets() {
        List<int[]> out = new ArrayList<>();
        try {
            for (java.net.NetworkInterface nif : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())) {
                if (!nif.isUp() || nif.isLoopback()) continue;
                for (java.net.InterfaceAddress entry : nif.getInterfaceAddresses()) {
                    byte[] raw = entry.getAddress() == null ? null : entry.getAddress().getAddress();
                    if (raw == null || raw.length != 4) continue;
                    out.add(new int[] { ((raw[0] & 255) << 24) | ((raw[1] & 255) << 16) | ((raw[2] & 255) << 8) | (raw[3] & 255), entry.getNetworkPrefixLength() });
                }
            }
        } catch (java.net.SocketException | RuntimeException error) { /* none: the PC's order stays */ }
        return out;
    }

    @Override public void listen(Pipe.Listener listener) {
        this.listener = listener;
        if (!waits) return;
        waits = false;
        ws.read();
    }

    @Override public boolean isClosed() { return closed; }

    @Override public boolean direct() { return true; }

    @Override public String why() { return why; }

    @Override public void sendText(String text) {
        WebSocketClient socket = ws;
        try { if (socket != null) socket.sendText(text); } catch (IOException error) { socket.kill(); }
    }

    @Override public void sendBinary(byte[] data) {
        WebSocketClient socket = ws;
        try { if (socket != null) socket.sendBinary(data); } catch (IOException error) { socket.kill(); }
    }

    @Override public void close() { close(1000); }

    @Override public void close(int code) {
        WebSocketClient socket = ws;
        if (socket != null) socket.close(code);
        else closed("closed");
    }

    @Override public void probe() {
        Probe asked = probe;
        if (!closed && asked != null) asked.ask();
    }

    @Override public boolean late() {
        Probe asked = probe;
        return !closed && asked != null && asked.late();
    }

    @Override public void checkAlive() {
        WebSocketClient socket = ws;
        if (!closed && socket != null && System.currentTimeMillis() - socket.lastFrameAt() > WATCHDOG_MS) socket.kill();
    }

    // ------------------------------------------------------------------ frames from the PC (reader thread)

    @Override public boolean takes(long bytes) {
        if (!bounded || bytes <= UNPROVED) return true;
        Pipe.Listener target = listener;
        return target != null && target.takes(bytes);
    }

    @Override public void text(String text) {
        Pipe.Listener target = listener;
        if (target != null) target.message(text.getBytes(java.nio.charset.StandardCharsets.UTF_8), true);
    }

    @Override public void binary(byte[] data) {
        Pipe.Listener target = listener;
        if (target != null) target.message(data, false);
    }

    @Override public void closed(String reason) {
        if (closed) return;
        why = Ended.kind(reason);
        closed = true;
        Pipe.Listener target = listener;
        if (target != null) target.closed();
    }
}
