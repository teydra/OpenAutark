// The person's connection to the meeting server: the 27 `meeting` cases of the PC, and what only the phone's own code can show – who may
// open a tunnel to it, how many, a server that says nothing, is busy or blocked for an hour, and a line that takes less than is said.
package com.teydralab.autark.android.person;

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

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Pipe;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

public class PersonMeetingTest {
    private static final byte[] BASE = new byte[32];
    static { BASE[0] = 9; }

    public static void main(String[] args) throws Exception {
        PersonLineTest.read();
        PersonLineTest.all("meeting", rows(PersonLineTest.file, "meeting"), PersonMeetingTest::meeting);
        Map<String, PersonLineTest.Case> tests = new LinkedHashMap<>();
        tests.put("a device of the list opens a tunnel, and both hear each other", one -> tunnel());
        tests.put("a tunnel is small until its other end is proved", one -> small());
        tests.put("a tunnel of a stranger, of a removed device, with another key's signature or said twice is closed", one -> strangers());
        tests.put("two tunnels of one device, and thirty-two of all", one -> places());
        tests.put("this phone opens a tunnel to a device that is online, and to no other", one -> opens());
        tests.put("a removed device loses its tunnel at once", one -> loses());
        tests.put("a box key another key signed is never dialled", one -> falseBox());
        tests.put("the server says nothing for an hour, then takes this phone in", one -> silence());
        tests.put("the server is not there for an hour: the rests grow to half a minute, and it is found again", one -> away());
        tests.put("busy, blocked and silent for an hour: the same key and the same root", one -> hour());
        tests.put("the record cannot be read when the connection begins, and later when the list changes", one -> silentDisk());
        tests.put("the server takes less than is said: the tunnel goes, the connection stays", one -> full());
        tests.put("new devices find this phone while the server holds its number, and a request reaches it", one -> found());
        tests.put("woken in a rest it connects at once", one -> wakes());
        tests.put("stopped it says nothing more, and a pipe that comes late is closed", one -> stops());
        List<Map<String, Object>> own = new ArrayList<>();
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("connection", own, one -> tests.get(text(one, "name")).run(one));
        PersonLineTest.ended("person meeting");
    }

    /** A phone and its connection; the server's end is the test's. */
    private static final class Device implements Meeting.Around {
        final Time time;
        final Phone phone = new Phone();
        final Notes notes = new Notes(phone.disk);
        final byte[][] box;
        final Meeting meeting;
        /** Whom it wants to meet. */
        List<String> whom;
        /** The newest line, the server's end of it; null: it ended. */
        Time.End line;
        int connects;
        /** No server: every try to connect fails. */
        boolean away;
        /** No try to connect comes to an end. */
        boolean hangs;
        Consumer<Pipe> waiting;
        final List<Map<String, Object>> said = new ArrayList<>();
        final List<Pipe> tunnels = new ArrayList<>();
        final List<Object> happens = new ArrayList<>();
        int presences;
        /** Whether it stands at the server with its number, as it was told each time. */
        final List<Boolean> reached = new ArrayList<>();
        final List<ServerTalks.Knock> knocks = new ArrayList<>();
        int refused;
        boolean over;
        Runnable other = () -> {};

        Device(Time time, String me, List<Entry> list, List<String> whom, byte[] boxSeed) {
            this.time = time;
            this.whom = whom;
            PersonLineTest.holds(phone, me, list, time.at - Phone.DAY);
            phone.clock = time.at;
            time.moves = time.moves.andThen(now -> phone.clock = now);
            phone.speak();
            box = new byte[][] { boxSeed, Crypto.x25519(boxSeed, BASE) };
            meeting = new Meeting(this::dial, phone.store, phone.speaker, notes, () -> phone.clock, time, () -> 0.5, box, this);
        }

        private void dial(Consumer<Pipe> then) {
            connects++;
            happens.add(Json.map("does", "connects"));
            if (hangs) { waiting = then; return; }
            if (away) { time.post(() -> then.accept(null)); return; }
            Time.End[] both = time.pipe();
            line = both[1];
            both[1].listen(new Pipe.Listener() {
                @Override public void message(byte[] data, boolean isText) { /* noted as it is said */ }
                @Override public void closed() {
                    if (line != both[1]) return;
                    line = null;
                    if (!over) does("does", "closes");
                }
            });
            time.post(() -> then.accept(new Spoken(both[0])));
        }

