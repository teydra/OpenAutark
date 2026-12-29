package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DeviceKey;
import com.teydralab.autark.android.relay.DirectPipe;
import com.teydralab.autark.android.relay.Finding;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PeerChannel;
import com.teydralab.autark.android.relay.Pipe;
import com.teydralab.autark.android.relay.find.Due;
import java.io.IOException;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Supplier;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.PersonLineTest.cast;
import static com.teydralab.autark.android.person.PersonLineTest.entries;
import static com.teydralab.autark.android.person.PersonLineTest.known;
import static com.teydralab.autark.android.person.PersonLineTest.number;
import static com.teydralab.autark.android.person.PersonLineTest.pub;
import static com.teydralab.autark.android.person.PersonLineTest.rows;
import static com.teydralab.autark.android.person.PersonLineTest.seed;
import static com.teydralab.autark.android.person.PersonLineTest.text;

/** The own network: the group `near` of person-line-v1.json, which the PC's own code wrote, and the real sockets, on addresses of this machine alone. */
public final class PersonNearTest {
    static final List<Runnable> ENDS = new ArrayList<>();

    private static String fp(String name) { return Whom.fingerprintOf(pub(name)); }

    public static void main(String[] args) throws Exception {
        PersonLineTest.read();
        PersonLineTest.all("near", rows(PersonLineTest.file, "near"), PersonNearTest::near);
        List<Map<String, Object>> own = new ArrayList<>();
        Map<String, PersonLineTest.Case> tests = new LinkedHashMap<>();
        tests.put("a place that leads nowhere is forgotten, a newer one stays; while the record cannot be read nothing is", one -> finds());
        tests.put("two devices find each other without any server, exchange their lists, and a removed one hears it", one -> two());
        tests.put("a stranger with a key of its own gets no channel", one -> stranger());
        tests.put("as many lines that prove nothing as there are places, and not one more; one that ends makes room", one -> places());
        tests.put("one address takes at most eight of the places, and its ninth none of another address", one -> each());
        tests.put("a connection that is still asking counts for its address, until its time is over", one -> reading());
        tests.put("a line whose key is proved takes no place, and its end gives none back twice", one -> proved());
        tests.put("a web page, another request and an address from outside open no line", one -> refused());
        tests.put("a socket that asks for /pair goes to the door for pairing, where there is one", one -> pairs());
        tests.put("a request that comes in drops ends after its time", one -> drops());
        tests.put("more connections than there is room for are closed at once", one -> most());
        tests.put("the port of all is taken: it still asks and hears the answers", one -> taken());
        tests.put("the lock for messages to everybody is held while it listens, and no longer", one -> lock());
        tests.put("My ID is busy: only so many messages wait for it", one -> busy());
        tests.put("an answer that comes in drops ends the try", one -> slowAnswer());
        tests.put("what goes out keeps its order, and a close comes behind it", one -> order());
        tests.put("a device that takes nothing holds nobody up and is let go", one -> stuck());
        tests.put("more than fits comes in: the connection ends", one -> flood());
        tests.put("an end that nobody listened to is told once", one -> unheard());
        tests.put("so many new devices ask at once, and not one more; the lines of the person's own devices have their places", one -> ask());
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("sockets", own, one -> {
            try { tests.get(text(one, "name")).run(one); }
            finally { for (Runnable end : ENDS) end.run(); ENDS.clear(); }
        });
        PersonLineTest.ended("person near");
    }

    // ------------------------------------------------------------------ the cases of the PC

    private static final class Still implements Net {
        final List<Object> answers = new ArrayList<>();
        final List<Object> asks = new ArrayList<>();
        Hears hears;
        String dialled;
        /** To be called when the dial leads nowhere. */
        Runnable over;
        @Override public void start(Hears hears) { this.hears = hears; }
        @Override public void ask(byte[] message) { asks.add(says(message, "a port of its own", "192.168.1.255", NearWords.PORT)); }
        @Override public void answer(byte[] message, String address, int port) { answers.add(says(message, "the port of all", address, port)); }
        @Override public void dial(String address, int port, Consumer<Pipe> then, Runnable over) { dialled = "ws://" + address + ":" + port + "/"; this.over = over; }
        @Override public List<String> own() { return Collections.emptyList(); }
        @Override public void look() {}
        @Override public void search(Hears hears) { throw new AssertionError("only a join searches"); }
        @Override public void dial(String address, int port, String path, int most, Consumer<Pipe> then) { throw new AssertionError("only a join asks at a path"); }
        @Override public void stop() {}
        private static Object says(byte[] message, String by, String address, int port) {
            return Json.map("says", new String(message, StandardCharsets.UTF_8), "by", by, "to", Json.map("address", address, "port", (double) port));
        }
    }

