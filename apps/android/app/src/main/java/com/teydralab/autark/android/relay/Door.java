// 24.12.2026: a person may own only two phones. The one that holds Autark opens no port, so the other had only the way over the
// meeting server. Now it asks: `direct.open` with this phone's own networks, over the tunnel; the other opens one port there for
// a moment and names it, and this phone dials it. Whatever goes wrong, the page stays on the tunnel and hears nothing of it.
// Owns: that question on a tunnel to a device without an address – once when the tunnel stands, then on DirectAgain's steps,
// at most TRIES times in the same networks (a hotel Wi-Fi that keeps its guests apart would see a port every 5 minutes) –,
// which of the answered addresses may be dialed, and the small tunnel (Pipe.small) kept from the page until the answer is in.
// Never: holds the connection's thread for an answer (it comes on the channel's own thread and wakes the loop), decides trust
// (the pinned handshake does), or keeps, sends on or logs an address: they live in memory, for one dial.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.net.URI;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.WeakHashMap;
import java.util.function.Supplier;
import java.util.regex.Pattern;

final class Door {
    /** One of the app's own calls on this channel (PageLink.appCallOn). */
    interface Calls { void call(PeerChannel on, String method, Map<String, Object> params, PageLink.Answer answer); }

    /** Dials the device at these addresses only; throws when no channel stands after `withinMs`, the handshake included. */
    interface Dial { void to(String fp, List<String> addresses, long withinMs) throws IOException; }

    static final String METHOD = "direct.open";
    /** Questions without a link in the same networks, empty answers and silence included; then only other networks or a new tunnel ask again. */
    static final int TRIES = 3;
    /** Addresses of one answer that are dialed. */
    static final int MAX_ADDRESSES = 4;
    /** The other phone's port is open at most this long, whatever the answer says. */
    static final long OPEN_MS = 20_000;
    /** How long an answer is waited for (host tests shorten it): the other phone reads its networks first, which may take a second. */
    static volatile long answerMs = 5_000;
    /** A dial to an asked port, handshake included: the connection's thread stands still for it. While the page waits (keep) it only gets what the answer left of answerMs. */
    static final long DIAL_MS = 5_000;
    /** With less than this left of answerMs the page gets the small tunnel first, and the next look dials with DIAL_MS: the port is open for longer, and a dial cut short would use its address up. */
    static final long MIN_DIAL_MS = 1_000;
    /** How long that port may take to answer the handshake (host tests change it) – the iPhone waits as long. */
    static volatile long handshakeMs = 3_000;
    /** A link that ended sooner than this is asked for on the steps, not at once: a Wi-Fi that drops each link must not move the page back and forth. */
    static volatile long calmMs = 60_000;
    /** Wi-Fi, a hotspot of this phone (also Android's bridge over two bands) and cable. The mobile radio (rmnet…) can show a private address too; a name not known here opens nothing. */
    private static final Pattern OWN = Pattern.compile("(ap_br_)?(wlan|swlan|ap|softap|eth)\\d+");

    /** This phone's own networks now ({address, prefix length}); host tests name theirs. */
    static volatile Supplier<List<int[]>> nets = Door::ownNets;

    /** What was asked on one tunnel channel and what came back. */
    private static final class Asked {
        /** The question of a new tunnel is still to be asked. */
        boolean first;
        /** This runtime does not know the question (an older Autark). */
        boolean unknown;
        List<String> nets = Collections.emptyList();
        int tries;
        /** The number of the last question: an answer to an earlier one is passed over. */
        int question;
        /** Its answer is still out. */
        boolean waits;
        long askedAt;
        List<String> open = Collections.emptyList();
        long openUntil;
    }

    private final Calls calls;
    private final Dial dial;
    private final Runnable wake;

    private final Map<PeerChannel, Asked> asked = new WeakHashMap<>();
    /** The small tunnels the page does not have yet, by device. */
    private final Map<String, PeerChannel> kept = new LinkedHashMap<>();
    /** When a dial last linked; null: never. */
    private Long linkedAt;

