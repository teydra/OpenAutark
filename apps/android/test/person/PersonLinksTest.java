package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DeviceKey;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PeerChannel;
import com.teydralab.autark.android.relay.Pipe;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;

import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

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

/** The lines between a person's devices, with the real handshake: the group `dial` of person-line-v1.json, which the PC's own code wrote, and what stands in no file. */
public final class PersonLinksTest {
    /** A device with its lines. The shared cases supply a way; the other tests reach a single peer. */
    static final class Device implements Line.Around {
        final Phone phone = new Phone();
        final Notes notes = new Notes(phone.disk);
        final Time time;
        final Links links;
        /** What its own way does with a dial; null: there is no way. */
        Consumer<Consumer<Pipe>> way;
        String reaches;
        /** Called instead of telling the others, when this device is out. */
        Runnable gone;
        int noted;
        /** How often the meeting server had to hear that this device keeps in touch with others now. */
        int others;

        Device(Time time, String me, List<Entry> list) { this(time, me, list, null); }

        Device(Time time, String me, List<Entry> list, Links.Way route) {
            this.time = time;
            PersonLineTest.holds(phone, me, list, time.at - Phone.DAY);
            phone.clock = time.at;
            time.moves = time.moves.andThen(now -> phone.clock = now);
            phone.speak();
            if (route == null) route = this::open;
            links = new Links(new Line.Deps(phone.store, phone.speaker, notes, () -> phone.clock, this),
                    time, Collections.singletonList(route), () -> others++);
        }

        private boolean open(String fp, Consumer<Pipe> then) {
            if (way == null || !fp.equals(reaches)) return false;
            way.accept(then);
            return true;
        }

        @Override public Notes.Card card() { return new Notes.Card("My own device", "pc"); }
        @Override public void changed() { if (gone != null && phone.is() == Look.Is.OUT) gone.run(); else links.tell(); }
        @Override public void noted() { noted++; }
    }

    private static String fp(String name) { return Whom.fingerprintOf(pub(name)); }

    public static void main(String[] args) throws Exception {
        PersonLineTest.read();
        PersonLineTest.all("dial", rows(PersonLineTest.file, "dial"), PersonLinksTest::dial);
        List<Map<String, Object>> own = new ArrayList<>();
        Map<String, PersonLineTest.Case> tests = new LinkedHashMap<>();
        tests.put("a stranger who knows everything but a key hears not one message", one -> stranger());
        tests.put("a signature that is not the key's own is refused", one -> wrongSignature());
        tests.put("another device answers for the one that was dialled: it hears no proof", one -> another());
        tests.put("a device this one stops keeping in touch with while it proves its key gets no line", one -> outOfTouch());
        tests.put("a removed device hears the notice and nothing else", one -> removed());
        tests.put("the last word of a removed device: lost when its line ends at once, there when the line waits", one -> lastWord());
        tests.put("nobody closes the line with the last word: it ends after ten seconds", one -> lastWordAlone());
        tests.put("a line to one no longer in the list does not wait for a notice", one -> noLastWord());
        tests.put("a removal ends unfinished handshakes and no new one begins", one -> noMoreOpenings());
        tests.put("a handshake that never comes to its end ends after ten seconds, and another try follows", one -> silence());
        tests.put("a line that ends in the middle drops nobody", one -> breaks());
        tests.put("the record cannot be read for a while: nobody is refused for it, and the lines come back", one -> silentDisk());
        tests.put("a line that died without a word ends when the phone looks at it, and the next one follows", one -> died());
        tests.put("the clock stands a year wrong", one -> clock());
        tests.put("a large frame costs by its size", one -> heavy());
        tests.put("what is no JSON ends the line, what is no object is paid for", one -> noObject());
        tests.put("whoever used up its patience gets no line for a minute, and one after it", one -> usedUp());
        tests.put("one address knocks without end, and a device at another one gets in; the whole network has its bound", one -> besideKnocks());
        tests.put("every new line costs, however short it is", one -> opening());
        tests.put("a line to a device that is in no list any more ends", one -> noReason());
        tests.put("the record cannot be read when the lines begin: it tries again by itself", one -> silentBegin());
        tests.put("a line on which telling fails ends, and the next one begins with the list", one -> tellFails());
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("lines", own, one -> tests.get(text(one, "name")).run(one));
        PersonLineTest.ended("person links");
    }