    private static void near(Map<String, Object> one) {
        known(one, "name", "guards", "me", "knows", "long", "port", "draws", "events");
        long begin = number(PersonLineTest.file, "begin");
        Time time = new Time(begin);
        Still net = new Still();
        Map<String, String> names = new LinkedHashMap<>();
        for (Object name : (List<?>) one.get("knows")) names.put(fp((String) name), (String) name);
        List<?> draws = (List<?>) one.get("draws");
        int[] drawn = new int[1];
        Map<String, String> places = new HashMap<>();
        List<Object> found = new ArrayList<>();
        Near[] near = new Near[1];
        near[0] = new Near(net, time, () -> time.at, length -> {
            byte[] bytes = Crypto.fromB64url((String) draws.get(drawn[0]++));
            equal(length, bytes.length, "so many bytes are drawn");
            return bytes;
        }, text(one, "long"), fp(text(one, "me")), new NoNumber() {
            @Override public List<String> known() { return new ArrayList<>(names.keySet()); }
            @Override public void incoming(Pipe pipe, String address, Consumer<Boolean> proven) { proven.accept(false); }
            @Override public void found(String fp) {
                check(names.containsKey(fp), "one it keeps in touch with");
                net.dialled = null;
                boolean there = near[0].open(fp, pipe -> {});
                equal(there, net.dialled != null, "a way is a dial");
                if (there && !net.dialled.equals(places.put(fp, net.dialled))) found.add(Json.map("place", net.dialled, "of", names.get(fp)));
            }
        });
        equal(0, net.asks.size(), "it asks nothing before it listens");
        for (Map<String, Object> event : rows(one, "events")) {
            known(event, "at", "start", "refresh", "gets", "base64", "times", "from", "then");
            long at = begin + number(event, "at");
            boolean own = event.get("start") == null && event.get("refresh") == null && event.get("gets") == null && event.get("base64") == null;
            time.until(own ? at : Math.max(time.at, at)); // what a timer does stands in an event of its own
            if (event.get("start") != null) net.hears.listens((int) number(one, "port"));
            if (event.get("refresh") != null) { places.clear(); near[0].refresh(); }
            byte[] bytes = event.get("gets") != null ? Crypto.utf8(text(event, "gets")) : event.get("base64") != null ? Base64.getDecoder().decode(text(event, "base64")) : null;
            for (long times = bytes == null ? 0 : Json.num(event, "times", 1); times > 0; times--) {
                Map<String, Object> from = cast(event.get("from"));
                known(from, "address", "port");
                net.hears.message(bytes, text(from, "address"), (int) number(from, "port"));
            }
            time.settle();
            List<Object> did = new ArrayList<>(net.answers);
            did.addAll(net.asks);
            did.addAll(found);
            net.answers.clear();
            net.asks.clear();
            found.clear();
            equal(Json.write(Json.map("then", event.get("then"))), Json.write(Json.map("then", did)), "at " + (at - begin));
        }
        near[0].stop();
        time.until(time.at + 60_000);
        equal(0, net.asks.size() + net.answers.size(), "it says nothing more after its end");
    }

    private static void finds() {
        Time time = new Time(1_800_000_000_000L);
        Still net = new Still();
        String longForm = String.join("", Collections.nCopies(64, "a"));
        boolean[] silent = { true };
        int[] found = new int[1];
        Near near = new Near(net, time, () -> time.at, Crypto::random, longForm, fp("A"), new NoNumber() {
            @Override public List<String> known() {
                if (silent[0]) throw new IllegalStateException("the record cannot be read");
                return Collections.singletonList(fp("B"));
            }
            @Override public void incoming(Pipe pipe, String address, Consumer<Boolean> proven) { proven.accept(false); }
            @Override public void found(String fp) { equal(fp("B"), fp, "who was heard"); found[0]++; }
        });
        net.hears.listens(5_000);
        Consumer<String> asks = address -> net.hears.message(NearWords.say(false, NearWords.newNonce(Crypto::random), 4_001, longForm, fp("B")), address, NearWords.PORT);
        asks.accept("192.168.1.20");
        check(!near.open(fp("B"), pipe -> {}) && net.answers.isEmpty(), "nobody is known now, and nothing broke");
        silent[0] = false;
        asks.accept("192.168.1.20");
        check(near.open(fp("B"), pipe -> {}), "it asked again, and now there is a way");
        equal("ws://192.168.1.20:4001/", net.dialled, "where it dials");
        Runnable first = net.over;
        asks.accept("192.168.1.21");
        equal(2, found[0], "places found");
        first.run(); // the try at the old place ends after the new one is known
        check(near.open(fp("B"), pipe -> {}), "the new one stays");
        equal("ws://192.168.1.21:4001/", net.dialled, "where it dials now");
        net.over.run();
        check(!near.open(fp("B"), pipe -> {}), "that led nowhere: no way until it is heard again");
        near.stop();
        equal(0, time.waiting(), "nothing waits after the stop");
    }