    /** `wake`: the loop looks again (an answer came). */
    Door(Calls calls, Dial dial, Runnable wake) { this.calls = calls; this.dial = dial; this.wake = wake; }

    /** Every time in here: a clock that the person or the network sets back must not hold the page. */
    static long nowMs() { return System.nanoTime() / 1_000_000; }

    private Asked of(PeerChannel on) {
        Asked state = asked.get(on);
        if (state == null) {
            asked.put(on, state = new Asked());
            state.first = linkedAt == null || nowMs() - linkedAt >= calmMs;
        }
        return state;
    }

    /** What is left of the time for the last question. */
    private static long left(Asked state) { return state.askedAt + answerMs - nowMs(); }

    /** One look at the tunnel `on` to `fp`: dials what was answered, or asks when it is time (a new tunnel, or `due`: a step of
     *  DirectAgain). True when a direct channel stands now. */
    boolean link(String fp, PeerChannel on, boolean due) {
        List<String> open = Collections.emptyList();
        long within;
        boolean ask;
        synchronized (this) {
            Asked state = of(on);
            within = kept.get(fp) == on ? left(state) : DIAL_MS;
            if (within >= MIN_DIAL_MS) { // else the answer stays for the next look
                if (nowMs() < state.openUntil) open = state.open;
                state.open = Collections.emptyList();
            }
            ask = !state.unknown && (due || state.first);
        }
        if (!open.isEmpty()) try {
            dial.to(fp, open, within);
            synchronized (this) { linkedAt = nowMs(); }
            return true;
        } catch (IOException | RuntimeException error) { /* it stays on the tunnel */ }
        if (ask) ask(on);
        return false;
    }

    /** Asks for a port in this phone's networks; false when nothing went out. */
    private boolean ask(PeerChannel on) {
        List<int[]> own = nets.get();
        List<String> names = names(own);
        Asked state;
        int question;
        synchronized (this) {
            state = of(on);
            boolean moved = !names.equals(state.nets);
            if (moved) { state.nets = names; state.tries = 0; }
            if (state.unknown || names.isEmpty() || state.tries >= TRIES || (!moved && state.waits && left(state) > 0)) return false;
            state.first = false; // only now: a tunnel that stood before the Wi-Fi did is still asked as soon as there is one
            state.tries++;
            question = ++state.question;
            state.waits = true;
            state.askedAt = nowMs();
        }
        Asked about = state;
        calls.call(on, METHOD, Json.map("nets", names), new PageLink.Answer() {
            @Override public void result(Object result) { answered(about, question, addresses(result, own), forMs(result), false); }
            @Override public void error(String message, String code) { answered(about, question, Collections.<String>emptyList(), 0, "not_found".equals(code)); }
        });
        return true;
    }

    private void answered(Asked state, int question, List<String> open, long forMs, boolean unknown) {
        synchronized (this) {
            if (state.question != question) return; // asked again in other networks since
            state.waits = false;
            state.unknown |= unknown;
            state.open = open;
            state.openUntil = nowMs() + forMs;
        }
        wake.run();
    }

    /** True while the answer to the question on this tunnel is still waited for. */
    synchronized boolean waiting(PeerChannel on) {
        Asked state = of(on);
        return state.waits && left(state) > 0;
    }

    /** True while an answer on this tunnel is not dialed yet and its port is still open. */
    synchronized boolean portOpen(PeerChannel on) {
        Asked state = of(on);
        return !state.open.isEmpty() && nowMs() < state.openUntil;
    }

    // ------------------------------------------------------------------ the small tunnel

    /** The page would use the small tunnel up before the question is through: true when Door asked on it and keeps it from the page until then. */
    boolean keep(String fp, PeerChannel tunnel) {
        synchronized (this) { kept.put(fp, tunnel); } // before the question: its answer may come at once
        if (ask(tunnel)) return true;
        release(fp);
        return false;
    }

