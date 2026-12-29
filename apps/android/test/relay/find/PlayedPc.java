// A PC on small relays for the tests outside this package (29.12.2026): FindTest's PC with a key and an answer the test gives it, and
// the relays with their fast time.
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Finding;
import java.io.IOException;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;

public final class PlayedPc implements AutoCloseable {
    /** Relays, their time and what a phone on them remembers. */
    public static final class World implements AutoCloseable {
        final FindTest.Fast time;
        final SmallRelays relays;
        public final Set<String> remembers = ConcurrentHashMap.newKeySet();
        /** The phone's: every pair counts as one that found each other before. */
        public volatile boolean knowsAll;

        public World(int speed) throws IOException {
            time = new FindTest.Fast(speed);
            relays = new SmallRelays(12, time);
        }

        public Finding finding() {
            return new Finding(relays.hosts(), relays::url, host -> time.wall(), time, new Finding.Memory() {
                @Override public boolean has(String pair) { return knowsAll || remembers.contains(pair); }
                @Override public void add(String pair) { remembers.add(pair); }
                @Override public Collection<String> runs(String run) { return Collections.emptyList(); }
            });
        }

        @Override public void close() throws IOException { relays.close(); }
    }

    private final FindTest.Pc pc;

    public PlayedPc(World world, byte[] seed, byte[] phone, Function<String, String> answers) {
        pc = new FindTest.Pc(world.time, world.relays.hosts(), world.relays::url, phone, seed);
        pc.answers = answers;
    }

    public void address(String address) { pc.address = address; }
    public void deaf(boolean deaf) { pc.deaf = deaf; }
    /** A word in its pieces. */
    public void say(Map<String, Object> word) { for (Map<String, Object> each : Messages.cut(Crypto.utf8(Strict.write(word)), Words.doc())) pc.say(each); }
    public List<String> got() { return pc.got; }
    @Override public void close() { pc.close(); }
}