    // ------------------------------------------------------------------ the real sockets

    /** Addresses of this machine, a port nobody uses, and the ones that count as outside. */
    static final class Here implements LanNet.Where {
        final String own;
        final int port;
        final List<String> all;
        String outside = "";
        Here(String own, int port, String... all) { this.own = own; this.port = port; this.all = Arrays.asList(all); }
        @Override public InetAddress own() { return at(own); }
        @Override public int port() { return port; }
        @Override public boolean takes(String address, int port) { return !address.equals(outside) && LanNet.Where.super.takes(address, port); }
        @Override public Collection<InetAddress> everybody() {
            List<InetAddress> out = new ArrayList<>();
            for (String one : all) out.add(at(one));
            return out;
        }
    }

    private static InetAddress at(String address) {
        try { return InetAddress.getByName(address); } catch (IOException never) { throw new AssertionError(never); }
    }

    static int free() {
        try (DatagramSocket socket = new DatagramSocket(new InetSocketAddress("127.0.0.1", 0))) { return socket.getLocalPort(); }
        catch (IOException none) { throw new AssertionError(none); }
    }

    static void until(BooleanSupplier holds, String what) {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(12);
        while (!holds.getAsBoolean()) {
            if (System.nanoTime() > end) throw new AssertionError("never came: " + what);
            rest(10);
        }
        check(true, what);
    }

    static void rest(long ms) { try { Thread.sleep(ms); } catch (InterruptedException end) { throw new AssertionError(end); } }

    /** Asks My ID's thread. */
    static <T> T on(Loop loop, Supplier<T> what) {
        AtomicReference<T> out = new AtomicReference<>();
        CountDownLatch done = new CountDownLatch(1);
        loop.set(() -> { try { out.set(what.get()); } finally { done.countDown(); } }, 0);
        try { check(done.await(10, TimeUnit.SECONDS), "My ID's thread is free"); } catch (InterruptedException end) { throw new AssertionError(end); }
        return out.get();
    }

    /** A device with everything it needs on its own network. */
    static final class Home implements Line.Around {
        final Phone phone = new Phone();
        final Notes notes = new Notes(phone.disk);
        final Loop loop = new Loop();
        final Links links;
        final Near near;

        Home(String me, List<Entry> list, LanNet.Where where) {
            phone.clock = System.currentTimeMillis();
            PersonLineTest.holds(phone, me, list, phone.clock - Phone.DAY);
            phone.speak();
            Near[] way = new Near[1];
            links = new Links(new Line.Deps(phone.store, phone.speaker, notes, this::now, this), loop, Collections.singletonList((fp, then) -> way[0].open(fp, then)), () -> {});
            near = on(loop, () -> way[0] = new Near(new LanNet(loop, loop.io(), where, () -> {}, () -> {}), loop, this::now, Crypto::random, PersonProof.longOf(phone.root()), fp(me), new NoNumber() {
                @Override public List<String> known() { return links.known(); }
                @Override public void incoming(Pipe pipe, String address, Consumer<Boolean> proven) { links.answer(pipe, address, proven); }
                @Override public void found(String fp) { links.found(fp); }
            }));
            ENDS.add(() -> { on(loop, () -> { near.stop(); links.stop(); return true; }); loop.stop(); });
        }

        private long now() { return phone.clock = System.currentTimeMillis(); }
        boolean online(String name) { return on(loop, () -> links.online(pub(name))); }
        String in() { return on(loop, () -> new TreeSet<>(phone.store.look().list.standing().in).toString()); }
        @Override public Notes.Card card() { return new Notes.Card("My own device", "pc"); }
        @Override public void changed() { if (phone.is() == Look.Is.OUT) loop.set(() -> links.end(phone.store.look(), () -> {}), 0); else links.tell(); }
        @Override public void noted() {}
    }