    /** True while the page waits for a kept tunnel: the loop opens no other device then, a silent one would hold the page for longer than the question may. */
    synchronized boolean keeps() { return !kept.isEmpty(); }

    synchronized Map<String, PeerChannel> kept() { return new LinkedHashMap<>(kept); }

    synchronized void release(String fp) { kept.remove(fp); }

    /** How long until the page gets a kept tunnel although no answer came (Long.MAX_VALUE: none is kept) – the loop's pause is never longer. */
    synchronized long waitMs() {
        long next = Long.MAX_VALUE;
        for (PeerChannel tunnel : kept.values()) next = Math.min(next, waiting(tunnel) ? Math.max(0, left(of(tunnel))) : 0);
        return next;
    }

    // ------------------------------------------------------------------ networks and addresses

    /** `{address, prefix}` as the question names them: 192.168.1.0/24, each once, in one order. */
    static List<String> names(List<int[]> nets) {
        TreeSet<String> out = new TreeSet<>();
        for (int[] net : nets) if (net[1] >= 8 && net[1] <= 32) out.add(text(net[0] & (int) (0xFFFFFFFFL << (32 - net[1]))) + "/" + net[1]);
        return new ArrayList<>(out);
    }

    private static String text(int ip) { return (ip >>> 24) + "." + (ip >> 16 & 255) + "." + (ip >> 8 & 255) + "." + (ip & 255); }

    /** What may be dialed of `{addresses, forMs}`: plain http, an IPv4 address inside one of the networks asked with, a port and nothing more. */
    static List<String> addresses(Object result, List<int[]> asked) {
        Object list = result instanceof Map ? ((Map<?, ?>) result).get("addresses") : null;
        List<String> out = new ArrayList<>();
        if (!(list instanceof List)) return out;
        for (Object one : (List<?>) list) {
            String address = one instanceof String && ((String) one).length() <= 64 ? (String) one : "";
            Integer ip = DirectPipe.ipv4(address);
            if (ip == null || !DirectPipe.onNet(address, asked)) continue;
            int port = URI.create(address).getPort();
            String plain = "http://" + text(ip) + ":" + port;
            if (port > 0 && port < 65_536 && plain.equals(address) && !out.contains(plain) && out.size() < MAX_ADDRESSES) out.add(plain);
        }
        return out;
    }

    /** How long the answered port counts as open from now. */
    static long forMs(Object result) {
        Object said = result instanceof Map ? ((Map<?, ?>) result).get("forMs") : null;
        return said instanceof Number ? Math.max(0, Math.min(OPEN_MS, ((Number) said).longValue())) : OPEN_MS;
    }

    /** The ways to dial `fp` at the answered addresses. None has a key: by it Route remembers what won, and these are gone after their one dial. */
    static List<Route.Opener> openers(List<String> addresses, String fp, long withinMs) {
        List<Route.Opener> out = new ArrayList<>();
        for (String address : addresses) {
            String url = DirectPipe.url(address, fp);
            out.add(() -> DirectPipe.open(url, (int) withinMs));
        }
        return out;
    }

    /** True for the name of a Wi-Fi, hotspot or cable interface. */
    static boolean ownNet(String name) { return OWN.matcher(name).matches(); }

    /** This phone's IPv4 networks on Wi-Fi, cable or its own hotspot now; none when they can't be read. */
    static List<int[]> ownNets() {
        List<int[]> out = new ArrayList<>();
        try {
            for (NetworkInterface nif : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ownNet(nif.getName()) || !nif.isUp()) continue;
                for (InterfaceAddress entry : nif.getInterfaceAddresses()) {
                    byte[] raw = entry.getAddress() == null ? null : entry.getAddress().getAddress();
                    if (raw != null && raw.length == 4) out.add(new int[] { java.nio.ByteBuffer.wrap(raw).getInt(), entry.getNetworkPrefixLength() });
                }
            }
        } catch (SocketException | RuntimeException error) { /* none: it does not ask */ }
        return out;
    }
}