        /** The phone's end of the line. What it says is noted as it is said, not as it comes: the order is what a case holds. */
        private final class Spoken implements Pipe {
            private final Pipe pipe;
            Spoken(Pipe pipe) { this.pipe = pipe; }
            @Override public void sendText(String text) {
                if (!pipe.isClosed()) { said.add(Json.object(text)); does("says", text); }
                pipe.sendText(text);
            }
            @Override public void sendBinary(byte[] data) { pipe.sendBinary(data); }
            @Override public void listen(Listener listener) { pipe.listen(listener); }
            @Override public boolean isClosed() { return pipe.isClosed(); }
            @Override public boolean full() { return pipe.full(); }
            @Override public void close() { pipe.close(); }
            @Override public void close(int code) { pipe.close(code); }
        }

        void does(String what, Object value) { happens.add(Json.map("at", (double) (time.at - begin), what, value)); }
        long begin;

        @Override public List<Whom.Pin> pins() {
            phone.store.look(); // as Links reads it: a silent disk is heard here
            List<Whom.Pin> out = new ArrayList<>();
            for (String name : whom) out.add(new Whom.Pin(pub(name)));
            return out;
        }
        @Override public void presence() { presences++; }
        @Override public void incoming(Pipe tunnel) { tunnels.add(tunnel); }
        @Override public void ask(ServerTalks.Knock knock) { knocks.add(knock); }
        @Override public void full() { refused++; }
        @Override public void reached(boolean at) { reached.add(at); }
        @Override public void other() { other.run(); }
        @Override public void changed() { does("waits", meeting.waits() == null ? "nothing" : meeting.waits()); }

        // ---------------------------------------- the server's side

        void gets(Map<String, Object> frame) { line.sendText(Json.write(frame)); time.settle(); }

        Map<String, Object> last(String t) {
            for (int i = said.size() - 1; i >= 0; i--) if (t.equals(said.get(i).get("t"))) return said.get(i);
            return null;
        }
        int count(String t) { int n = 0; for (Map<String, Object> one : said) if (t.equals(one.get("t"))) n++; return n; }

        /** The server takes it in and knows it under its number. */
        void stands(String... online) {
            gets(Json.map("t", "challenge", "v", 1.0, "n", "n1", "max", 2.0, "numbers", 1.0));
            List<Object> there = new ArrayList<>();
            for (String name : online) there.add(entry(name, name));
            gets(Json.map("t", "ready", "fp", fp("A"), "online", there));
        }
        void yes() {
            for (int i = 0; i < 2 && meeting.waits() != null; i++) {
                Map<String, Object> asked = said.get(said.size() - 1);
                check(asked.containsKey("ref"), "the server is asked for the number: " + asked.get("t"));
                gets(Json.map("t", "number", "ref", asked.get("ref"), "yes", true));
            }
            check(meeting.waits() == null, "it has its number");
        }
    }

    /** The case file knows ten devices; a guest is one more, for as many as a test needs. */
    private static byte[] seed(String name) { return name.startsWith("guest") ? Crypto.sha256(Crypto.utf8("autark meeting test " + name)) : PersonLineTest.seed(name); }
    private static String pub(String name) { return Crypto.b64url(Crypto.ed25519Public(seed(name))); }

    private static byte[] boxOf(String name) { return Crypto.sha256(Crypto.utf8("autark meeting test box " + name)); }
    private static String fp(String name) { return Whom.fingerprintOf(pub(name)); }
    private static String sign(String name, String text) { return Crypto.b64url(Crypto.sign(seed(name), Crypto.utf8(text))); }

    /** How the server shows a device; `by` signed its box key. */
    private static Map<String, Object> entry(String name, String by) {
        String mine = Crypto.b64url(Crypto.x25519(boxOf(name), BASE));
        return Json.map("fp", fp(name), "box", mine, "boxSig", sign(by, "wf-relay-v1|box|" + mine));
    }

    private static Device office() {
        Time time = new Time(1_800_000_000_000L);
        return new Device(time, "A", entries(Arrays.asList(0.0, 1.0)), Arrays.asList("B"), boxOf("A"));
    }

    // ------------------------------------------------------------------ the cases of the PC