    private static void two() {
        int port = free();
        Home office = new Home("A", entries(Arrays.asList(0.0, 1.0, 2.0)), new Here("127.0.0.2", port, "127.0.0.2", "127.0.0.3"));
        until(() -> on(office.loop, office.near::port) > 0, "the first one listens");
        Home laptop = new Home("B", entries(Arrays.asList(0.0, 1.0)), new Here("127.0.0.3", port, "127.0.0.2", "127.0.0.3"));
        check(!office.in().equals(laptop.in()), "the two lists differ");
        until(() -> office.online("B") && laptop.online("A"), "a line on both sides");
        until(() -> office.in().equals(laptop.in()), "the newer list came over");
        on(office.loop, () -> { office.phone.speaker.remove(pub("B"), Collections.emptyList(), Collections.emptyList()); office.links.tell(); return true; });
        until(() -> on(laptop.loop, laptop.phone::is) == Look.Is.OUT, "the removed one hears it");
        until(() -> on(office.loop, () -> office.notes.read().told.containsKey(pub("B"))), "and the other one hears that it knows");
        until(() -> !office.online("B") && !laptop.online("A"), "the line is gone");
    }

    private static void stranger() throws Exception {
        Home office = new Home("A", entries(Arrays.asList(0.0, 1.0)), new Here("127.0.0.2", free()));
        until(() -> on(office.loop, office.near::port) > 0, "it listens");
        String url = "ws://127.0.0.2:" + on(office.loop, office.near::port) + "/";
        for (String who : new String[] { "X", "B" }) { // the second one is known: the first is not refused for another reason
            CountDownLatch done = new CountDownLatch(1);
            AtomicReference<PeerChannel> channel = new AtomicReference<>();
            DirectPipe pipe = DirectPipe.dial(url, 2_000, 2_000);
            PeerChannel.dial(pipe, DeviceKey.of(seed(who)), "my-id", Crypto.fromB64url(pub("A")), new PeerChannel.Done() {
                @Override public void open(PeerChannel open) { channel.set(open); done.countDown(); }
                @Override public void failed() { done.countDown(); }
            });
            check(done.await(8, TimeUnit.SECONDS), "it comes to an end");
            equal(who.equals("B"), channel.get() != null, "a channel for " + who);
            pipe.close();
        }
    }

    /** Only the sockets: every line that comes is kept, and the test says when one proved its key. */
    static final class Door implements Net.Hears {
        final Loop loop = new Loop();
        final LanNet net;
        final Here where;
        final List<Pipe> lines = new CopyOnWriteArrayList<>();
        final List<Consumer<Boolean>> proven = new CopyOnWriteArrayList<>();
        final AtomicInteger ended = new AtomicInteger();
        final AtomicInteger messages = new AtomicInteger();
        final AtomicInteger locks = new AtomicInteger();
        /** The first line with which a new device may ask, and the addresses of those for whom there was no place. */
        volatile String path;
        final List<String> full = new CopyOnWriteArrayList<>();
        volatile int port;

        Door() {
            where = new Here("127.0.0.2", free(), "127.0.0.2");
            net = new LanNet(loop, loop.io(), where, () -> locks.set(1), () -> locks.set(0));
            net.start(this);
            ENDS.add(() -> { net.stop(); loop.stop(); });
            until(() -> port > 0, "it listens");
        }
        @Override public void listens(int port) { this.port = port; }
        @Override public void message(byte[] data, String address, int port) { messages.incrementAndGet(); }
        @Override public void incoming(Pipe pipe, String address, Consumer<Boolean> knows) {
            asked(pipe, address);
            proven.add(knows);
        }
        @Override public boolean asks(String target) { return target.equals(path); }
        @Override public boolean takes(String address) { return true; }
        @Override public void full(String address) { full.add(address); }
        @Override public void asked(Pipe pipe, String address) {
            pipe.listen(new Pipe.Listener() {
                @Override public void message(byte[] data, boolean text) {}
                @Override public void closed() { ended.incrementAndGet(); }
            });
            lines.add(pipe);
        }
        DirectPipe dial() throws IOException {
            DirectPipe pipe = DirectPipe.dial("ws://127.0.0.2:" + port + "/", 3_000, 3_000);
            pipe.listen(new Pipe.Listener() {
                @Override public void message(byte[] data, boolean text) {}
                @Override public void closed() {}
            });
            ENDS.add(pipe::close);
            return pipe;
        }
        boolean opens() { try { dial(); return true; } catch (IOException no) { return false; } }
        Socket line(String from) throws IOException { return PersonNearTest.line(from, port); }
        /** A connection that sends this and hears what comes back until its end; null: it was ended without a word. */
        String says(String request, String from) throws IOException {
            try (Socket socket = new Socket()) {
                socket.bind(new InetSocketAddress(from, 0));
                socket.connect(new InetSocketAddress("127.0.0.2", port), 3_000);
                socket.setSoTimeout(3_000);
                socket.getOutputStream().write(request.getBytes(StandardCharsets.US_ASCII));
                byte[] room = new byte[1_024];
                int length = socket.getInputStream().read(room);
                return length < 0 ? null : new String(room, 0, length, StandardCharsets.US_ASCII);
            } catch (java.net.SocketTimeoutException still) { return "still open"; }
            catch (java.net.SocketException reset) { return null; }
        }
    }