    // ------------------------------------------------------------------ the cases of the PC

    private static void dial(Map<String, Object> one) {
        known(one, "name", "guards", "me", "other", "also", "list", "smaller", "events", "until", "happens");
        String me = text(one, "me");
        String other = text(one, "other");
        long begin = number(PersonLineTest.file, "begin");
        Time time = new Time(begin);
        Map<String, String> peers = new LinkedHashMap<>();
        peers.put(fp(other), other);
        List<?> also = (List<?>) one.get("also");
        if (also != null) for (Object name : also) peers.put(fp((String) name), (String) name);
        List<Object> happens = new ArrayList<>();
        Set<PeerChannel> lines = new LinkedHashSet<>();
        int[] count = new int[1];
        String[] way = { "works" };
        interface Tells { void what(String does, Object... more); }
        Tells tells = (does, more) -> {
            Map<String, Object> row = Json.map("at", (double) (time.at - begin), "does", does);
            row.putAll(Json.map(more));
            happens.add(row);
        };
        interface Stands { void line(PeerChannel channel, String by); }
        Stands stands = (channel, by) -> {
            int line = ++count[0];
            lines.add(channel);
            tells.what("opens", "line", (double) line, "by", by);
            channel.listen(new PeerChannel.Listener() {
                @Override public void message(Map<String, Object> message) {}
                @Override public void closed() { if (lines.remove(channel)) tells.what("ends", "line", (double) line); }
            });
        };
        Device device = new Device(time, me, entries(one.get("list")), (fingerprint, then) -> {
            String to = peers.get(fingerprint);
            if (to == null || way[0].equals("none")) return false;
            if (also == null) tells.what("dials"); else tells.what("dials", "to", to);
            if (way[0].equals("fails")) { time.post(() -> then.accept(null)); return true; }
            Time.End[] pipe = time.pipe();
            PeerChannel.answer(pipe[1], DeviceKey.of(seed(to)), "my-id", key -> Crypto.b64url(key).equals(pub(me)), new PeerChannel.Done() {
                @Override public void open(PeerChannel channel) { stands.line(channel, me); }
                @Override public void failed() {}
            });
            time.post(() -> then.accept(pipe[0]));
            return true;
        });
        equal(text(one, "smaller"), fp(me).compareTo(fp(other)) < 0 ? me : other, "the smaller fingerprint");
        for (Map<String, Object> event : rows(one, "events")) {
            known(event, "at", "way", "start", "wake", "found", "breaks", "learns", "knocks", "theirs", "over");
            time.until(begin + number(event, "at"));
            String over = "meeting".equals(event.get("over")) ? Knocks.MEETING : "192.168.1.9";
            if (event.get("way") != null) way[0] = text(event, "way");
            check(Arrays.asList("works", "fails", "none").contains(way[0]), "a way nobody knows here: " + way[0]);
            if (event.get("learns") != null) {
                check(device.phone.speaker.take(pub(other), Phone.values(entries(event.get("learns")))).news > 0, "nothing new in that list");
                device.links.tell();
            }
            if (event.get("start") != null) device.links.reach();
            if (event.get("wake") != null) device.links.wake();
            if (event.get("found") != null) device.links.found(fp(text(event, "found")));
            if (event.get("breaks") != null) for (PeerChannel channel : new ArrayList<>(lines)) channel.close();
            for (long knocks = Json.num(event, "knocks", 0); knocks > 0; knocks--) device.links.answer(time.pipe()[1], over, proven -> check(!proven, "a socket that says nothing proves nothing"));
            if (event.get("theirs") != null) {
                String from = text(event, "theirs");
                Time.End[] pipe = time.pipe();
                device.links.answer(pipe[1], over, proven -> {});
                PeerChannel.dial(pipe[0], DeviceKey.of(seed(from)), "my-id", Crypto.fromB64url(pub(me)), new PeerChannel.Done() {
                    @Override public void open(PeerChannel channel) { stands.line(channel, from); }
                    @Override public void failed() {
                        if (pipe[0].code == null) tells.what("refuses", "from", from);
                        else tells.what("refuses", "from", from, "code", (double) pipe[0].code);
                    }
                });
            }
            time.settle();
        }
        time.until(begin + number(one, "until"));
        List<Object> seen = new ArrayList<>(happens); // what the end of the case closes is no part of it
        device.links.stop();
        time.settle();
        equal(Json.write(Json.map("happens", one.get("happens"))), Json.write(Json.map("happens", seen)), "what happens");
        time.until(time.at + Links.SHAKE_MS);
        equal(0, time.waiting(), "timers left after the end");
    }