    private static void meeting(Map<String, Object> one) {
        known(one, "name", "guards", "me", "list", "peers", "box", "number", "taken", "events", "until", "happens");
        long begin = number(PersonLineTest.file, "begin");
        Time time = new Time(begin);
        List<String> peers = names(one.get("peers"));
        Device device = new Device(time, text(one, "me"), entries(one.get("list")), peers, fromHex(text(one, "box")));
        device.begin = begin;
        if (one.get("number") != null) device.notes.change(kept -> kept.number = entries(one.get("list")).get(0).root);
        if (one.get("taken") != null) {
            Map<String, Object> taken = cast(one.get("taken"));
            known(taken, "count", "at");
            device.notes.change(kept -> kept.taken = new Notes.Others((int) number(taken, "count"), begin + number(taken, "at")));
        }
        device.other = () -> { device.over = true; device.does("does", "a new My ID"); device.meeting.stop(); };
        device.meeting.start();
        for (Map<String, Object> event : rows(one, "events")) {
            known(event, "at", "gets", "learns", "peers", "breaks");
            time.until(begin + number(event, "at"));
            if (event.get("gets") != null) {
                check(device.line != null, "no connection at " + event.get("at"));
                device.line.sendText(text(event, "gets"));
            }
            if (event.get("learns") != null)
                check(device.phone.speaker.take(pub(peers.get(0)), Phone.values(entries(event.get("learns")))).news > 0, "nothing new in that list");
            if (event.get("peers") != null) { device.whom = names(event.get("peers")); device.meeting.refresh(); }
            if (event.get("breaks") != null) { Time.End old = device.line; device.line = null; old.close((int) number(event, "breaks")); }
            time.settle();
        }
        time.until(begin + number(one, "until"));
        List<Object> seen = new ArrayList<>(device.happens);
        device.over = true;
        device.meeting.stop();
        time.settle();
        List<?> wanted = (List<?>) one.get("happens");
        for (int i = 0; i < Math.max(wanted.size(), seen.size()); i++)
            equal(i < wanted.size() ? Json.write(cast(wanted.get(i))) : null, i < seen.size() ? Json.write(cast(seen.get(i))) : null, "step " + (i + 1));
        equal(0, time.waiting(), "timers left after the end");
    }

    @SuppressWarnings("unchecked")
    private static List<String> names(Object list) { return (List<String>) list; }

