// Owns: opening a tunnel to a peer of one RelayLink. For My ID it also tells the server which devices to show,
// remembers what it last said and admits incoming tunnels. Only the person's pipe thread changes those lists.
// Never: registers a device, sends before RelayLink says it may, or accepts an incoming tunnel from an unpinned peer.
package com.teydralab.autark.android.relay;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

final class RelayPeers {
    /** RelayLink owns the tunnel until it closes. The server's signalling-only mode is separate from the My ID setup bound. */
    interface Tunnels {
        Tunnel open(int tid, String fp, byte[] sendKey, byte[] receiveKey, boolean small);
    }

    /** Tunnels other devices may have open to this one at once (relay-wire.ts). */
    private static final int MAX_INCOMING = 32;
    private static final int MAX_INCOMING_PER_PEER = 2;
    /** So many opener's keys are remembered, so that none comes twice. */
    private static final int USED_KEYS = 1_024;

    private final Presence presence;
    private final RelayLink.Events events;
    private final BooleanSupplier up;
    private final Consumer<Map<String, Object>> send;
    private final Tunnels tunnels;
    private boolean findable;
    private Set<Object> toldPeers = new HashSet<>();
    private boolean toldFindable;
    private final List<Tunnel> inbound = new ArrayList<>();
    private final Set<String> usedKeys = new HashSet<>();

    RelayPeers(Presence presence, RelayLink.Events events, BooleanSupplier up, Consumer<Map<String, Object>> send, Tunnels tunnels) {
        this.presence = presence;
        this.events = events;
        this.up = up;
        this.send = send;
        this.tunnels = tunnels;
    }

    /** What is said to open a tunnel, and the keys that wait for the answer. */
    final class Opening {
        final Map<String, Object> frame;
        private final String fp;
        private final byte[] keys;
        Opening(String fp, byte[] keys, Map<String, Object> frame) { this.fp = fp; this.keys = keys; this.frame = frame; }

        /** Null: the server opened none. */
        Tunnel opened(Map<String, Object> reply) {
            long tid = Json.num(reply, "tid", -1);
            if (tid < 0 || !"opened".equals(reply.get("t"))) return null;
            Object held = reply.get("held");
            if ("quota".equals(held)) events.limit(System.currentTimeMillis()); // a signalling tunnel: enough to agree on a direct way, no more
            else if (held == null) events.limit(0);
            if (held != null) events.limited(Ended.server(String.valueOf(held)));
            return tunnels.open((int) tid, fp, java.util.Arrays.copyOfRange(keys, 0, 32), java.util.Arrays.copyOfRange(keys, 32, 64), held != null);
        }
    }

    /** Null: that device is not online at the server. */
    Opening opening(String fp, DeviceKey key) {
        String box = presence.box(fp);
        if (box == null) return null;
        byte[][] eph = Crypto.x25519Pair();
        byte[] boxRaw = Crypto.fromB64url(box);
        byte[] okm = Crypto.hkdf(Crypto.x25519(eph[0], boxRaw), Crypto.concat(eph[1], boxRaw), RelayLink.TUNNEL_INFO, 64);
        String e = Crypto.b64url(eph[1]);
        String es = Crypto.b64url(key.sign(Crypto.utf8("wf-relay-v1|tunnel|" + e + "|" + box)));
        return new Opening(fp, okm, Json.map("t", "open", "to", fp, "e", e, "es", es));
    }

    /** The hello lists these pins but never offers the person's number for lookup. */
    void challenge(RelayLink.Person person) {
        findable = false;
        presence.pin(person.pins());
        told(presence.pinned());
    }

    void update(Map<String, byte[]> pins, boolean findable, Collection<Tunnel> active) {
        boolean left = presence.pin(pins);
        this.findable = findable;
        for (Tunnel tunnel : new ArrayList<>(active)) if (!pins.containsKey(tunnel.peer)) tunnel.close();
        if (up.getAsBoolean()) announce();
        if (left) events.presence(false);
    }

    /** The server hears only what is different from what it was told last; the order says nothing. */
    void announce() {
        List<Object> peers = presence.pinned();
        if (findable == toldFindable && toldPeers.equals(new HashSet<>(peers))) return;
        told(peers);
        send.accept(Json.map("t", "update", "peers", peers, "findable", findable));
    }

    private void told(List<Object> peers) { toldPeers = new HashSet<>(peers); toldFindable = findable; }

    /** A tunnel to this device: only from one it pins, whose own key signed the opener's key for this box, and within the places there are. */
    boolean taken(Map<String, Object> frame, RelayLink.Person person, byte[][] box, String boxPub) {
        String from = Json.str(frame, "from"), e = Json.str(frame, "e"), es = Json.str(frame, "es");
        long tid = Json.num(frame, "tid", -1);
        byte[] pub = presence.pinnedKey(from);
        if (tid < 0 || pub == null || e == null || es == null || e.length() > 64 || es.length() > 128 || usedKeys.contains(e) || !up.getAsBoolean()) return false;
        inbound.removeIf(Tunnel::isClosed);
        int same = 0;
        for (Tunnel tunnel : inbound) if (tunnel.peer.equals(from)) same++;
        if (same >= MAX_INCOMING_PER_PEER || inbound.size() >= MAX_INCOMING) return false;
        byte[] okm;
        try {
            byte[] eph = Crypto.fromB64url(e);
            if (eph.length != 32 || !Crypto.verify(pub, Crypto.utf8("wf-relay-v1|tunnel|" + e + "|" + boxPub), Crypto.fromB64url(es))) return false;
            okm = Crypto.hkdf(Crypto.x25519(box[0], eph), Crypto.concat(eph, box[1]), RelayLink.TUNNEL_INFO, 64);
        } catch (IllegalArgumentException noKey) { return false; }
        if (usedKeys.size() >= USED_KEYS) usedKeys.clear();
        usedKeys.add(e);
        Tunnel tunnel = tunnels.open((int) tid, from, java.util.Arrays.copyOfRange(okm, 32, 64), java.util.Arrays.copyOfRange(okm, 0, 32), false);
        if (tunnel == null) return false; // the link ended meanwhile
        inbound.add(tunnel);
        person.incoming(tunnel);
        return true;
    }
}
