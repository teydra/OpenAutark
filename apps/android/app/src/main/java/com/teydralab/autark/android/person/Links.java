// The lines from this phone to the person's other devices, one per device, as the desktop's runtime/person/links.ts: whom it
// opens one to and when, which one stays when both sides opened one at the same moment, when it tries again, and who gets in
// from outside. Every line begins with the handshake of the paired devices (relay/PeerChannel), with the person's key of
// this phone. A device that is out ends them after its last word on each standing line (`end`). The line to
// a device that left by itself stands until that one closes it: only so it hears for sure that its leaving is known here (`reachNow`).
//
// Owns: the open lines, the rests between two tries, and how much each side may ask of this phone.
// Never: how a device is reached (the ways), what is said on a line (Line), who is in (the record), or waits for anything:
// all of it runs on the one thread of My ID, and whatever takes time answers there.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DeviceKey;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PeerChannel;
import com.teydralab.autark.android.relay.Pipe;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.Function;

public final class Links {
    static final long FIRST_MS = 2_000;
    static final long LONGEST_MS = 60_000;
    /** The same for a phone that left: whom it still has to tell may be off for weeks. */
    static final long LONGEST_LEFT_MS = 3_600_000;
    /** Two lines within this time were opened at the same moment. */
    static final long SAME_MOMENT_MS = 10_000;
    /** How old the answer to "whom do I know" may be for those who dial here. */
    private static final long SEEN_MS = 1_000;
    /** So many new places of one device wake it at once, and one more every PLACE_MS. */
    static final int PLACES = 3;
    static final int PLACE_MS = 60_000;
    /** A frame of this size costs as much as one more message. */
    static final int HEAVY = 512 * 1024;
    /** The time for a handshake. */
    static final long SHAKE_MS = 10_000;
    /** So long a line with the last word on it waits for the other side to close it. */
    static final long LAST_MS = 10_000;
    /** The name every device of My ID shows in the handshake; the key says who it is. */
    private static final String ID = "my-id";
    /** This phone's own turn among those of the devices. */
    private static final String OWN = "";

    /** A way to a device. */
    public interface Way {
        /** False: the device cannot be reached this way now. Otherwise `then` hears the open pipe once, or null when it did not open. */
        boolean open(String fp, Consumer<Pipe> then);
        /** Whether there is anybody to reach. A standing line with a device that left does not count. */
        default void needed(boolean hasPeers) {}
    }

    private static final class Open {
        final Line line;
        final Whom.Pin pin;
        final boolean mine;
        final long at;
        /** The other device left by itself, and its line stands no longer than this timer. */
        Object ends;
        final Runnable probe;
        Open(Line line, Whom.Pin pin, boolean mine, long at, Runnable probe) { this.line = line; this.pin = pin; this.mine = mine; this.at = at; this.probe = probe; }
    }

    /** `out`: whether the device was out when the rest began. A removal ends the rest, because the device has to hear it. */
    private static final class Rest {
        final Object timer;
        final boolean out;
        Rest(Object timer, boolean out) { this.timer = timer; this.out = out; }
    }

    private final Line.Deps deps;
    private final Timers timers;
    private final List<Way> ways;
    private final Runnable others;
    private final Map<String, Open> lines = new LinkedHashMap<>();
    private final Set<String> trying = new HashSet<>();
    /** Not standing lines yet: nobody may finish opening one after the turns stop. */
    private final Set<PeerChannel> handshakes = new HashSet<>();
    private final Map<String, Rest> rests = new HashMap<>();
    /** How long the last rest before a try was; a line that stands ends the count. */
    private final Map<String, Long> waited = new HashMap<>();
    /** How many new places each device may still tell. */
    private final Map<String, Patience.Account> moves = new HashMap<>();
    private final Patience patience;
    private final Knocks knocks;
    private final Turns turns;
    /** What waits for its turn already and need not wait twice: lines, and OWN. */
    private final Set<Object> due = new HashSet<>();
    private Whom seen;
    private long seenAt;
    private Object next;
    private boolean stopped;
    /** Called once when the last line is gone (`end`). */
    private Runnable done;

