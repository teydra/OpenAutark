// Only pin announcements and discoverability. Introductions and data use RtcMeet.
package com.teydralab.autark.android.relay;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

final class RelayPeers {
    private final Presence presence;
    private final RelayLink.Events events;
    private final BooleanSupplier up;
    private final Consumer<Map<String, Object>> send;
    private boolean findable;
    private Set<Object> toldPeers = new HashSet<>();
    private boolean toldFindable;

    RelayPeers(Presence presence, RelayLink.Events events, BooleanSupplier up, Consumer<Map<String, Object>> send) {
        this.presence = presence;
        this.events = events;
        this.up = up;
        this.send = send;
    }

    /** The hello lists these pins but never offers the person's number for lookup. */
    void challenge(RelayLink.Person person) {
        findable = false;
        presence.pin(person.pins());
        told(presence.pinned());
    }

    void update(Map<String, byte[]> pins, boolean findable) {
        boolean left = presence.pin(pins);
        this.findable = findable;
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

    boolean findable() { return findable; }
}