    // ------------------------------------------------------------------ two devices of one person

    /** Office began, the laptop came in, and each reaches the other over a pipe the test holds. */
    private static final class Two {
        final Time time = new Time(1_800_000_000_000L);
        final Device office;
        final Device laptop;
        /** The pipe of the newest line: [0] dialled, [1] was dialled. */
        Time.End[] pipe;
        int dials;

        Two() {
            office = new Device(time, "A", entries(Arrays.asList(0.0, 1.0)));
            laptop = new Device(time, "B", entries(Arrays.asList(0.0, 1.0)));
            office.reaches = fp("B");
            laptop.reaches = fp("A");
            office.way = then -> join(then, laptop);
            laptop.way = then -> join(then, office);
        }

        private void join(Consumer<Pipe> then, Device to) {
            dials++;
            pipe = time.pipe();
            Time.End[] both = pipe;
            to.links.answer(both[1], "192.168.1.9", proven -> {});
            time.post(() -> then.accept(both[0]));
        }

        void meet() {
            office.links.reach();
            laptop.links.reach();
            time.until(time.at + 1_000);
            check(both(), "a line stands on both sides");
        }

        boolean both() { return office.links.online(pub("B")) && laptop.links.online(pub("A")); }

        void removes() {
            office.phone.speaker.remove(pub("B"), Collections.emptyList(), Collections.emptyList());
            check(!office.phone.store.look().list.standing().in.contains(pub("B")), "removed");
            office.links.tell();
        }

        boolean told() { return office.notes.read().told.containsKey(pub("B")); }

        /** The laptop's end of the pipe and the office's. */
        Time.End of(Device device) { return (device == laptop) == (fp("B").compareTo(fp("A")) < 0) ? pipe[0] : pipe[1]; }
    }

    private static void lastWord() {
        for (boolean waits : new boolean[] { false, true }) {
            Two two = new Two();
            two.meet();
            two.of(two.office).slow = 300; // the office opens what it gets late
            two.laptop.gone = () -> two.time.set(() -> { if (waits) two.laptop.links.end(two.laptop.phone.store.look(), () -> {}); else two.laptop.links.stop(); }, 0);
            two.removes();
            two.time.until(two.time.at + 1_000);
            equal(Look.Is.OUT, two.laptop.phone.is(), "the laptop is out");
            equal(waits, two.told(), waits ? "the office knows that the laptop knows" : "hung up at once, the word is lost: this test would see it");
        }
    }

    private static void noLastWord() {
        Two two = new Two();
        two.meet();
        Phone office = two.office.phone, laptop = two.laptop.phone;
        office.speaker.remove(pub("B"), Collections.emptyList(), Collections.emptyList());
        office.speaker.leave();
        laptop.speaker.take(pub("A"), Phone.values(office.store.look().list.entries));
        Look look = laptop.store.look();
        check(look.is == Look.Is.OUT && !look.list.standing().in.contains(pub("A")), "the laptop is out and the office has left");
        int[] done = { 0 };
        two.laptop.links.end(look, () -> done[0]++);
        two.time.settle();
        equal(1, done[0], "no line on which to wait");
        check(!two.both() && two.laptop.links.pins().isEmpty(), "no line and no pin");
    }