    /** The end of a line that says nothing, from this address to the port on 127.0.0.2; null: there was no place for it. */
    static Socket line(String from, int port) throws IOException { return line(from, port, ASKS); }
    private static Socket line(String from, int port, String asks) throws IOException {
        Socket socket = new Socket();
        ENDS.add(() -> { try { socket.close(); } catch (IOException gone) { /* closed */ } });
        try {
            socket.bind(new InetSocketAddress(from, 0));
            socket.connect(new InetSocketAddress("127.0.0.2", port), 3_000);
            socket.setSoTimeout(3_000);
            socket.getOutputStream().write((asks + "\r\n").getBytes(StandardCharsets.US_ASCII));
            byte[] room = new byte[1_024];
            int length = socket.getInputStream().read(room);
            if (length > 0 && new String(room, 0, length, StandardCharsets.US_ASCII).startsWith("HTTP/1.1 101")) return socket;
        } catch (java.net.SocketException reset) { /* no place */ }
        socket.close();
        return null;
    }

    /** As many addresses as it takes to fill every place. */
    private static String street(int i) { return "127.0.0." + (10 + i / LanNet.EACH_OPEN); }

    private static void places() throws Exception {
        Door door = new Door();
        List<Socket> silent = new ArrayList<>();
        for (int i = 0; i < LanNet.MAX_OPEN; i++) silent.add(door.line(street(i)));
        check(!silent.contains(null), "as many as there are places");
        check(door.line("127.0.0.30") == null, "the next one gets no answer");
        silent.get(0).close();
        until(() -> door.ended.get() == 1, "one is gone");
        check(door.line("127.0.0.30") != null, "and makes room");
        check(door.line("127.0.0.31") == null, "for one");
        until(() -> door.lines.size() == LanNet.MAX_OPEN + 1, "so many came as far as a handshake");
        on(door.loop, () -> { door.proven.get(1).accept(false); return true; });
        check(door.line("127.0.0.31") == null, "refused, but it is still there");
        on(door.loop, () -> { door.lines.get(1).close(); return true; });
        until(() -> door.ended.get() == 2, "refused");
        check(door.line("127.0.0.31") != null, "a refused one makes room when it is closed");
        check(door.line("127.0.0.32") == null, "and only once");
    }

    private static void each() throws Exception {
        Door door = new Door();
        List<Socket> mine = new ArrayList<>();
        for (int i = 0; i < LanNet.EACH_OPEN; i++) mine.add(door.line("127.0.0.10"));
        check(!mine.contains(null), "eight from one address");
        check(door.line("127.0.0.10") == null, "the ninth from there gets no answer");
        for (int i = 0; i < LanNet.EACH_OPEN; i++) check(door.line("127.0.0.11") != null, "another address has its own: " + (i + 1));
        mine.get(0).close();
        until(() -> door.ended.get() == 1, "one is gone");
        check(door.line("127.0.0.10") != null, "and makes room");
        check(door.line("127.0.0.10") == null, "for one");
        on(door.loop, () -> { door.proven.get(1).accept(true); return true; });
        check(door.line("127.0.0.10") != null, "one that proved its key counts no more");
        check(door.line("127.0.0.10") == null, "and makes room for one");
        on(door.loop, () -> { door.lines.get(1).close(); return true; });
        until(() -> door.ended.get() == 2, "it ends");
        check(door.line("127.0.0.10") == null, "and its end gives none back twice");
    }

    private static void ask() throws Exception {
        Door door = new Door();
        door.path = "/ask?n=one";
        String asks = ASKS.replace("GET /", "GET " + door.path), other = ASKS.replace("GET /", "GET /ask?n=two");
        List<Socket> held = new ArrayList<>();
        for (int i = 0; i < LanNet.MAX_NEW; i++) held.add(line("127.0.0." + (10 + i), door.port, asks));
        check(!held.contains(null), "as many as there are places for new devices");
        equal(0, door.full.size(), "nobody was sent away");
        check(line("127.0.0.30", door.port, asks) == null, "the next one gets no answer");
        until(() -> door.full.size() == 1, "the phone hears of it");
        equal("127.0.0.30", door.full.get(0), "from where it was");
        check(line("127.0.0.31", door.port, other) == null, "a first line that may not ask gets no answer");
        check(door.line("127.0.0.32") != null, "a device of the person has its place");
        equal(1, door.full.size(), "who may not ask was not sent away from a place");
        held.get(0).close();
        until(() -> door.ended.get() == 1, "one is gone");
        check(line("127.0.0.30", door.port, asks) != null, "and makes room");
        check(line("127.0.0.33", door.port, asks) == null, "for one");
    }