    /** `ways` in the order they are tried; `others`: this phone keeps in touch with other devices from now on. */
    public Links(Line.Deps deps, Timers timers, List<Way> ways, Runnable others) {
        this.deps = deps;
        this.timers = timers;
        this.ways = ways;
        this.others = others;
        patience = new Patience(deps.clock);
        knocks = new Knocks(deps.clock);
        turns = new Turns(timers, deps.clock);
    }

    /** Whom this phone keeps in touch with, those that are in first; read anew. Last those that left by themselves and still have a
     *  line, as far as there is room; after the end whoever still has one. The meeting server cuts the way to everybody else. */
    public List<Whom.Pin> pins() {
        Whom whom = stopped ? null : look();
        List<Whom.Pin> all = new ArrayList<>();
        if (whom != null) all.addAll(whom.pins);
        for (Open open : lines.values()) if (whom == null || all.size() < Whom.MOST && whom.left.contains(open.pin.pub)) all.add(open.pin);
        return all;
    }

    /** The fingerprints of those it would open a line with, for whoever asks often: up to SEEN_MS old. */
    public List<String> known() {
        List<String> all = new ArrayList<>();
        if (!stopped) for (Whom.Pin pin : whom().pins) all.add(pin.fp);
        return all;
    }

    public boolean online(String key) { return lines.containsKey(key); }
    /** The line that stands to this device now, or null. A new line is another object. */
    Line line(String key) { Open open = lines.get(key); return open == null ? null : open.line; }

    /** Opens what is missing and ends what has no reason any more. */
    public void reach() {
        seen = null;
        once(OWN, OWN, () -> {
            try { reachNow(); } catch (RuntimeException notNow) { timers.set(this::reach, FIRST_MS); } // the record cannot be read at the moment
        });
    }

    /** The list is another one now: everybody hears it, and one that is out by it hears that. */
    public void tell() {
        seen = null;
        for (Map.Entry<String, Open> open : new ArrayList<>(lines.entrySet())) tell(open.getKey(), open.getValue().line);
        reach();
    }

    /** The phone slept or its network changed: a line may be dead without a word. One that is ends now and is dialled anew, not at the next tap. */
    void probe() { for (Open open : new ArrayList<>(lines.values())) open.probe.run(); }

    /** Something may have changed on the way to a device: nobody waits out a rest. */
    public void wake() {
        rested();
        waited.clear();
        reach();
    }

    /** That device stands at a new place: what `wake` does for all, for it alone and as often as its account goes. When that is empty the
     *  place is kept all the same, and the next try uses it. */
    public void found(String fp) {
        if (stopped) return;
        String key = null;
        try {
            for (Whom.Pin pin : whom().pins) if (pin.fp.equals(fp)) key = pin.pub;
        } catch (RuntimeException notNow) { reach(); return; } // the record cannot be read at the moment
        if (key == null) return;
        Patience.Account places = moves.get(key);
        if (places == null) moves.put(key, places = new Patience.Account(deps.clock, PLACES, PLACE_MS));
        if (places.left(1) > 0) {
            if (!lines.containsKey(key) && !trying.contains(key) && !due.contains(OWN)) rest(key);
            return;
        }
        places.spend(1);
        Rest rest = rests.remove(key);
        if (rest != null) timers.clear(rest.timer);
        waited.remove(key);
        reach();
    }

    /** A pipe to that device is ready, made from here: this phone opens the line, whoever's turn it is. */
    void made(String fp) {
        if (stopped) return;
        try {
            for (Whom.Pin pin : whom().pins) {
                if (!pin.fp.equals(fp) || lines.containsKey(pin.pub) || trying.contains(pin.pub) || patience.left(pin.pub, out(pin.pub)) > 0) continue;
                Rest rest = rests.remove(pin.pub);
                if (rest != null) timers.clear(rest.timer);
                open(pin);
                return;
            }
        } catch (RuntimeException notNow) { reach(); } // the record cannot be read at the moment
    }

    /** Whether a new device at this address may ask to join now: it counts as one more line from there. */
    boolean takeAsk(String address) { return !stopped && knocks.take(address); }