    private static void noMoreOpenings() {
        for (boolean found : new boolean[] { true, false }) {
            Two two = new Two();
            Time time = two.time;
            Device laptop = two.laptop;
            Phone phone = laptop.phone;
            List<Consumer<Pipe>> waiting = new ArrayList<>();
            Links links = new Links(new Line.Deps(phone.store, phone.speaker, laptop.notes, () -> time.at, laptop), time,
                    Arrays.asList((fp, then) -> { waiting.add(then); return true; },
                            (fp, then) -> { throw new AssertionError("no second way"); }), () -> {});
            links.reach();
            time.until(time.at + 2 * Links.FIRST_MS);
            equal(1, waiting.size(), "one opening under way");
            Time.End[] pending = time.pipe();
            List<Boolean> proven = new ArrayList<>();
            links.answer(pending[1], Knocks.MEETING, proven::add);
            check(!pending[1].isClosed(), "a handshake is waiting");
            two.office.phone.speaker.remove(pub("B"), Collections.emptyList(), Collections.emptyList());
            two.office.phone.tells(phone);
            equal(Look.Is.OUT, phone.is(), "taken out");
            links.end(phone.store.look(), () -> {});
            equal(Collections.singletonList(false), proven, "the pending handshake ended");
            check(pending[1].isClosed(), "its pipe is closed");
            Time.End[] late = time.pipe();
            waiting.get(0).accept(found ? late[0] : null);
            time.settle();
            if (found) check(late[0].isClosed() && late[1].came.isEmpty(), "no hello on a late pipe");
            equal(0, time.waiting(), "nothing waits");
        }
    }

    private static void lastWordAlone() {
        Two two = new Two();
        two.meet();
        long[] done = { -1 };
        long[] since = new long[1];
        two.laptop.gone = () -> { since[0] = two.time.at; two.laptop.links.end(two.laptop.phone.store.look(), () -> done[0] = two.time.at); };
        two.of(two.office).slow = 60_000; // nobody closes that line for it
        two.removes();
        two.time.until(two.time.at + 9_900);
        equal(-1L, done[0], "it still waits");
        check(two.laptop.links.online(pub("A")), "its line stands");
        equal(1, two.laptop.links.pins().size(), "the meeting server is told to keep that way open");
        int came = two.of(two.office).came.size();
        two.laptop.links.tell();
        two.laptop.links.reach();
        two.laptop.links.wake();
        two.time.until(two.time.at + 200);
        equal(Links.LAST_MS, done[0] - since[0], "ended after");
        check(!two.laptop.links.online(pub("A")), "and the line with it");
        equal(came, two.of(two.office).came.size(), "it said nothing more");
        equal(0, two.laptop.links.pins().size(), "nobody is left");
        int dials = two.dials;
        two.laptop.links.wake();
        two.office.links.stop();
        two.time.until(two.time.at + 120_000);
        equal(dials, two.dials, "and it dials nobody any more");
    }

    private static void removed() {
        Two two = new Two();
        List<String> heard = new ArrayList<>();
        two.removes(); // while the laptop is away
        Time.End[] pipe = two.time.pipe();
        two.office.links.answer(pipe[1], Knocks.MEETING, proven -> check(proven, "its key is known"));
        PeerChannel[] mine = new PeerChannel[1];
        PeerChannel.dial(pipe[0], DeviceKey.of(seed("B")), "my-id", Crypto.fromB64url(pub("A")), new PeerChannel.Done() {
            @Override public void open(PeerChannel channel) {
                mine[0] = channel;
                channel.listen(new PeerChannel.Listener() {
                    @Override public void message(Map<String, Object> message) { heard.add(text(message, "t")); }
                    @Override public void closed() { heard.add("closed"); }
                });
            }
            @Override public void failed() { throw new AssertionError("it has to hear it"); }
        });
        two.time.until(two.time.at + 1_000);
        equal(Collections.singletonList("notice"), heard, "all it hears");
        byte[] before = two.office.phone.record();
        for (Map<String, Object> message : Arrays.asList(
                Json.map("t", "card", "v", 1, "card", Json.map("name", "It is me", "kind", "pc")),
                Json.map("t", "list", "v", 1, "list", Phone.values(entries(Arrays.asList(0.0, 1.0)))))) mine[0].send(message);
        two.time.until(two.time.at + 1_000);
        check(Arrays.equals(before, two.office.phone.record()), "nothing from it changes the record");
        check(!two.office.notes.read().cards.containsKey(pub("B")), "nor what is noted of it");
        check(!heard.contains("list") && !heard.contains("card"), "no list, no names: " + heard);
        two.office.links.stop();
    }

    // ------------------------------------------------------------------ nobody gets in, nobody is locked out