    private static byte[] fromHex(String hex) {
        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(hex.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    // ------------------------------------------------------------------ tunnels

    /** What `from` says to open tunnel `tid` to `to`, signed by `by`; its keys: [0] what it sends with, [1] what it hears with. */
    private static Map<String, Object> asks(Device to, int tid, String from, String by, byte[][] keys) {
        byte[][] eph = Crypto.x25519Pair();
        byte[] okm = Crypto.hkdf(Crypto.x25519(eph[0], to.box[1]), Crypto.concat(eph[1], to.box[1]), "wf-relay-tunnel-v1", 64);
        keys[0] = Arrays.copyOfRange(okm, 0, 32);
        keys[1] = Arrays.copyOfRange(okm, 32, 64);
        String e = Crypto.b64url(eph[1]);
        return Json.map("t", "incoming", "tid", (double) tid, "from", fp(from), "e", e, "es", sign(by, "wf-relay-v1|tunnel|" + e + "|" + Crypto.b64url(to.box[1])));
    }

    private static void tunnel() {
        Device office = office();
        office.meeting.start();
        office.time.settle();
        office.stands();
        byte[][] keys = new byte[2][];
        office.gets(asks(office, 7, "B", "B", keys));
        equal(1, office.tunnels.size(), "tunnels to this phone");
        List<String> heard = new ArrayList<>();
        office.tunnels.get(0).listen(new Pipe.Listener() {
            @Override public void message(byte[] data, boolean isText) { heard.add(new String(data, StandardCharsets.UTF_8)); }
            @Override public void closed() { heard.add("closed"); }
        });
        byte[] head = { 0, 0, 0, 7, 1 }; // [u32 tunnel][1: text][sealed to the other end]
        office.line.sendBinary(Crypto.concat(head, Crypto.seal(keys[0], 0, Crypto.utf8("hello office"))));
        office.time.settle();
        equal("[hello office]", heard.toString(), "what this phone hears through the tunnel");
        office.tunnels.get(0).sendText("hello laptop");
        office.time.settle();
        byte[] frame = office.line.came.get(office.line.came.size() - 1);
        check(Arrays.equals(head, Arrays.copyOf(frame, 5)), "its frame names the tunnel");
        equal("hello laptop", new String(Crypto.open(keys[1], 0, frame, 5, frame.length - 5), StandardCharsets.UTF_8), "what the other device hears");
        office.gets(Json.map("t", "closed", "tid", 7.0, "code", "closed"));
        equal("[hello office, closed]", heard.toString(), "the end of the tunnel");
        office.meeting.stop();
    }

    /** Frames of [u32 tunnel][flags][at most 60 KiB]; 1: text, 2: more follows. */
    private static byte[] piece(int tid, int flags, byte[] body) { return Crypto.concat(new byte[] { 0, 0, 0, (byte) tid, (byte) flags }, body); }

    private static void small() {
        Device office = office();
        office.meeting.start();
        office.time.settle();
        office.stands();
        for (int way = 0; way < 5; way++) { // 0: a text, 1: a binary message, 2: two pieces, 3: a text that is just short enough, 4: proved
            byte[][] keys = new byte[2][];
            int tid = way + 1;
            boolean proved = way == 4;
            office.gets(asks(office, tid, "B", "B", keys));
            equal(way + 1, office.tunnels.size(), "tunnels to this phone");
            check(!office.tunnels.get(way).small(), "a setup bound is not a limited company connection");
            List<String> heard = new ArrayList<>();
            office.tunnels.get(way).listen(new Pipe.Listener() {
                @Override public void message(byte[] data, boolean isText) { heard.add("" + data.length); }
                @Override public boolean takes(long bytes) { return proved; }
                @Override public void closed() { heard.add("closed"); }
            });
            int closes = office.count("close");
            if (way == 0) office.line.sendBinary(piece(tid, 1, Crypto.seal(keys[0], 0, new byte[4_097])));
            if (way == 1) { office.line.sendBinary(piece(tid, 0, new byte[4_096])); office.line.sendBinary(piece(tid, 0, new byte[4_097])); }
            if (way == 2) { office.line.sendBinary(piece(tid, 2, new byte[4_000])); office.line.sendBinary(piece(tid, 2, new byte[97])); }
            if (way == 3) office.line.sendBinary(piece(tid, 1, Crypto.seal(keys[0], 0, new byte[4_096])));
            if (way == 4) { office.line.sendBinary(piece(tid, 2, new byte[60 * 1024])); office.line.sendBinary(piece(tid, 0, new byte[60 * 1024])); }
            office.time.settle();
            equal(new String[] { "[closed]", "[4096, closed]", "[closed]", "[4096]", "[122880]" }[way], heard.toString(), "what is heard, way " + way);
            equal(closes + (way < 3 ? 1 : 0), office.count("close"), "the server hears that it ended, way " + way);
            office.tunnels.get(way).close();
            office.time.settle();
        }
        check(office.line != null, "the connection stands");
        office.meeting.stop();
    }

    private static void strangers() {
        Device office = office();
        office.meeting.start();
        office.time.settle();
        office.stands();
        byte[][] keys = new byte[2][];
        office.gets(asks(office, 1, "C", "C", keys)); // a key that is not in the list
        office.gets(asks(office, 2, "B", "C", keys)); // the right name, another key's signature
        Map<String, Object> right = asks(office, 3, "B", "B", keys);
        Map<String, Object> other = asks(office, 4, "B", "B", keys);
        other.put("es", right.get("es")); // a signature of the right key for another opener's key
        office.gets(other);
        Map<String, Object> noKey = asks(office, 5, "B", "B", keys);
        noKey.put("e", "AAAA");
        noKey.put("es", sign("B", "wf-relay-v1|tunnel|AAAA|" + Crypto.b64url(office.box[1])));
        office.gets(noKey);
        equal(0, office.tunnels.size(), "tunnels before the right one");
        equal(4, office.count("close"), "each is closed");
        office.gets(right);
        equal(1, office.tunnels.size(), "the right one");
        Map<String, Object> twice = new LinkedHashMap<>(right);
        twice.put("tid", 6.0);
        office.gets(twice); // the server, or whoever listens there, says it again
        equal(1, office.tunnels.size(), "a tunnel said twice");
        office.whom = Collections.emptyList(); // the laptop is removed
        office.meeting.refresh();
        office.time.settle();
        check(office.tunnels.get(0).isClosed(), "a removed device keeps no tunnel");
        office.gets(asks(office, 8, "B", "B", keys));
        equal(1, office.tunnels.size(), "a removed device opens none");
        office.meeting.stop();
    }

    private static void places() {
        Device office = office();
        List<String> all = new ArrayList<>();
        for (int i = 0; i < 17; i++) all.add("guest" + i);
        office.whom = all;
        office.meeting.start();
        office.time.settle();
        office.stands();
        byte[][] keys = new byte[2][];
        int tid = 0;
        for (int i = 0; i < 3; i++) office.gets(asks(office, ++tid, all.get(0), all.get(0), keys));
        equal(2, office.tunnels.size(), "of one device");
        office.tunnels.get(0).close();
        office.gets(asks(office, ++tid, all.get(0), all.get(0), keys));
        equal(3, office.tunnels.size(), "one that closed gives its place back");
        for (int i = 1; i < 17; i++) for (int j = 0; j < 2; j++) office.gets(asks(office, ++tid, all.get(i), all.get(i), keys));
        int open = 0;
        for (Pipe pipe : office.tunnels) if (!pipe.isClosed()) open++;
        equal(32, open, "of all together");
        office.meeting.stop();
        for (Pipe pipe : office.tunnels) check(pipe.isClosed(), "a tunnel stands after the end of the connection");
    }

    private static void opens() {
        Device office = office();
        List<Pipe> came = new ArrayList<>();
        check(!office.meeting.open(fp("B"), came::add), "before it is connected");
        office.meeting.start();
        office.time.settle();
        office.stands("B");
        equal(1, office.presences, "it hears who is there");
        check(!office.meeting.open(fp("C"), came::add), "a device that is not online");
        check(office.meeting.open(fp("B"), came::add), "a device that is online");
        office.time.settle();
        Map<String, Object> asked = office.last("open");
        equal(fp("B"), asked.get("to"), "whom it asks for");
        String box = Crypto.b64url(Crypto.x25519(boxOf("B"), BASE));
        check(Crypto.verify(Crypto.fromB64url(pub("A")), Crypto.utf8("wf-relay-v1|tunnel|" + asked.get("e") + "|" + box), Crypto.fromB64url((String) asked.get("es"))), "signed by this phone's key of My ID for that box");
        office.gets(Json.map("t", "number", "ref", asked.get("ref"), "yes", true)); // an answer to something else says nothing
        equal(0, came.size(), "words so far");
        office.gets(Json.map("t", "opened", "ref", asked.get("ref"), "tid", 9.0));
        equal(1, came.size(), "words after the answer");
        check(came.get(0) != null && !came.get(0).isClosed(), "an open tunnel");
        check(office.meeting.open(fp("B"), came::add), "a second one");
        office.time.settle();
        office.gets(Json.map("t", "error", "ref", office.last("open").get("ref"), "code", "offline"));
        equal(null, came.get(1), "the server opens none");
        check(office.meeting.open(fp("B"), came::add), "a third one");
        office.time.until(office.time.at + Meeting.OPEN_MS);
        equal(3, came.size(), "words when no answer comes");
        equal(null, came.get(2), "no answer in time");
        office.gets(Json.map("t", "opened", "ref", office.last("open").get("ref"), "tid", 10.0));
        equal(3, came.size(), "an answer that comes too late");
        check(office.meeting.open(fp("B"), came::add), "a fourth one");
        office.time.settle();
        office.line.close();
        office.time.settle();
        equal(4, came.size(), "words when the connection ends");
        equal(null, came.get(3), "the connection ended");
        check(came.get(0).isClosed(), "a tunnel ends with its connection");
        office.meeting.stop();
    }

    private static void loses() {
        Device office = office();
        office.whom = Arrays.asList("B", "C");
        office.meeting.start();
        office.time.settle();
        office.stands("B", "C");
        List<Pipe> came = new ArrayList<>();
        for (String name : office.whom) {
            check(office.meeting.open(fp(name), came::add), "a tunnel to " + name);
            office.time.settle();
            office.gets(Json.map("t", "opened", "ref", office.last("open").get("ref"), "tid", (double) came.size()));
        }
        office.whom = Arrays.asList("C");
        office.meeting.refresh();
        office.time.settle();
        check(came.get(0).isClosed(), "the tunnel of the removed one");
        check(!came.get(1).isClosed(), "the tunnel of the other one");
        check(!office.meeting.open(fp("B"), came::add), "the removed one is not dialled");
        equal(Json.write(Json.map("t", "update", "peers", Collections.singletonList(fp("C")), "findable", false)), Json.write(office.last("update")), "what the server hears");
        office.meeting.stop();
    }

    private static void falseBox() {
        Device office = office();
        office.meeting.start();
        office.time.settle();
        office.gets(Json.map("t", "challenge", "v", 1.0, "n", "n1", "max", 2.0, "numbers", 1.0));
        office.gets(Json.map("t", "ready", "fp", fp("A"), "online", Collections.singletonList(entry("B", "C"))));
        check(!office.meeting.open(fp("B"), pipe -> {}), "a box key that B did not sign");
        Map<String, Object> right = entry("B", "B");
        right.put("t", "presence");
        right.put("online", true);
        office.gets(right);
        check(office.meeting.open(fp("B"), pipe -> {}), "its own one");
        office.meeting.stop();
    }

    // ------------------------------------------------------------------ nobody is locked out

    private static void silence() {
        Device office = office();
        office.meeting.start();
        office.time.until(office.time.at + 3_600_000); // it answers the upgrade and never speaks
        check(office.connects > 30 && office.connects < 60, "tries in an hour: " + office.connects);
        equal(0, office.said.size(), "words of this phone to a server that says nothing");
        office.hangs = true;
        office.line.close();
        office.time.until(office.time.at + 3_600_000); // no try to connect comes to an end
        equal(View.OFFLINE, office.meeting.waits(), "what the page says");
        check(office.connects > 60 && office.connects < 120, "tries in two hours: " + office.connects);
        office.hangs = false;
        office.time.until(office.time.at + Meeting.DIAL_MS + 40_000);
        office.stands();
        office.yes();
        office.meeting.stop();
        office.time.settle();
        equal(0, office.time.waiting(), "timers left after the end");
    }

    private static void away() {
        Device office = office();
        office.away = true;
        office.meeting.start();
        office.time.until(office.time.at + 3_600_000);
        check(office.connects > 115 && office.connects < 130, "tries in an hour: " + office.connects);
        office.away = false;
        office.time.until(office.time.at + 30_000);
        office.stands();
        office.yes();
        int before = office.connects;
        office.line.close();
        office.time.until(office.time.at + 1_000);
        equal(before + 1, office.connects, "after a connection that stood the first rest is a second again");
        office.meeting.stop();
    }

    private static void hour() {
        Device office = office();
        String me = office.phone.me(), root = office.phone.root();
        office.meeting.start();
        office.time.settle();
        long end = office.time.at + 3_600_000;
        String[] words = { "busy", "blocked", "" };
        for (int i = 0; office.time.at < end; i++) {
            if (office.line == null) { office.time.until(office.time.at + 1_000); continue; }
            if (office.last("hello") == null || !office.meeting.waits().equals(View.SOON) && office.count("take") == 0) office.stands();
            Map<String, Object> asked = office.last("take");
            String word = words[i % 3];
            if (asked != null && !word.isEmpty()) office.gets(Json.map("t", "error", "ref", asked.get("ref"), "code", word, "wait", 60.0));
            office.time.until(office.time.at + 61_000);
        }
        check(office.count("take") > 20, "asked again and again: " + office.count("take"));
        equal(null, office.last("have"), "it never had the number");
        equal(me, office.phone.me(), "its key");
        equal(root, office.phone.root(), "its root");
        for (Map<String, Object> said : office.said) check(!Boolean.TRUE.equals(said.get("findable")), "it lets nobody find it without a number");
        office.time.settle();
        if (!"take".equals(office.said.get(office.said.size() - 1).get("t"))) office.time.until(office.time.at + 61_000);
        office.yes();
        equal(Boolean.TRUE, office.last("update").get("findable"), "found once it has the number");
        office.meeting.stop();
    }

    private static void silentDisk() {
        Device office = office();
        office.phone.disk.silent = true;
        office.meeting.start();
        office.time.until(office.time.at + 60_000);
        equal(0, office.said.size(), "words while the record cannot be read");
        check(office.connects > 2, "it tries again: " + office.connects);
        office.phone.disk.silent = false;
        office.time.until(office.time.at + 31_000);
        office.stands();
        office.yes();
        office.whom = Arrays.asList("C");
        office.phone.disk.silent = true;
        int before = office.said.size();
        office.meeting.refresh();
        office.time.until(office.time.at + 60_000);
        equal(before, office.said.size(), "nothing is said of a list that cannot be read");
        check(office.line != null, "the connection stays");
        office.phone.disk.silent = false;
        office.time.until(office.time.at + Meeting.LOOK_MS);
        equal(Json.write(Collections.singletonMap("peers", Collections.singletonList(fp("C")))), Json.write(Collections.singletonMap("peers", office.last("update").get("peers"))), "told as soon as it can be read");
        office.meeting.stop();
    }

    private static void full() {
        Device office = office();
        office.meeting.start();
        office.time.settle();
        office.stands("B");
        List<Pipe> came = new ArrayList<>();
        office.meeting.open(fp("B"), came::add);
        office.time.settle();
        office.gets(Json.map("t", "opened", "ref", office.last("open").get("ref"), "tid", 1.0));
        came.get(0).sendText("one");
        check(!came.get(0).isClosed(), "a line with room");
        office.line.full = true;
        came.get(0).sendText("two");
        office.time.settle();
        check(came.get(0).isClosed(), "the tunnel goes");
        check(office.line != null, "the connection stays");
        equal(1.0, office.last("close").get("tid"), "and the server hears it");
        office.meeting.stop();
    }

    private static void found() {
        Device office = office();
        office.meeting.start();
        office.time.settle();
        office.stands();
        check(!office.reached.contains(true), "the server has not taken the number yet");
        office.yes();
        equal(true, office.reached.get(office.reached.size() - 1), "it has");
        office.gets(Json.map("t", "ask", "id", "one", "from", fp("guest"), "e", "first", "c", "word"));
        equal(1, office.knocks.size(), "a request");
        equal("first", office.knocks.get(0).e, "with what opens it");
        equal("word", office.knocks.get(0).c, "and its first word");
        office.gets(Json.map("t", "full"));
        equal(1, office.refused, "the server had no place for another");
        List<String> ends = new ArrayList<>();
        office.knocks.get(0).talk.hear(new JoinTalk.Ear() {
            @Override public void word(String word) { throw new AssertionError("a word nobody said"); }
            @Override public void end(String code) { ends.add(code); }
        });
        office.line.close();
        office.time.settle();
        equal(false, office.reached.get(office.reached.size() - 1), "the connection is gone");
        equal(Collections.singletonList(JoinWords.UNAVAILABLE), ends, "and the request with it");
        office.time.until(office.time.at + 1_000);
        office.stands();
        equal(false, office.reached.get(office.reached.size() - 1), "a new connection, and the number is not asked for yet");
        office.yes();
        equal(true, office.reached.get(office.reached.size() - 1), "there again");
        office.meeting.stop();
    }

    private static void wakes() {
        Device office = office();
        office.away = true;
        office.meeting.start();
        office.time.until(office.time.at + 600_000);
        office.away = false;
        int before = office.connects;
        office.meeting.wake();
        equal(before + 1, office.connects, "tries after the wake");
        office.meeting.wake();
        equal(before + 1, office.connects, "one under way stays the only one");
        office.time.settle();
        office.stands();
        office.meeting.wake();
        equal(before + 1, office.connects, "a connection that stands stays");
        office.meeting.stop();
        office.meeting.wake();
        office.time.until(office.time.at + 60_000);
        equal(before + 1, office.connects, "after the end");
    }

    private static void stops() {
        Device office = office();
        office.hangs = true;
        office.meeting.start();
        office.time.settle();
        office.meeting.stop();
        Time.End[] late = office.time.pipe();
        office.waiting.accept(late[0]);
        check(late[0].isClosed(), "a pipe that comes after the end");
        office.time.until(office.time.at + 3_600_000);
        equal(1, office.connects, "tries");
        equal(0, office.time.waiting(), "timers left");
        Device other = office();
        other.meeting.start();
        other.time.settle();
        other.stands("B");
        other.meeting.stop();
        int before = other.said.size();
        other.meeting.refresh();
        check(!other.meeting.open(fp("B"), pipe -> {}), "a tunnel after the end");
        other.time.until(other.time.at + 3_600_000);
        equal(before, other.said.size(), "words after the end");
        equal(0, other.time.waiting(), "timers left");
    }
}