    /** A device opened a line to this one; `from`: its address in the own network, or Knocks.MEETING. `proven` hears once whether it proved a key this one knows. */
    public void answer(Pipe pipe, String from, Consumer<Boolean> proven) {
        try {
            if (stopped || !knocks.take(from)) { pipe.close(); proven.accept(false); return; }
            Weighed weighed = new Weighed(pipe);
            DeviceKey self = self();
            shake(then -> PeerChannel.answer(weighed, self, ID, this::trusts, then), channel -> {
                try { keep(channel, weighed, false); } finally { proven.accept(true); }
            }, () -> proven.accept(false));
        } catch (RuntimeException notNow) { // the record cannot be read at the moment
            pipe.close();
            proven.accept(false);
        }
    }

    private boolean trusts(byte[] pub) {
        String key = Crypto.b64url(pub);
        return pin(key) != null && patience.left(key, out(key)) == 0;
    }

    /**
     * No more turns. Each device that is still in and has a line may hear the last word about this removal once.
     * The other side closes its line. `done` comes when no line is left, after LAST_MS at the latest.
     */
    public void end(Look look, Runnable done) {
        if (stopped) return;
        silent();
        Taking.Notice notice = look.is == Look.Is.OUT && look.me != null && look.list != null ? Taking.noticeFor(look.list, look.me) : null;
        Set<String> peers = notice == null ? null : look.list.standing().in;
        for (Open open : new ArrayList<>(lines.values())) {
            Line line = open.line;
            if (line.last) continue;
            if (notice != null && peers.contains(line.peer)) line.removed(notice.removal);
            else line.close();
        }
        this.done = done;
        next = timers.set(() -> { for (Open open : new ArrayList<>(lines.values())) open.line.close(); }, LAST_MS);
        ended();
    }

    public void stop() {
        silent();
        done = null;
        List<Open> all = new ArrayList<>(lines.values());
        lines.clear();
        for (Open open : all) open.line.close();
    }

    private void silent() {
        stopped = true;
        turns.stop();
        for (PeerChannel channel : new ArrayList<>(handshakes)) channel.close();
        rested();
        if (next != null) timers.clear(next);
        next = null;
    }

    private void ended() {
        Runnable then = done;
        if (then == null || !lines.isEmpty()) return;
        silent();
        done = null;
        then.run();
    }

    private Whom look() {
        long now = deps.clock.getAsLong();
        Whom whom = Whom.of(deps.store.look(), deps.notes.read(), now);
        seen = whom;
        seenAt = now;
        return whom;
    }

    private Whom whom() { return seen != null && Math.abs(deps.clock.getAsLong() - seenAt) < SEEN_MS ? seen : look(); }

    private Whom.Pin pin(String key) {
        for (Whom.Pin pin : whom().pins) if (pin.pub.equals(key)) return pin;
        return null;
    }

    /** Out by this phone's list as it is now. */
    private boolean out(String key) { return !whom().there.contains(key); }

    /** Of two lines opened at the same moment the one of the device with the smaller fingerprint stays. */
    private boolean first(String fp) { return whom().fp.compareTo(fp) < 0; }

    /** When it is that device's turn. What waits already is not added again: it looks at how things are when it comes to it. */
    private void once(String key, Object what, Runnable work) {
        if (stopped || !due.add(what)) return;
        turns.add(key, () -> { due.remove(what); work.run(); });
    }

    /** A line on which it fails ends, and the next one begins with the whole list; the others hear it all the same. */
    private void tell(String key, Line line) {
        once(key, line, () -> {
            Open open = lines.get(key);
            if (open == null || open.line != line) return;
            try { line.tell(); } catch (RuntimeException failed) { line.close(); }
        });
    }

    private void needed(Whom whom) {
        for (Way way : ways) way.needed(!whom.pins.isEmpty());
    }

    /** A removal receipt changes the pins without changing the list. Leave other lines and their rests alone. */
    private void removalHeard() {
        seen = null;
        if (stopped) return;
        try { needed(look()); } catch (RuntimeException notNow) { /* the next reach reads the record again */ }
    }

