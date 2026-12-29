// Owns: the one place of this process on the public relays (29.12.2026): their list, the lines to them, the clock, which pairs
// have heard each other there before, a Finder for each device key of this phone and the one door for pairing by number, QR code
// or join code. Made when the first one asks; without a list of relays (host tests, a build without the file) there is none, and
// everything goes as before.
// Never: which devices a key knows or what a found pipe is for (Found and its owners), or Android (CrashReport hands that in).
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.relay.find.Clock;
import com.teydralab.autark.android.relay.find.Due;
import com.teydralab.autark.android.relay.find.Finder;
import com.teydralab.autark.android.relay.find.Lines;
import com.teydralab.autark.android.relay.find.Pairing;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArraySet;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;

public final class Finding {
    /** Which pairs have heard each other on the relays, kept over a restart. A pair is a short hash, no key. */
    public interface Memory {
        boolean has(String pair);
        void add(String pair);
        /** Keeps the number of a run that begins now, and gives those of the last three minutes: a relay may play back what they said. */
        default Collection<String> runs(String run) { return Collections.emptyList(); }
    }

    private static Supplier<Finding> maker;
    private static volatile Finding made;

    /** What makes it when the first one asks; null: there is none from now on. */
    public static synchronized void use(Supplier<Finding> how) {
        Finding before = made;
        made = null;
        maker = how;
        if (before != null) before.due.stop();
    }

    private static volatile Consumer<Consumer<Finder.Passage>> passages;

    /** Who asks the company of this phone for a PC that passes on (FindSetup, over the phone's link to its PC). */
    public static void passages(Consumer<Consumer<Finder.Passage>> ask) { passages = ask; }

    static void passage(Consumer<Finder.Passage> then) {
        Consumer<Consumer<Finder.Passage>> ask = passages;
        if (ask == null) then.accept(null);
        else ask.accept(then);
    }

    /** Null: this process has no relays. */
    static synchronized Finding here() {
        if (made == null && maker != null) {
            try { made = maker.get(); } catch (RuntimeException none) { /* below */ }
            if (made == null) maker = null; // a file that is missing now is missing the next time too
        }
        return made;
    }

    final Due.Time time;
    final Memory memory;
    private final Due due;
    private final Clock clock;
    private final Lines lines;
    private final Pairing pairing;
    private final Set<Found> all = new CopyOnWriteArraySet<>();

    /** `hosts`: the relays; `url`: a relay's address by its host; `date`: what a host's HTTPS answer says the time is, or null. */
    public Finding(List<String> hosts, Function<String, String> url, Function<String, Long> date, Due.Time time, Memory memory) {
        if (hosts.isEmpty()) throw new IllegalArgumentException("No relays.");
        this.time = time;
        this.memory = memory;
        due = new Due(time);
        clock = new Clock(due, hosts, date);
        lines = new Lines(due, clock, hosts, url);
        pairing = new Pairing(due, clock, lines);
    }

    /** The door for pairing with a device this phone does not know yet. Null: this process has no relays. */
    public static Pairing pairing() {
        Finding here = here();
        return here == null ? null : here.pairing;
    }

    /** `door`: a device this key does not know may show its rows. */
    Finder finder(Found found, DeviceKey key, boolean door) {
        all.add(found);
        Finder finder = new Finder(due, clock, lines, key.pub(), key::pairRoot, found.app, door);
        finder.ran(memory::runs);
        return finder;
    }

    /** Milliseconds since 1970 as the relays have them; on the finder's thread. */
    long wall() { return clock.wall(); }

    /** On the finder's thread. */
    void post(Runnable work) { due.post(work); }

    void gone(Found found) { all.remove(found); }

    /** The phone is on another network, or lost the one it had. */
    public static void moved() {
        Finding here = made;
        if (here == null) return;
        here.due.post(here.lines::moved);
        for (Found found : here.all) found.moved();
    }

    /** From time to time while the phone sleeps (KeepAlive): what was due meanwhile runs, and a line that died in sleep is made again. */
    public static void beat() {
        Finding here = made;
        if (here != null) here.due.post(here.lines::check);
    }

    /** The Date of this host's HTTPS answer in milliseconds since 1970, or null. */
    public static Long date(String host) {
        HttpURLConnection asked = null;
        try {
            asked = (HttpURLConnection) new URL("https://" + host + "/").openConnection();
            asked.setRequestMethod("HEAD");
            asked.setInstanceFollowRedirects(false);
            asked.setConnectTimeout(5_000);
            asked.setReadTimeout(5_000);
            asked.getResponseCode();
            long at = asked.getDate();
            return at > 0 ? at : null;
        } catch (IOException | RuntimeException none) {
            return null;
        } finally {
            if (asked != null) asked.disconnect();
        }
    }
}
