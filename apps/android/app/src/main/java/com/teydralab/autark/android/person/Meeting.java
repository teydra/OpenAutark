// The person's own connection to the meeting server, as the desktop's runtime/person/meeting.ts and the part of rendezvous/
// relay-client.ts that connects again. It stands beside the companies' connections, with the person's key alone (relay/RelayLink over a
// Pipe). On each new connection the phone asks for its number again (TakeNumber) and lets itself be found once the server said yes to
// `have`. The devices of the list meet over it: introductions let Links dial directly when local discovery fails.
// Owns: when it connects and asks again, whom it wants to meet, what the page says while there is no number. Never: who is trusted (Links
// asks the list at every handshake), a number, digit or key in a log, a company's server, name or certificate. On My ID's one thread.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.phoneuse.Again;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DeviceKey;
import com.teydralab.autark.android.relay.DirectPipe;
import com.teydralab.autark.android.relay.Pipe;
import com.teydralab.autark.android.relay.RelayLink;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;
import java.util.function.Consumer;
import java.util.function.DoubleSupplier;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

final class Meeting implements Links.Way {
    /** So long an answer about the number, and one about a tunnel, may take. */
    static final long NUMBER_MS = 20_000;
    static final long OPEN_MS = 32_000;
    /** A try to connect that comes to no end counts as failed; a connection on which the server does not take this phone in ends as a silent one does. */
    static final long DIAL_MS = 40_000;
    static final long READY_MS = 65_000;
    /** So often it is looked whether the connection still says anything. */
    static final long LOOK_MS = 30_000;

    /** The meeting server: one try to reach it, and one word on My ID's thread – an open pipe nobody listens to yet, or null. */
    interface Server { void dial(Consumer<Pipe> then); }

    interface Around {
        List<Whom.Pin> pins();
        /** A device of the list came to the server, or left it. */
        void presence();
        /** A tunnel somebody opened to this phone; who it is, its handshake says. */
        void incoming(Pipe tunnel);
        /** A new device asks to join. */
        void ask(ServerTalks.Knock knock);
        /** The server had no place left for one. */
        void full();
        /** New devices find this phone by its number now, or not any more. */
        void reached(boolean at);
        /** Another My ID was begun because somebody else has this number: everything begins anew. */
        void other();
        /** `waits` is another one now. */
        void changed();
    }

    private final Server server;
    private final Speaker speaker;
    private final Supplier<Look> look;
    private final Timers timers;
    private final DoubleSupplier random;
    private final Around around;
    private final TakeNumber number;
    private final ServerFinds finds;
    /** The box key stays the same over all connections. */
    private final byte[][] box;
    private RelayLink link;
    /** Counts the tries to connect: what an older one still says is not heard any more. */
    private int dial;
    private int tries;
    private int refs;
    private boolean connected;
    /** Counts how often the connection came and went: an answer from before says nothing about now. */
    private int round;
    private boolean asking;
    private boolean have;
    /** The server knows an older list than this phone, because the record could not be read just then. */
    private boolean stale;
    private String waits = View.OFFLINE;
    private boolean stopped;
    /** The end of the try under way, the next try, the next question about the number, the next look at the line. */
    private Object late;
    private Object again;
    private Object asks;
    private Object looks;

    Meeting(Server server, PersonStore store, Speaker speaker, Notes notes, LongSupplier clock, Timers timers, DoubleSupplier random, byte[][] box, Around around) {
        this.server = server;
        this.speaker = speaker;
        this.look = store::look;
        this.timers = timers;
        this.random = random;
        this.box = box;
        this.around = around;
        this.number = new TakeNumber(store, speaker, notes, clock, this::says);
        this.finds = new ServerFinds(() -> connected ? link : null, timers, new ServerTalks.Ear() {
            @Override public void ask(ServerTalks.Knock knock) { around.ask(knock); }
            @Override public void full() { around.full(); }
        });
    }

    /** The server at `url`, dialled on a thread of `io`. */
    static Server over(String url, Timers timers, Executor io) {
        return then -> io.execute(() -> {
            DirectPipe pipe = null;
            try { pipe = DirectPipe.server(url); } catch (IOException | RuntimeException nobody) { /* null says it */ }
            DirectPipe came = pipe;
            Apart.offer(timers, came, () -> then.accept(came == null ? null : new Apart(came, timers, io, () -> {})));
        });
    }

    void start() {
        looks();
        connect();
    }

    /** Why there is no number to show; null: the server knows this phone under it. */
    String waits() { return waits; }

    /** The app came to the front, the phone woke or changed its network: a line that is dead is noticed now, a rest is over. */
    void wake() {
        if (stopped) return;
        if (link != null) link.probe();
        else if (again != null) { timers.clear(again); connect(); }
    }

    /** Whom this phone wants to meet has changed. */
    void refresh() {
        if (stopped || link == null) return;
        Map<String, byte[]> pins;
        try { pins = pins(); } catch (RuntimeException notNow) { stale = true; return; } // the record cannot be read at the moment
        stale = false;
        link.peers(pins, have);
    }

    /** The pair this phone signed for its sessions here; the own network uses the same one. */
    byte[][] box() { return box; }