    private void reachNow() {
        Whom whom = look();
        if (next != null) timers.clear(next);
        next = whom.next == 0 ? null : timers.set(() -> { next = null; others.run(); reach(); }, Math.max(FIRST_MS, whom.next - deps.clock.getAsLong()));
        Set<String> wanted = new HashSet<>();
        for (Whom.Pin pin : whom.pins) wanted.add(pin.pub);
        for (Open open : new ArrayList<>(lines.values())) {
            if (wanted.contains(open.pin.pub)) continue;
            if (!whom.left.contains(open.pin.pub)) open.line.close();
            else if (open.ends == null) open.ends = timers.set(open.line::close, LAST_MS);
        }
        for (Iterator<Map.Entry<String, Rest>> all = rests.entrySet().iterator(); all.hasNext();) {
            Map.Entry<String, Rest> rest = all.next();
            if (wanted.contains(rest.getKey()) && rest.getValue().out == out(rest.getKey())) continue;
            timers.clear(rest.getValue().timer);
            all.remove();
        }
        for (Whom.Pin pin : whom.pins) {
            if (lines.containsKey(pin.pub) || trying.contains(pin.pub) || rests.containsKey(pin.pub)) continue;
            boolean may = patience.left(pin.pub, out(pin.pub)) == 0;
            if (may && (first(pin.fp) || waited.containsKey(pin.pub))) open(pin); else rest(pin.pub); // the other one opens it, unless it cannot
        }
        needed(whom);
    }

    private void rested() {
        for (Rest rest : rests.values()) timers.clear(rest.timer);
        rests.clear();
    }

    private DeviceKey self() { return keyOf(whom().me, deps.speaker); }

    /** This phone's key of My ID, for a handshake or the meeting server; it stays where the speaker keeps it. */
    static DeviceKey keyOf(String me, Speaker speaker) { return keyOf(me, speaker, Speaker.As.NOW); }

    /** The same for the key this phone wants to join with (NEXT). */
    static DeviceKey keyOf(String me, Speaker speaker, Speaker.As as) {
        byte[] pub = Crypto.fromB64url(me);
        return new DeviceKey() {
            @Override public byte[] pub() { return pub; }
            @Override public byte[] sign(byte[] data) { return Crypto.fromB64url(speaker.sign(data, as)); }
            @Override public byte[] pairRoot(byte[] theirs) { return speaker.pairRoot(theirs, as); }
        };
    }

    private void open(Whom.Pin pin) {
        trying.add(pin.pub);
        next(pin, 0, false);
    }

    /** One way after the other; `tried`: at least one of them was there. */
    private void next(Whom.Pin pin, int at, boolean tried) {
        if (stopped || lines.containsKey(pin.pub)) { trying.remove(pin.pub); return; } // it came by itself meanwhile
        if (at == ways.size()) {
            trying.remove(pin.pub);
            if (tried && !lines.containsKey(pin.pub)) rest(pin.pub); // no way at all: the way itself says when there is one
            return;
        }
        Runnable failed = () -> next(pin, at + 1, true);
        boolean there = ways.get(at).open(pin.fp, pipe -> { if (pipe == null) failed.run(); else dial(pin, pipe, failed); });
        if (!there) next(pin, at + 1, tried);
    }

    private void dial(Whom.Pin pin, Pipe pipe, Runnable failed) {
        if (stopped) { trying.remove(pin.pub); pipe.close(); return; }
        Weighed weighed = new Weighed(pipe);
        try {
            DeviceKey self = self();
            shake(then -> PeerChannel.dial(weighed, self, ID, Crypto.fromB64url(pin.pub), then), channel -> {
                try { keep(channel, weighed, true); } catch (RuntimeException notNow) { channel.close(); } finally { trying.remove(pin.pub); }
                if (!lines.containsKey(pin.pub)) rest(pin.pub);
            }, failed);
        } catch (RuntimeException notNow) { // the record cannot be read at the moment
            pipe.close();
            failed.run();
        }
    }

    /** The handshake within its time: the channel's end is the one place where a failed one is heard. */
    private void shake(Function<PeerChannel.Done, PeerChannel> begin, Consumer<PeerChannel> open, Runnable failed) {
        class Opening implements PeerChannel.Done {
            PeerChannel channel;
            Object timer;
            boolean over;
            void ends() {
                over = true;
                handshakes.remove(channel);
                if (timer != null) timers.clear(timer);
            }
            @Override public void open(PeerChannel ready) { ends(); open.accept(ready); }
            @Override public void failed() { ends(); failed.run(); }
        }
        Opening opening = new Opening();
        opening.channel = begin.apply(opening);
        if (opening.over) return; // the pipe answered at once
        handshakes.add(opening.channel);
        opening.timer = timers.set(opening.channel::close, SHAKE_MS);
    }

