// The PC meeting vectors plus Android discovery, direct channels, and recovery.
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
        tests.put("a direct hello is handed off exactly once and replies stay on that channel", one -> direct());
        tests.put("a mismatched hello, oversized first word or old tunnel cannot open a line", one -> strangers());
        tests.put("two unproved lines per device, and a slot comes back on close", one -> places());
        tests.put("only an online pin gets an introduction; a refusal or timeout gives no pipe", one -> opens());
        tests.put("a removed pin is not introduced", one -> loses());
        tests.put("a box key another key signed is never dialled", one -> falseBox());
        tests.put("the server says nothing for an hour, then takes this phone in", one -> silence());
        tests.put("the server is not there for an hour: the rests grow to half a minute, and it is found again", one -> away());
        tests.put("busy, blocked and silent for an hour: the same key and the same root", one -> hour());
        tests.put("the record cannot be read when the connection begins, and later when the list changes", one -> silentDisk());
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
        final PlayedMeeting rtc;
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
        final List<Pipe> channels = new ArrayList<>();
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
            rtc = new PlayedMeeting(time);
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
                if (!pipe.isClosed()) {
                    Map<String,Object> frame = Json.object(text);
                    check(!Arrays.asList("open","pair","ask","say","end").contains(frame.get("t")), "no data on discovery");
                    said.add(frame);
                    does("says", text);
                }
                pipe.sendText(text);
            }
            @Override public void sendBinary(byte[] data) { throw new AssertionError("no binary on discovery"); }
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
        @Override public void incoming(Pipe pipe) { channels.add(pipe); }
        @Override public void ask(ServerTalks.Knock knock) { knocks.add(knock); }
        @Override public void full() { refused++; }
        @Override public void reached(boolean at) { reached.add(at); }
        @Override public void other() { other.run(); }
        @Override public void changed() { does("waits", meeting.waits() == null ? "nothing" : meeting.waits()); }

        // ---------------------------------------- the server's side

        void call(String from, Consumer<Pipe> opened) {
            rtc.call(frame -> line.sendText(Json.write(frame)), pub(from), opened);
            time.settle();
            Map<String,Object> reply = last("intro");
            check("answer".equals(reply.get("op")), "an SDP answer");
            rtc.intro(reply, null, null);
            time.settle();
        }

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
            gets(Json.map("t", "ready", "directOnly", true, "fp", fp("A"), "online", there));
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

    private static Device standing() {
        Device office = office();
        office.meeting.start();
        office.time.settle();
        office.stands("B");
        office.yes();
        return office;
    }

    private static String hello(String name) { return Json.write(Json.map("t","hello","pub",pub(name))); }

    private static Pipe.Listener ear(List<String> heard) {
        return new Pipe.Listener() {
            @Override public void message(byte[] data, boolean text) { heard.add(new String(data, StandardCharsets.UTF_8)); }
            @Override public void closed() { heard.add("closed"); }
        };
    }

    private static void direct() {
        Device office = standing();
        List<String> here = new ArrayList<>(), there = new ArrayList<>();
        office.call("B", pipe -> { pipe.listen(ear(there)); pipe.sendText(hello("B")); });
        equal(1, office.channels.size(), "one direct channel");
        Pipe channel = office.channels.get(0);
        check(channel.direct(), "direct");
        channel.listen(ear(here));
        equal(Collections.singletonList(hello("B")), here, "the first hello");
        int before = office.said.size();
        channel.sendText(hello("A"));
        office.time.settle();
        equal(Collections.singletonList(hello("A")), there, "the reply");
        equal(before, office.said.size(), "discovery heard nothing");
        channel.close();
        office.time.settle();
        equal("closed", there.get(1), "the peer hears the end");
        office.meeting.stop();
    }

    private static void strangers() {
        Device office = standing();
        office.gets(Json.map("t","open","tid",1.0,"from",fp("B")));
        office.call("B", pipe -> pipe.sendText(hello("C")));
        office.call("B", pipe -> pipe.sendText(hello("B") + String.join("", Collections.nCopies(Pipe.UNPROVED," "))));
        equal(0, office.channels.size(), "no handoff");
        office.meeting.stop();
    }

    private static void places() {
        Device office = standing();
        List<Pipe> waiting = new ArrayList<>();
        for (int i = 0; i < 3; i++) office.call("B", waiting::add);
        check(waiting.get(2).isClosed(), "the third unproved line ends");
        waiting.get(0).close();
        office.time.settle();
        office.call("B", pipe -> pipe.sendText(hello("B")));
        equal(1, office.channels.size(), "a place came back");
        office.channels.get(0).close();
        office.meeting.stop();
    }

    private static void opens() {
        Device office = standing();
        List<Pipe> came = new ArrayList<>();
        office.time.direct = true;
        check(!office.meeting.open(fp("C"), came::add), "not online");
        check(office.meeting.open(fp("B"), came::add), "online");
        office.time.settle();
        Map<String,Object> asked = office.last("intro");
        equal(fp("B"), asked.get("to"), "whom it asks for");
        equal("offer", asked.get("op"), "an SDP offer");
        office.gets(Json.map("t","number","ref",asked.get("ref"),"yes",true));
        check(came.isEmpty(), "an unrelated answer");
        office.time.expect(1);
        office.gets(Json.map("t","error","ref",asked.get("ref"),"code","unavailable"));
        equal(Collections.singletonList(null), came, "refused");
        office.meeting.open(fp("B"), came::add);
        office.time.until(office.time.at + Meeting.OPEN_MS);
        equal(Arrays.asList(null,null), came, "no answer");
        office.meeting.stop();
    }

    private static void loses() {
        Device office = standing();
        office.whom = Arrays.asList("C");
        office.meeting.refresh();
        check(!office.meeting.open(fp("B"), pipe -> {}), "a removed pin");
        equal(Collections.singletonList(fp("C")), office.last("update").get("peers"), "updated pins");
        office.meeting.stop();
    }

    private static void falseBox() {
        Device office = office();
        office.meeting.start();
        office.time.settle();
        office.gets(Json.map("t", "challenge", "v", 1.0, "n", "n1", "max", 2.0, "numbers", 1.0));
        office.gets(Json.map("t", "ready", "directOnly", true, "fp", fp("A"), "online", Collections.singletonList(entry("B", "C"))));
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

    private static void found() {
        Device office = office();
        office.meeting.start();
        office.time.settle();
        office.stands();
        check(!office.reached.contains(true), "the server has not taken the number yet");
        office.yes();
        equal(true, office.reached.get(office.reached.size() - 1), "it has");
        office.gets(Json.map("t", "ask", "id", "one", "from", fp("guest"), "e", "first", "c", "word"));
        equal(0, office.knocks.size(), "an old forwarded ask is ignored");
        JoinSeal.Opened keys = JoinSeal.open(Crypto.b64url(office.box[1]));
        String word = SealedTalk.sealed(keys.cipher, Json.map("ask",Json.map("key",pub("guest"))));
        office.call("guest", pipe -> pipe.sendText(Json.write(Json.map("t","ask","e",keys.e,"c",word))));
        equal(1, office.knocks.size(), "a direct request");
        equal(keys.e, office.knocks.get(0).e, "with what opens it");
        equal(word, office.knocks.get(0).c, "and its first word");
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
        check(!other.meeting.open(fp("B"), pipe -> {}), "a channel after the end");
        other.time.until(other.time.at + 3_600_000);
        equal(before, other.said.size(), "words after the end");
        equal(0, other.time.waiting(), "timers left");
    }
}
