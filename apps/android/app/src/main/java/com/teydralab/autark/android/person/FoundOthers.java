// Owns: what My ID has from the public relays (29.12.2026): the person's other devices are followed there under this phone's key of My ID,
// one it does not know yet may show there who let it in, and a pipe made there is a way of Links. Two ways: `made` hands over a pipe that is
// ready, `waits` holds the meeting server back while a pair that knows the relays still has its time there (relay/Found).
// All on My ID's one thread; what a relay's thread says is put there first.
// Never: the handshake or the list itself (Links, Line, Taking), and no knocking of its own: Links tries every minute, the relays must not.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Found;
import com.teydralab.autark.android.relay.Pipe;
import com.teydralab.autark.android.relay.Texts;
import com.teydralab.autark.android.relay.find.Rows;
import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

final class FoundOthers implements Found.Side {
    /** What a device may show of its way into the list (the design's word `row`). */
    private static final int MOST_ROWS = 20;
    /** How often a held try looks whether the relays' time is over. */
    private static final long LOOK_MS = 1_000;

    private final Parts parts;
    private final Speaker speaker;
    private final Links links;
    private final Timers timers;
    private final Runnable changed;
    private final Found found;
    /** Tries of Links that wait for the relays, by fingerprint. */
    private final Map<String, Consumer<Pipe>> held = new HashMap<>();
    /** Every device the list ever named, for the relays' thread: none of them is a stranger, also not one that was removed. */
    private volatile Set<String> ever = Collections.emptySet();
    private boolean closed;

    /** `door`: this phone is in the list, so a device it does not know may show its rows. `changed`: the list is another one by them. */
    FoundOthers(Parts parts, Speaker speaker, Links links, Timers timers, String me, boolean door, Runnable changed) {
        this.parts = parts;
        this.speaker = speaker;
        this.links = links;
        this.timers = timers;
        this.changed = changed;
        found = Found.of(Links.keyOf(me, speaker), door, this);
    }

    /** False: this process has no relays. */
    boolean there() { return found != null; }

    /** Messages for friends' devices go this way too; before the first follow(). Null: this process has no relays. */
    FriendPost post(File folder, FriendPost.To to) { return found == null ? null : new FriendTexts(new Texts(folder), found, timers, to); }

    /** The devices as Links has them now, and which of them have a line. */
    void follow() {
        if (closed || found == null) return;
        Look look = parts.store.look();
        if (look.list != null) ever = look.list.standing().ever;
        List<Map<String, Object>> rows = rows();
        List<Found.Peer> peers = new ArrayList<>();
        List<Whom.Pin> pins = links.pins();
        // Here the smaller number offers, whatever kind of device it is: the list says none, and a card that only one of the two has would make both offer.
        for (Whom.Pin pin : pins) peers.add(new Found.Peer(pin.pub, null, rows, null));
        found.follow(peers);
        for (Whom.Pin pin : pins) found.linked(pin.fp, links.online(pin.pub));
    }

    /** The steps that let this phone in, for a device that has not heard of it; null: it is the first one, which everybody knows. */
    private List<Map<String, Object>> rows() {
        List<Entry> way;
        try { way = speaker.way(); } catch (RuntimeException notNow) { return null; }
        List<Map<String, Object>> rows = new ArrayList<>();
        if (way != null) for (Entry entry : way) if (entry.kind == Entry.Kind.ADD) rows.add(entry.map());
        if (rows.isEmpty()) return null;
        return rows.size() <= MOST_ROWS ? rows : new ArrayList<>(rows.subList(rows.size() - MOST_ROWS, rows.size()));
    }

    // ------------------------------------------------------------------ as ways of Links

    /** The pipe that is ready for this device. */
    boolean made(String fp, Consumer<Pipe> then) {
        Pipe pipe = closed || found == null ? null : found.take(fp);
        if (pipe == null) return false;
        then.accept(pipe);
        return true;
    }

    /** False: the meeting server need not wait. Otherwise the pipe, or null once the relays had their time. */
    boolean waits(String fp, Consumer<Pipe> then) {
        if (made(fp, then)) return true; // it got ready while another way was tried
        if (closed || found == null || found.server(fp)) return false;
        held.put(fp, then);
        look(fp, then);
        return true;
    }

    private void look(String fp, Consumer<Pipe> then) {
        timers.set(() -> {
            if (held.get(fp) != then) return;
            Pipe pipe = closed ? null : found.take(fp);
            if (pipe == null && !closed && !online(fp) && !found.server(fp)) { look(fp, then); return; }
            held.remove(fp);
            then.accept(pipe);
        }, LOOK_MS);
    }

    private boolean online(String fp) {
        for (Whom.Pin pin : links.pins()) if (pin.fp.equals(fp)) return links.online(pin.pub);
        return true; // nobody to reach any more
    }

    void close() {
        closed = true;
        held.clear(); // Links ends first, so nobody waits for them
        if (found != null) found.close();
    }

    // ------------------------------------------------------------------ what the relays bring

    @Override public void ready(String fp) {
        timers.set(() -> {
            if (closed) return;
            Consumer<Pipe> then = held.get(fp);
            if (then == null) { links.made(fp); return; }
            Pipe pipe = found.take(fp);
            if (pipe == null) return;
            held.remove(fp);
            then.accept(pipe);
        }, 0);
    }

    @Override public void came(String fp, Pipe pipe) {
        if (timers.set(() -> { if (closed) pipe.close(); else links.answer(pipe, Knocks.MEETING, proven -> {}); }, 0) == null) pipe.close();
    }

    /** The list, a removal too, goes over the line itself: a device that was taken out stays among the pins until it knows. */
    @Override public void word(String fp, Map<String, Object> word, Runnable stored) { stored.run(); }

    @Override public boolean knows(String key) { return ever.contains(key); }

    /** Whether they name this list at all, before any signature of a stranger's is checked. */
    private static boolean ours(DeviceList list, List<Object> rows) {
        Object first = rows.isEmpty() ? null : rows.get(0);
        return first instanceof Map && list.standing().root.equals(((Map<?, ?>) first).get("root"));
    }

    @Override public void row(String key, List<Object> rows, Runnable stored) {
        timers.set(() -> {
            if (closed) return;
            try {
                Look look = parts.store.look();
                if (look.is != Look.Is.IN || !ours(look.list, rows) || Rows.own(look.list, key, rows).no != null) return;
                Taking.Given given = speaker.meet(key, rows);
                if (given == null || given.list == null) return;
            } catch (RuntimeException notNow) { return; } // it shows them again
            stored.run();
            changed.run();
        }, 0);
    }
}