    private static void stranger() {
        Two two = new Two();
        Time.End[] pipe = two.time.pipe();
        boolean[] over = new boolean[1];
        two.office.links.answer(pipe[1], "192.168.1.9", proven -> { check(!proven, "it proved nothing"); over[0] = true; });
        PeerChannel.dial(pipe[0], DeviceKey.of(seed("X")), "my-id", Crypto.fromB64url(pub("A")), new PeerChannel.Done() {
            @Override public void open(PeerChannel channel) { throw new AssertionError("a stranger got in"); }
            @Override public void failed() {}
        });
        two.time.until(two.time.at + 1_000);
        check(over[0], "it is over");
        equal(PeerChannel.REFUSED_CLOSE, pipe[0].code, "the number of the close");
        equal(0, pipe[0].came.size(), "messages it got, the welcome among them");
        equal(0, two.office.links.pins().size() - 1, "and it is not among those this device knows");
        two.office.links.stop();
    }

    private static void wrongSignature() {
        Two two = new Two();
        Time.End[] pipe = two.time.pipe();
        two.office.links.answer(pipe[1], "192.168.1.9", proven -> check(!proven, "the key was only named"));
        // it names the laptop's key, but signs with its own
        DeviceKey own = DeviceKey.of(seed("X"));
        PeerChannel.dial(pipe[0], new DeviceKey() {
            @Override public byte[] pub() { return Crypto.fromB64url(PersonLineTest.pub("B")); }
            @Override public byte[] sign(byte[] data) { return own.sign(data); }
            @Override public byte[] pairRoot(byte[] theirs) { return own.pairRoot(theirs); }
        }, "my-id", Crypto.fromB64url(pub("A")), new PeerChannel.Done() {
            @Override public void open(PeerChannel channel) {}
            @Override public void failed() {}
        });
        two.time.until(two.time.at + 1_000);
        equal(PeerChannel.REFUSED_CLOSE, pipe[0].code, "the number of the close");
        equal(1, pipe[0].came.size(), "it got the welcome and nothing after it");
        check(!two.office.links.online(pub("B")), "no line for it");
        two.office.links.stop();
    }

    private static void another() {
        Time time = new Time(1_800_000_000_000L);
        Time.End[] pipe = time.pipe();
        int[] failed = new int[1];
        PeerChannel.answer(pipe[1], DeviceKey.of(seed("X")), "my-id", key -> true, new PeerChannel.Done() {
            @Override public void open(PeerChannel channel) { throw new AssertionError("it heard a proof that was for the laptop"); }
            @Override public void failed() {}
        });
        PeerChannel.dial(pipe[0], DeviceKey.of(seed("A")), "my-id", Crypto.fromB64url(pub("B")), new PeerChannel.Done() {
            @Override public void open(PeerChannel channel) { throw new AssertionError("this is not the laptop"); }
            @Override public void failed() { failed[0]++; }
        });
        time.until(time.at + 1_000);
        equal(1, failed[0], "the try is over");
        equal(1, pipe[1].came.size(), "it got the hello and nothing after it");
    }

    private static void outOfTouch() {
        Two two = new Two();
        List<String> heard = new ArrayList<>();
        Time.End[] pipe = two.time.pipe();
        pipe[1].slow = 300; // the hello is there after 300 ms, the proof after 600
        two.office.links.answer(pipe[1], "192.168.1.9", proven -> {});
        PeerChannel.dial(pipe[0], DeviceKey.of(seed("B")), "my-id", Crypto.fromB64url(pub("A")), new PeerChannel.Done() {
            @Override public void open(PeerChannel channel) {
                heard.add("open");
                channel.listen(new PeerChannel.Listener() {
                    @Override public void message(Map<String, Object> message) { heard.add(text(message, "t")); }
                    @Override public void closed() { heard.add("closed"); }
                });
            }
            @Override public void failed() { throw new AssertionError("at the hello it was still known"); }
        });
        two.time.until(two.time.at + 450);
        equal(Collections.singletonList("open"), heard, "its proof is on the way");
        two.office.phone.speaker.remove(pub("B"), Collections.emptyList(), Collections.emptyList());
        two.office.notes.change(kept -> kept.told.put(pub("B"), two.time.at)); // it is out, and it knows
        two.office.links.tell();
        two.time.until(two.time.at + 1_000);
        check(!two.office.links.online(pub("B")), "no line for it");
        equal(Arrays.asList("open", "closed"), heard, "all it hears");
        two.office.links.stop();
    }