    private static void reading() throws Exception {
        Door door = new Door();
        List<Socket> silent = new ArrayList<>();
        try {
            for (int i = 0; i < LanNet.EACH_OPEN; i++) silent.add(connects("127.0.0.10", door.port));
            check(door.line("127.0.0.10") == null, "eight that say nothing yet, and no ninth");
            check(door.line("127.0.0.11") != null, "another address has its own");
            until(() -> { try { return door.line("127.0.0.10") != null; } catch (IOException no) { return false; } }, "their time is over: there is room again");
        } finally { for (Socket one : silent) one.close(); }
    }

    /** Connected, and nothing said. */
    private static Socket connects(String from, int port) throws IOException {
        Socket socket = new Socket();
        socket.bind(new InetSocketAddress(from, 0));
        socket.connect(new InetSocketAddress("127.0.0.2", port), 3_000);
        return socket;
    }

    private static void proved() throws Exception {
        Door door = new Door();
        List<DirectPipe> dialled = new ArrayList<>();
        for (int i = 0; i < 40; i++) {
            dialled.add(door.dial());
            int came = i + 1;
            until(() -> door.lines.size() == came, "line " + came);
            on(door.loop, () -> { door.proven.get(came - 1).accept(true); return true; });
        }
        for (int i = 0; i < 8; i++) dialled.get(i).close();
        until(() -> door.ended.get() == 8, "eight ended");
        for (int i = 0; i < LanNet.MAX_OPEN; i++) check(door.line(street(i)) != null, "place " + (i + 1));
        check(door.line("127.0.0.30") == null, "and not one more than there are");
    }

    static final String ASKS = "GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n";

    private static void refused() throws Exception {
        Door door = new Door();
        check(door.says(ASKS + "\r\n", "127.0.0.1").startsWith("HTTP/1.1 101"), "a device");
        equal(null, door.says(ASKS + "Origin: http://127.0.0.2\r\n\r\n", "127.0.0.1"), "a web page");
        equal(null, door.says(ASKS + "origin:null\r\n\r\n", "127.0.0.1"), "a web page without a name");
        check(door.says("GET / HTTP/1.1\r\nHost: x\r\n\r\n", "127.0.0.1").startsWith("HTTP/1.1 404"), "no WebSocket");
        check(door.says(ASKS.replace("GET", "POST") + "\r\n", "127.0.0.1").startsWith("HTTP/1.1 404"), "another kind of request");
        equal(null, door.says("GET / HTTP/1.1\r\nX: " + String.join("", Collections.nCopies(17 * 1024, "x")), "127.0.0.1"), "a request without an end");
        door.where.outside = "127.0.0.5";
        equal(null, door.says(ASKS + "\r\n", "127.0.0.5"), "an address from outside");
        until(() -> door.lines.size() == 1, "one line in all");
    }

    private static void pairs() throws Exception {
        Door door = new Door();
        String asks = ASKS.replace("GET /", "GET /pair");
        equal(null, door.says(asks + "\r\n", "127.0.0.1"), "a phone without relays has no door for pairing");
        Finding.use(() -> new Finding(Collections.singletonList("none.test"), host -> "ws://127.0.0.1:1", host -> null, new Due.Time() {
            @Override public long elapsed() { return System.nanoTime() / 1_000_000; }
            @Override public long wall() { return System.currentTimeMillis(); }
            @Override public long real(long ms) { return ms; }
        }, new Finding.Memory() {
            @Override public boolean has(String pair) { return false; }
            @Override public void add(String pair) {}
        }));
        try {
            List<Socket> held = new ArrayList<>();
            for (Socket one; held.size() < LanNet.EACH_OPEN && (one = line("127.0.0.10", door.port, asks)) != null;) held.add(one);
            check(held.size() > 0, "it goes to the door for pairing");
            check(line("127.0.0.10", door.port, asks) == null, "and one address has only so many");
            equal(null, door.says(asks + "Origin: http://127.0.0.2\r\n\r\n", "127.0.0.11"), "a web page");
            equal(0, door.lines.size(), "My ID hears of none");
            for (Socket one : held) one.close();
            until(() -> { try { return line("127.0.0.10", door.port, asks) != null; } catch (IOException no) { return false; } }, "their end makes room again");
        } finally { Finding.use(null); }
    }