    /** Who answers for a number now. */
    void find(String number, JoinFinds.Answer then) { finds.find(number, then); }

    @Override public boolean open(String fp, Consumer<Pipe> then) {
        RelayLink now = link;
        if (now == null || !now.isUp() || !now.online(fp)) return false;
        CompletableFuture<Map<String, Object>> asked;
        try { asked = now.open(fp, raw -> then.accept(finds.wrap(raw))); } catch (RuntimeException notNow) { return false; } // the key does not sign at the moment
        if (asked != null) ends(asked, OPEN_MS);
        return true;
    }

    void stop() {
        if (stopped) return;
        stopped = true;
        round++;
        dial++;
        for (Object timer : new Object[] { late, again, asks, looks }) timers.clear(timer);
        RelayLink old = link;
        link = null;
        finds.dropped();
        if (old != null) old.close();
    }

    // ------------------------------------------------------------------ the connection

    private void looks() {
        looks = timers.set(() -> {
            looks();
            if (stale) refresh();
            if (link != null) link.checkAlive();
        }, LOOK_MS);
    }

    private void connect() {
        again = null;
        int one = ++dial;
        late = timers.set(() -> failed(one), DIAL_MS);
        server.dial(pipe -> {
            if (one != dial) { if (pipe != null) pipe.close(); return; }
            timers.clear(late);
            if (pipe == null) { failed(one); return; }
            late = timers.set(() -> { if (link != null) link.close(); else failed(one); }, READY_MS);
            try { link = new RelayLink(key(), box, pipe, new Now(one)); }
            catch (RuntimeException notNow) { pipe.close(); failed(one); } // the record cannot be read, or the key does not sign
        });
    }

    private DeviceKey key() { return Links.keyOf(look.get().me, speaker); }

    /** The try or the connection `one` is over: another after a rest that grows, not to the same second on every phone. */
    private void failed(int one) {
        if (one != dial) return;
        dial++;
        link = null;
        timers.clear(late);
        moved(false);
        finds.dropped();
        again = timers.set(this::connect, Math.round(Again.againIn(++tries, Again.LINK) * (0.8 + 0.4 * random.getAsDouble())));
    }

    private Map<String, byte[]> pins() {
        Map<String, byte[]> out = new LinkedHashMap<>();
        for (Whom.Pin pin : around.pins()) out.put(pin.fp, Crypto.fromB64url(pin.pub));
        return out;
    }

    /** What the connection `one` asks and says. */
    private final class Now implements RelayLink.Person {
        private final int one;
        Now(int one) { this.one = one; }
        private boolean old() { return one != dial; }

        @Override public Map<String, byte[]> pins() { return Meeting.this.pins(); }
        @Override public int ref() { return ++refs; }
        @Override public void ready() {
            if (old()) return;
            timers.clear(late);
            tries = 0;
            moved(true);
        }
        @Override public void presence(boolean online) { if (!old()) around.presence(); }
        @Override public void incoming(Pipe tunnel) { if (old()) tunnel.close(); else around.incoming(tunnel); }
        @Override public boolean post(Runnable work) { return timers.set(work, 0) != null; }
        @Override public void joinFull() { if (!old()) around.full(); }
        @Override public void introduced(Pipe raw, String fp, String src) {
            if (old()) raw.close(); else finds.incoming(raw, fp, src, box, this::incoming);
        }
        @Override public void down(String reason) { failed(one); }
    }

    // ------------------------------------------------------------------ the number

    private void moved(boolean up) {
        if (up == connected) return;
        connected = up;
        round++;
        timers.clear(asks);
        around.reached(false); // on a new connection too, until the server has taken the number there
        if (up) { ask(); return; }
        have = false;
        say(View.OFFLINE);
    }

    private void say(String next) {
        if (Objects.equals(next, waits)) return;
        waits = next;
        around.changed();
    }

    /** One round at a time; one that ends on another connection than it began on is asked again there. */
    private void ask() {
        if (asking) return;
        asking = true;
        int began = round;
        number.round(took -> {
            asking = false;
            if (stopped) return;
            if (took.is == TakeNumber.Is.OTHER) { around.other(); return; }
            if (began != round) { if (connected) ask(); return; }
            if (took.is == TakeNumber.Is.NONE) return;
            if (took.is == TakeNumber.Is.HAVE) {
                have = true;
                around.reached(true);
                refresh();
                say(null);
                return;
            }
            asks = timers.set(this::ask, took.ms);
            say(took.is == TakeNumber.Is.OFFLINE ? View.OFFLINE : View.SOON);
        });
    }

    private void says(String command, Map<String, Object> person, Consumer<TakeNumber.Reply> answer) {
        if (link == null) { answer.accept(null); return; }
        CompletableFuture<Map<String, Object>> asked = link.number(command, person);
        ends(asked, NUMBER_MS);
        asked.whenComplete((reply, error) -> answer.accept(error != null ? null : TakeNumber.Reply.in(reply)));
    }

    /** An answer that does not come in time counts as none. */
    private void ends(CompletableFuture<Map<String, Object>> asked, long ms) {
        if (asked.isDone()) return;
        Object timer = timers.set(() -> asked.cancel(false), ms);
        asked.whenComplete((reply, error) -> timers.clear(timer));
    }
}