    private static void silence() {
        Two two = new Two();
        Time.End[][] open = new Time.End[8][];
        int[] dials = new int[1];
        Consumer<Consumer<Pipe>> silent = then -> { open[dials[0]] = two.time.pipe(); then.accept(open[dials[0]++][0]); }; // answers at once, on the same step
        Device device = fp("A").compareTo(fp("B")) < 0 ? two.office : two.laptop;
        device.way = silent;
        device.links.reach();
        two.time.until(two.time.at + 9_999);
        equal(1, dials[0], "tries");
        check(!open[0][0].isClosed(), "it still waits");
        two.time.until(two.time.at + 1);
        check(open[0][0].isClosed(), "its ten seconds are over");
        two.time.until(two.time.at + 2_000);
        equal(2, dials[0], "tries after the rest");
        boolean[] over = new boolean[1];
        Time.End[] pipe = two.time.pipe();
        device.links.answer(pipe[1], "192.168.1.9", proven -> over[0] = true);
        two.time.until(two.time.at + 10_000);
        check(over[0] && pipe[1].isClosed(), "a socket that says nothing is over after ten seconds too");
        device.links.stop();
        two.time.until(two.time.at + 60_000);
        equal(0, two.time.waiting(), "nothing waits after the stop");
    }

    private static void breaks() {
        Two two = new Two();
        two.meet();
        byte[] office = two.office.phone.record();
        byte[] laptop = two.laptop.phone.record();
        for (int times = 0; times < 5; times++) {
            two.of(two.office).slow = 50; // what is under way is lost
            two.office.links.tell();
            two.pipe[times % 2].close();
            two.time.settle();
            check(!two.both(), "the line broke");
            two.time.until(two.time.at + 70_000);
            check(two.both(), "it stands again");
        }
        check(Arrays.equals(office, two.office.phone.record()) && Arrays.equals(laptop, two.laptop.phone.record()), "nobody dropped anybody");
        two.office.links.stop();
        two.laptop.links.stop();
    }

    private static void died() {
        Two two = new Two();
        two.meet();
        int dials = two.dials;
        two.office.links.probe();
        two.time.until(two.time.at + 1_000);
        check(two.both() && two.dials == dials, "a line that lives stays");
        two.of(two.office).dead = true;
        two.office.links.probe();
        two.office.links.wake();
        two.time.until(two.time.at + 5_000);
        check(two.dials > dials && two.both(), "a new line stands, without a tap into the old one");
    }

    private static void silentDisk() {
        Two two = new Two();
        two.meet();
        two.office.phone.disk.silent = true;
        two.time.until(two.time.at + 2_000);
        two.pipe[0].close();
        Time.End[] pipe = two.time.pipe();
        two.office.links.answer(pipe[1], "192.168.1.9", proven -> check(!proven, "nobody can be known now"));
        PeerChannel.dial(pipe[0], DeviceKey.of(seed("B")), "my-id", Crypto.fromB64url(pub("A")), new PeerChannel.Done() {
            @Override public void open(PeerChannel channel) { throw new AssertionError("not now"); }
            @Override public void failed() {}
        });
        two.time.until(two.time.at + 30_000);
        equal(null, pipe[0].code, "it is not told that it is unknown");
        check(!two.office.links.online(pub("B")), "no line meanwhile");
        two.office.phone.disk.silent = false;
        two.time.until(two.time.at + 70_000);
        check(two.both(), "they have their line again, and nobody did anything");
        two.office.links.stop();
        two.laptop.links.stop();
    }

    private static void clock() {
        Two two = new Two();
        two.meet();
        for (long year : new long[] { 365 * Phone.DAY, -2 * 365 * Phone.DAY }) {
            two.time.at += year; // the timers keep to the time that passes; only the time of day is another one
            two.time.moves.accept(two.time.at);
            two.pipe[0].close();
            two.time.settle();
            two.office.links.wake();
            two.laptop.links.wake();
            two.time.until(two.time.at + 70_000);
            check(two.both(), "they find each other");
        }
        equal(2, two.office.links.pins().size() + two.laptop.links.pins().size(), "each still knows the other");
        two.office.links.stop();
        two.laptop.links.stop();
    }

    // ------------------------------------------------------------------ what a line may cost