    private static void drops() throws Exception {
        Door door = new Door();
        try (Socket socket = new Socket("127.0.0.2", door.port)) {
            socket.setSoTimeout(1);
            long begin = System.nanoTime();
            boolean open = true;
            for (int i = 0; open && i < 100; i++) {
                try {
                    socket.getOutputStream().write('G');
                    rest(100);
                    if (socket.getInputStream().read() < 0) open = false;
                } catch (java.net.SocketTimeoutException still) { /* goes on */
                } catch (IOException gone) { open = false; }
            }
            long ms = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - begin);
            check(!open && ms >= LanNet.HEAD_MS - 500 && ms < LanNet.HEAD_MS + 3_000, "it ended after " + ms);
        }
    }

    private static void most() throws Exception {
        Door door = new Door();
        List<Socket> all = new ArrayList<>();
        try {
            for (int i = 0; i < LanNet.MOST; i++) all.add(connects(street(i), door.port));
            rest(300);
            equal(null, door.says(ASKS + "\r\n", "127.0.0.40"), "one more");
            for (Socket one : all) one.close();
            all.clear();
            until(() -> door.opens(), "they are gone: there is room again");
        } finally { for (Socket one : all) one.close(); }
    }

    private static void taken() throws Exception {
        try (DatagramSocket other = new DatagramSocket(null)) {
            other.bind(new InetSocketAddress("127.0.0.2", 0));
            other.setSoTimeout(3_000);
            List<String> heard = new CopyOnWriteArrayList<>();
            Loop loop = new Loop();
            LanNet net = new LanNet(loop, loop.io(), new Here("127.0.0.2", other.getLocalPort(), "127.0.0.2"), () -> {}, () -> {});
            ENDS.add(() -> { net.stop(); loop.stop(); });
            int[] port = new int[1];
            net.start(new Net.Hears() {
                @Override public void listens(int at) { port[0] = at; }
                @Override public void message(byte[] data, String address, int from) { heard.add(new String(data, StandardCharsets.UTF_8)); }
                @Override public void incoming(Pipe pipe, String address, Consumer<Boolean> proven) {}
            });
            until(() -> on(loop, () -> port[0]) > 0, "it listens for lines all the same");
            net.ask(Crypto.utf8("question"));
            java.net.DatagramPacket packet = new java.net.DatagramPacket(new byte[600], 600);
            other.receive(packet);
            equal("question", new String(packet.getData(), 0, packet.getLength(), StandardCharsets.UTF_8), "what it asked");
            other.send(new java.net.DatagramPacket(Crypto.utf8("answer"), 6, packet.getSocketAddress()));
            until(() -> heard.contains("answer"), "the answer came to the port it asked from");
        }
    }

    private static void lock() {
        Door door = new Door();
        equal(1, door.locks.get(), "held");
        door.net.stop();
        equal(0, door.locks.get(), "given back");
    }

    private static void busy() throws Exception {
        Door door = new Door();
        CountDownLatch goes = new CountDownLatch(1);
        door.loop.set(() -> { try { goes.await(); } catch (InterruptedException end) { /* over */ } }, 0);
        try (DatagramSocket socket = new DatagramSocket(new InetSocketAddress("127.0.0.3", 0))) {
            for (int i = 0; i < 4 * LanNet.WAITING; i++) {
                socket.send(new java.net.DatagramPacket(new byte[] { 1 }, 1, at("127.0.0.2"), door.where.port));
                if (i % 20 == 0) rest(10); // so that none is lost on the way
            }
            rest(500);
            goes.countDown();
            until(() -> door.messages.get() == LanNet.WAITING, "those that waited");
            rest(200);
            equal(LanNet.WAITING, door.messages.get(), "messages of " + 4 * LanNet.WAITING);
            socket.send(new java.net.DatagramPacket(new byte[] { 1 }, 1, at("127.0.0.2"), door.where.port));
            until(() -> door.messages.get() == LanNet.WAITING + 1, "and the next one is heard again");
        } finally { goes.countDown(); }
    }

    private static void slowAnswer() throws Exception {
        Door door = new Door();
        try (java.net.ServerSocket slow = new java.net.ServerSocket(0, 1, at("127.0.0.3"))) {
            Thread drips = new Thread(() -> {
                try (Socket socket = slow.accept()) {
                    for (int i = 0; i < 200; i++) { socket.getOutputStream().write('H'); rest(100); }
                } catch (IOException gone) { /* it was let go */ }
            });
            drips.setDaemon(true);
            drips.start();
            AtomicInteger over = new AtomicInteger();
            AtomicInteger none = new AtomicInteger();
            long begin = System.nanoTime();
            on(door.loop, () -> { door.net.dial("127.0.0.3", slow.getLocalPort(), pipe -> { if (pipe == null) none.incrementAndGet(); }, over::incrementAndGet); return true; });
            until(() -> none.get() == 1, "the try is over");
            long ms = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - begin);
            check(ms >= 2 * LanNet.DIAL_MS - 200, "it had its time: " + ms);
            equal(1, over.get(), "and the place leads nowhere");
        }
    }

    // ------------------------------------------------------------------ between a socket and My ID's thread

    /** A socket whose other end the test holds. */
    private static final class Held implements Pipe {
        final List<String> out = new CopyOnWriteArrayList<>();
        final CountDownLatch goes = new CountDownLatch(1);
        volatile boolean waits;
        volatile boolean closed;
        volatile Listener listener;
        @Override public void listen(Listener listener) { this.listener = listener; }
        @Override public boolean isClosed() { return closed; }
        @Override public void sendText(String text) { sendBinary(Crypto.utf8(text)); }
        @Override public void sendBinary(byte[] data) {
            if (waits) try { goes.await(); } catch (InterruptedException end) { return; }
            if (!closed) out.add(data.length > 20 ? "large" : new String(data, StandardCharsets.UTF_8));
        }
        @Override public void close() { close(1000); }
        @Override public void close(int code) {
            if (closed) return;
            closed = true;
            out.add("closed " + code);
            goes.countDown();
            if (listener != null) listener.closed();
        }
    }

    private static final class Border {
        final Loop loop = new Loop();
        final Held held = new Held();
        final AtomicInteger gone = new AtomicInteger();
        final AtomicInteger closed = new AtomicInteger();
        final AtomicInteger came = new AtomicInteger();
        final Apart apart = new Apart(held, loop, loop.io(), gone::incrementAndGet);
        Border() { ENDS.add(loop::stop); }
        void listens() {
            on(loop, () -> {
                apart.listen(new Pipe.Listener() {
                    @Override public void message(byte[] data, boolean text) { came.incrementAndGet(); }
                    @Override public void closed() { closed.incrementAndGet(); }
                });
                return true;
            });
        }
        void over(int heard) {
            until(() -> gone.get() == 1, "it is over");
            rest(50);
            equal(1, gone.get(), "told once that it is over");
            equal(heard, closed.get(), "told whoever listened");
        }
    }

    private static void order() {
        Border one = new Border();
        one.listens();
        on(one.loop, () -> {
            for (int i = 0; i < 200; i++) if (i % 2 == 0) one.apart.sendText("" + i); else one.apart.sendBinary(Crypto.utf8("" + i));
            one.apart.close(4003);
            one.apart.sendText("too late");
            return true;
        });
        one.over(1);
        List<String> wanted = new ArrayList<>();
        for (int i = 0; i < 200; i++) wanted.add("" + i);
        wanted.add("closed 4003");
        equal(wanted.toString(), one.held.out.toString(), "what went out");
    }

    private static void stuck() {
        Border one = new Border();
        one.held.waits = true;
        one.listens();
        on(one.loop, () -> { for (int i = 0; i < 3; i++) one.apart.sendBinary(new byte[6 * 1024 * 1024]); return true; });
        on(one.loop, () -> { check(one.apart.isClosed(), "more than may wait: it is let go"); return true; });
        long begin = System.nanoTime();
        one.over(1);
        long ms = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - begin);
        check(ms > Apart.CLOSE_MS - 1_500, "what is under way still had its time: " + ms);
        check(one.held.out.contains("closed 1000"), "and then it is closed");
    }

    private static void flood() {
        Border one = new Border();
        one.listens();
        CountDownLatch holds = new CountDownLatch(1);
        one.loop.set(() -> { try { holds.await(); } catch (InterruptedException end) { /* over */ } }, 0); // My ID is busy
        for (int i = 0; i < Apart.MOST; i++) one.held.listener.message(new byte[1], false);
        check(!one.held.closed, "so many may wait");
        one.held.listener.message(new byte[1], false);
        check(one.held.closed, "one more ends it");
        holds.countDown();
        one.over(1);
        equal(Apart.MOST, one.came.get(), "what came before is heard");
        Border large = new Border();
        large.listens();
        CountDownLatch still = new CountDownLatch(1);
        large.loop.set(() -> { try { still.await(); } catch (InterruptedException end) { /* over */ } }, 0);
        large.held.listener.message(new byte[Apart.ROOM], false);
        check(!large.held.closed, "so much may wait");
        large.held.listener.message(new byte[1], false);
        check(large.held.closed, "a byte more ends it");
        still.countDown();
        large.over(1);
    }

    private static void unheard() {
        Border closes = new Border();
        on(closes.loop, () -> { closes.apart.close(); return true; });
        closes.over(0);
        Border ended = new Border();
        ended.held.closed = true;
        ended.listens();
        ended.over(1);
        Border silent = new Border();
        silent.listens();
        silent.held.close();
        silent.held.listener.message(new byte[1], false);
        silent.over(1);
        equal(0, silent.came.get(), "nothing is heard behind the end");
    }
}
