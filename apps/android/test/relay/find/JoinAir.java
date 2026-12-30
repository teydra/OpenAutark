// The public relays of with-pc-company.mjs (29.12.2026): small ones in this process, and the app's own Pairing on them.
// Owns: putting the two together for a test of another package. Never: a check, or a way to pair.
package com.teydralab.autark.android.relay.find;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;

public final class JoinAir {
    private static final class Real implements Due.Time {
        @Override public long elapsed() { return System.nanoTime() / 1_000_000; }
        @Override public long wall() { return System.currentTimeMillis(); }
        @Override public long real(long ms) { return ms; }
    }

    public final Pairing pairing;
    private final SmallRelays relays;

    public JoinAir() throws IOException {
        relays = new SmallRelays(8, new Real());
        Due due = new Due(new Real());
        Clock clock = new Clock(due, relays.hosts(), host -> System.currentTimeMillis());
        pairing = new Pairing(due, clock, new Lines(due, clock, relays.hosts(), relays::url));
    }

    /** Where the PC reaches each of them. */
    public Map<String, Object> hosts() {
        Map<String, Object> out = new LinkedHashMap<>();
        for (String host : relays.hosts()) out.put(host, relays.url(host));
        return out;
    }
}