    /** A device of this person that sends whatever the test wants. */
    private static PeerChannel sends(Two two, List<String> over) {
        Time.End[] pipe = two.time.pipe();
        PeerChannel[] mine = new PeerChannel[1];
        two.office.links.answer(pipe[1], "192.168.1.9", proven -> {});
        PeerChannel.dial(pipe[0], DeviceKey.of(seed("B")), "my-id", Crypto.fromB64url(pub("A")), new PeerChannel.Done() {
            @Override public void open(PeerChannel channel) {
                mine[0] = channel;
                channel.listen(new PeerChannel.Listener() {
                    @Override public void message(Map<String, Object> message) {}
                    @Override public void closed() { over.add("closed"); }
                });
            }
            @Override public void failed() { throw new AssertionError("it is known"); }
        });
        two.time.until(two.time.at + 100);
        return mine[0];
    }

    private static void heavy() {
        char[] much = new char[4 * 1024 * 1024];
        Arrays.fill(much, 'x');
        for (boolean large : new boolean[] { false, true }) {
            Two two = new Two();
            List<String> over = new ArrayList<>();
            PeerChannel line = sends(two, over);
            Map<String, Object> message = Json.map("t", "something newer", "v", 1, "more", large ? new String(much) : "x");
            for (int times = 0; times < 5; times++) line.send(message);
            two.time.until(two.time.at + 100);
            equal(large ? 1 : 0, over.size(), large ? "five of four megabytes are too much at once" : "five small ones are not");
            two.office.links.stop();
        }
    }

    /** The laptop dials the office by hand and says nothing; `channel`: null when it was not let in. */
    private static final class Comes {
        final Time.End[] pipe;
        PeerChannel channel;
        Comes(Two two) {
            pipe = two.time.pipe();
            two.office.links.answer(pipe[1], "192.168.1.9", proven -> {});
            PeerChannel.dial(pipe[0], DeviceKey.of(seed("B")), "my-id", Crypto.fromB64url(pub("A")), new PeerChannel.Done() {
                @Override public void open(PeerChannel open) {
                    channel = open;
                    open.listen(new PeerChannel.Listener() {
                        @Override public void message(Map<String, Object> message) {}
                        @Override public void closed() {}
                    });
                }
                @Override public void failed() {}
            });
            two.time.until(two.time.at + 100);
        }
    }

    private static void usedUp() {
        Two two = new Two();
        two.office.way = null; // only the laptop dials
        PeerChannel line = new Comes(two).channel;
        check(line != null, "it gets in");
        for (int times = 0; times < Patience.CALM; times++) { // slower than they are worked off: too many waiting end a line without a wait
            line.send(Json.map("t", "something newer", "v", 1));
            two.time.until(two.time.at + 50);
        }
        check(!two.office.links.online(pub("B")), "that was too much");
        two.time.until(two.time.at + 40_000); // enough is back for a few words, but the minute is not over
        Comes early = new Comes(two);
        check(early.channel == null, "not yet");
        equal(PeerChannel.REFUSED_CLOSE, early.pipe[0].code, "the number of the close");
        equal(0, early.pipe[0].came.size(), "messages it got");
        two.time.until(two.time.at + 25_000);
        check(new Comes(two).channel != null && two.office.links.online(pub("B")), "the minute is over: it gets in again");
        two.office.links.stop();
    }

    /** Knocks from this address that say nothing. */
    private static void knocks(Two two, String from, int times) {
        for (int i = 0; i < times; i++) two.office.links.answer(two.time.pipe()[1], from, proven -> check(!proven, "it proves nothing"));
    }

    private static void besideKnocks() {
        Two two = new Two();
        two.office.way = null;
        knocks(two, "192.168.1.66", 500);
        check(new Comes(two).channel != null, "a device at another address gets in");
        two.time.until(two.time.at + 60_000);
        for (int i = 0; i < 5; i++) knocks(two, "192.168.1.7" + i, 20);
        Time.End[] pipe = two.time.pipe();
        two.office.links.answer(pipe[1], "192.168.1.9", proven -> check(!proven, "it is not heard"));
        two.time.settle();
        check(pipe[0].isClosed(), "a hundred of the whole network, and not one more");
        two.time.until(two.time.at + 10);
        check(new Comes(two).channel != null, "10 ms later there is one again");
        two.office.links.stop();
    }