    private void rest(String key) {
        if (stopped || rests.containsKey(key)) return;
        boolean out, leaves;
        try { out = out(key); leaves = whom().leaves; } catch (RuntimeException notNow) { timers.set(this::reach, FIRST_MS); return; } // the record cannot be read at the moment
        long before = waited.containsKey(key) ? waited.get(key) : FIRST_MS / 2;
        long ms = Math.min(leaves ? LONGEST_LEFT_MS : LONGEST_MS, before * 2);
        waited.put(key, ms);
        rests.put(key, new Rest(timers.set(() -> { rests.remove(key); reach(); }, Math.max(ms, patience.left(key, out))), out));
    }

    private void keep(PeerChannel channel, Weighed pipe, boolean mine) {
        String key = Crypto.b64url(channel.peer());
        Whom.Pin pin = pin(key);
        Patience.Purse purse = new Patience.Purse() {
            @Override public boolean may() { return patience.may(key, out(key)); }
            @Override public boolean spend(Patience.Cost cost) { return patience.spend(key, out(key), cost); }
        };
        if (stopped || pin == null || !purse.spend(Patience.OPENING)) { channel.close(); return; }
        long now = deps.clock.getAsLong();
        Open old = lines.get(key);
        if (old != null && old.mine != mine && Math.abs(now - old.at) < SAME_MOMENT_MS && old.mine == first(pin.fp)) { channel.close(); return; } // both sides keep the same one of the two
        Line line = new Line(key, new Line.Channel() {
            @Override public void send(Map<String, Object> message) { channel.send(message); }
            @Override public void close() { channel.close(); }
        }, deps, purse, work -> turns.add(key, work), this::removalHeard);
        Open open = new Open(line, pin, mine, now, channel::probe);
        pipe.weigh = length -> { if (length >= HEAVY && !purse.spend(new Patience.Cost(length / HEAVY, 0, null))) line.close(); };
        lines.put(key, open);
        waited.remove(key);
        if (old != null) old.line.close();
        channel.listen(new PeerChannel.Listener() {
            @Override public void message(Map<String, Object> message) { line.gets(message); }
            @Override public void other(String text) {
                Object value;
                try { value = Json.parse(text); } catch (IllegalArgumentException noJson) { line.close(); return; }
                line.gets(value);
            }
            @Override public void closed() {
                if (open.ends != null) timers.clear(open.ends);
                if (lines.get(key) != open) return;
                lines.remove(key);
                rest(key);
                if ((line.last || open.ends != null) && !stopped) others.run(); // a device that left was one of the pins until now
                deps.around.noted();
                ended();
            }
        });
        deps.around.noted();
        tell(key, line);
    }

    /** A pipe whose frames cost by their size, whatever is in them. */
    private static final class Weighed implements Pipe, Pipe.Listener {
        interface Weigh { void frame(int length); }

        private final Pipe pipe;
        private Pipe.Listener listener;
        Weigh weigh;

        Weighed(Pipe pipe) { this.pipe = pipe; }

        @Override public void listen(Pipe.Listener listener) { this.listener = listener; pipe.listen(this); }
        @Override public boolean isClosed() { return pipe.isClosed(); }
        @Override public void sendText(String text) { pipe.sendText(text); }
        @Override public void sendBinary(byte[] data) { pipe.sendBinary(data); }
        @Override public void close() { pipe.close(); }
        @Override public void close(int code) { pipe.close(code); }
        @Override public boolean direct() { return pipe.direct(); }
        @Override public void probe() { pipe.probe(); }
        @Override public void checkAlive() { pipe.checkAlive(); }

        @Override public void message(byte[] data, boolean text) {
            if (weigh != null) weigh.frame(data.length);
            if (!pipe.isClosed()) listener.message(data, text);
        }

        @Override public boolean takes(long bytes) { return listener.takes(bytes); }
        @Override public void closed() { listener.closed(); }
    }
}