    private static void opening() {
        Two two = new Two();
        two.office.way = null;
        int lines = 0;
        while (lines < Knocks.EACH - 1 && new Comes(two).channel != null) lines++;
        equal(11, lines, "lines in a row: each costs three of forty, and the last one needs ten");
        two.office.links.stop();
    }

    private static void noReason() {
        Two two = new Two();
        two.meet();
        two.office.phone.speaker.remove(pub("B"), Collections.emptyList(), Collections.emptyList());
        two.office.notes.change(kept -> kept.told.put(pub("B"), two.time.at)); // it is out, and it knows
        two.office.links.reach();
        two.time.until(two.time.at + 100);
        equal(0, two.office.links.pins().size(), "nobody to keep in touch with");
        check(!two.office.links.online(pub("B")), "and no line is left");
        two.office.links.stop();
        two.laptop.links.stop();
    }

    private static void silentBegin() {
        Two two = new Two();
        Device first = fp("A").compareTo(fp("B")) < 0 ? two.office : two.laptop; // the other one waits to be dialled
        two.time.until(two.time.at + 2_000);
        first.phone.disk.silent = true;
        first.links.reach();
        two.time.until(two.time.at + 1_000);
        equal(0, two.dials, "it cannot know whom to dial");
        first.phone.disk.silent = false;
        two.time.until(two.time.at + 2_000);
        check(two.both(), "a line stands, and nobody did anything");
        two.office.links.stop();
        two.laptop.links.stop();
    }

    private static void tellFails() {
        Two two = new Two();
        two.meet();
        two.time.until(two.time.at + 2_000);
        two.office.phone.disk.silent = true;
        two.office.links.tell();
        two.time.until(two.time.at + 100);
        check(!two.office.links.online(pub("B")), "the line ended: the other side would never hear what it missed");
        two.office.phone.disk.silent = false;
        two.time.until(two.time.at + 70_000);
        check(two.both(), "they have a new one");
        two.office.links.stop();
        two.laptop.links.stop();
    }

    private static void noObject() {
        for (String said : new String[] { "[1]", "7", "no JSON" }) {
            Two two = new Two();
            Time.End[] pipe = two.time.pipe();
            byte[][] key = new byte[1][];
            two.office.links.answer(pipe[1], "192.168.1.9", proven -> {});
            byte[][] eph = Crypto.x25519Pair();
            byte[] nonce = Crypto.random(16);
            byte[] me = Crypto.fromB64url(pub("B"));
            pipe[0].listen(new Pipe.Listener() { // the dialing side by hand: PeerChannel itself sends nothing but objects
                @Override public void message(byte[] data, boolean text) {
                    if (!text) return;
                    Map<String, Object> welcome = Json.object(new String(data, java.nio.charset.StandardCharsets.UTF_8));
                    byte[] ephS = Crypto.fromB64url(text(welcome, "eph"));
                    byte[] hash = Crypto.sha256(Crypto.concat(Crypto.utf8("wf-peer-v1"), me, eph[1], nonce, Crypto.fromB64url(pub("A")), ephS));
                    key[0] = Arrays.copyOf(Crypto.hkdf(Crypto.x25519(eph[0], ephS), hash, "wf-peer-v1 keys", 64), 32);
                    pipe[0].sendText(Json.write(Json.map("t", "auth", "sig", Crypto.b64url(Crypto.sign(seed("B"), Crypto.concat(Crypto.utf8("client"), hash))))));
                }
                @Override public void closed() {}
            });
            pipe[0].sendText(Json.write(Json.map("t", "hello", "v", 1, "id", "my-id", "pub", pub("B"), "eph", Crypto.b64url(eph[1]), "n", Crypto.b64url(nonce))));
            two.time.until(two.time.at + 100);
            check(two.office.links.online(pub("B")), "it has its line");
            int times = 0;
            for (; times < 60 && !pipe[0].isClosed(); times++) {
                byte[] frame = Crypto.concat(new byte[] { 0, 0, 0, 0, 0, 0, 0, (byte) times }, Crypto.seal(key[0], times, Crypto.utf8(said)));
                pipe[0].sendBinary(frame);
                two.time.settle();
            }
            if (said.equals("no JSON")) equal(1, times, "it ends at once");
            else check(times > 1 && times < 45, "one message each, until there is no patience left: " + times);
            two.office.links.stop();
        }
    }
}
