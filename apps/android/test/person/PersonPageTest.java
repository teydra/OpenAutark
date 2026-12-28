package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * What the page sees of My ID (the shapes of the desktop's shared/model/my-id.ts), what the person's presses do, how the number is taken,
 * and that none of it is there while My ID is off.
 */
public final class PersonPageTest {
    private static final Notes.Card HERE = new Notes.Card("This phone", Notes.Card.PHONE);
    private static final Set<String> ANSWER = new HashSet<>(Arrays.asList("is", "number", "waits", "devices", "companies", "outBy", "news", "asking", "quiet", "joining", "from", "twin"));
    private static final Set<String> DEVICE = new HashSet<>(Arrays.asList("key", "name", "kind", "here", "online", "lastSeen", "left", "behind"));
    private static final Set<String> NEWS = new HashSet<>(Arrays.asList("id", "at", "what", "device", "by", "agent"));

    public static void main(String[] args) {
        whileItIsOffNothingIsAsked();
        aNewPhoneAsks();
        aKeyThatIsShutIsNotLost();
        theListAsThePageSeesIt();
        somebodyAsksToComeIn();
        outAndLeft();
        whenThePhoneSpeaks();
        yesOnlyWhereItMayBe();
        theNumberIsTaken();
        aNumberSomebodyElseHas();
        aServerThatIsSilentCostsNothing();
        aDiskThatFailsWhileTheNumberIsTaken();
        System.out.println("person page: " + People.assertions + " checks");
    }

    /** The answer to myId.get, with the shape of every field checked. */
    private static Map<String, Object> page(Phone phone, View.Now now) {
        Map<String, Object> answer = new View(phone.store.look(), new Notes(phone.disk).read(), HERE).of(now);
        answer = Json.object(Json.write(answer)); // as it goes to the page
        for (String field : Arrays.asList("is", "devices", "companies", "news")) check(answer.containsKey(field), "always there: " + field);
        check(ANSWER.containsAll(answer.keySet()), "no other field: " + answer.keySet());
        for (Object row : (List<?>) answer.get("devices")) check(DEVICE.containsAll(((Map<?, ?>) row).keySet()), "no other field of a device");
        for (Object row : (List<?>) answer.get("news")) check(NEWS.containsAll(((Map<?, ?>) row).keySet()), "no other field of a line of news");
        check(answer.get("number") == null || PersonProof.isNumber((String) answer.get("number")), "a number has nine digits");
        return answer;
    }

    private static View.Now now() {
        View.Now now = new View.Now();
        now.opened = true;
        now.companies = 2;
        return now;
    }

    private static Map<?, ?> row(Object rows, int at) { return (Map<?, ?>) ((List<?>) rows).get(at); }
    private static int size(Object rows) { return ((List<?>) rows).size(); }

    private static void whileItIsOffNothingIsAsked() {
        check(Parts.ON, "My ID is on in the app");
        equal(null, Parts.open(false, () -> { throw new AssertionError("a folder"); }, () -> { throw new AssertionError("a key store"); }, () -> { throw new AssertionError("the time"); },
                length -> { throw new AssertionError("a key"); }), "off: nothing is there, and nothing is asked for");
        Phone phone = new Phone();
        Parts parts = Parts.open(true, () -> phone.disk, () -> phone.seal, () -> phone.clock, length -> new byte[length]);
        equal(Look.Is.NONE, parts.store.look().is, "on: it looks");
        check(phone.disk.files.isEmpty(), "and looking makes nothing");
    }

    private static void aNewPhoneAsks() {
        Phone phone = new Phone();
        Map<String, Object> answer = page(phone, now());
        equal("ask", answer.get("is"), "a phone never answers by itself whether it is the first");
        equal(0, size(answer.get("devices")), "no device");
        equal(null, answer.get("waits"), "and waits for nothing");
        equal(Acts.Start.QUIET, Acts.start(phone.store.look(), new Notes(phone.disk), phone.clock), "it says nothing to anybody");
        check(phone.disk.files.isEmpty(), "nothing is made before the person said yes");
    }

    private static void aKeyThatIsShutIsNotLost() {
        Phone phone = Phone.begun();
        String me = phone.me();
        phone.start();
        phone.seal.busy = true;
        PersonStore.Speaking speaking = phone.store.speak(false);
        equal(PersonStore.Silent.SEALED, speaking.why, "it does not open now");
        View.Now shut = now();
        shut.silent = speaking.why;
        shut.opened = false;
        equal("sealed", page(phone, shut).get("is"), "the page says so");
        equal("unavailable: The key of this device can't be opened right now. Try again in a minute.",
            Phone.refusal(() -> Acts.leavesFirst(phone.store.look(), PersonStore.Silent.SEALED, false, false)), "a press alone changes nothing");
        check(!Acts.leavesFirst(phone.store.look(), PersonStore.Silent.SEALED, true, false), "the person may still go on without it");
        phone.seal.busy = false;
        View.Now soon = now();
        soon.opened = false;
        Map<String, Object> answer = page(phone, soon);
        equal("in", answer.get("is"), "before its key was looked at it is in");
        equal("soon", answer.get("waits"), "and has no number yet");
        phone.speak();
        equal(me, phone.me(), "a minute later it is the same key");
        equal("in", page(phone, now()).get("is"), "and still in");
        phone.seal.forget();
        phone.start();
        View.Now copy = now();
        copy.silent = phone.store.speak(false).why;
        equal("sealed", page(phone, copy).get("is"), "a key store that has no such key: asked once more first");
        phone.clock += PersonStore.SECOND_LOOK_MS;
        copy.silent = phone.store.speak(false).why;
        equal("copied", page(phone, copy).get("is"), "it says so again: a copy of another phone");
        equal("conflict: This phone already has a My ID.", Phone.refusal(() -> Acts.leavesFirst(phone.store.look(), copy.silent, false, false)), "a press alone changes nothing");
        check(!Acts.leavesFirst(phone.store.look(), copy.silent, true, false), "the person may go on without it, and it cannot sign that it leaves");
        phone.disk.files.put(PersonRecord.FILE, new byte[] { 1, 2, 3 });
        phone.start();
        equal("lost", page(phone, now()).get("is"), "a record nobody can read");
    }

    private static void somebodyAsksToComeIn() {
        Phone phone = Phone.begun();
        Map<String, Object> answer = page(phone, now());
        check(!answer.containsKey("asking") && !answer.containsKey("quiet"), "nobody asks");
        View.Now now = now();
        now.asking = new Desk.State(2, "both", 700L, false, false, false);
        now.group = "g1";
        now.waiting = "e1";
        now.checking = true;
        Map<String, Object> asks = Json.object(Json.write(Json.map("count", 2, "kind", "both", "until", 700)));
        equal(asks, page(phone, now).get("asking"), "how many ask, and until when");
        now.digits = true;
        asks.put("entry", Json.map("group", "g1", "waiting", "e1", "checking", true));
        equal(asks, page(phone, now).get("asking"), "the page where the person types also hears which entry it is");
        now.waiting = null;
        now.checking = false;
        now.asking = new Desk.State(1, "pc", 900L, true, true, true);
        now.quiet = true;
        answer = page(phone, now);
        asks = Json.object(Json.write(Json.map("count", 1, "kind", "pc", "until", 900, "scanned", true, "full", true)));
        asks.put("entry", Json.map("group", "g1"));
        equal(asks, answer.get("asking"), "scanned, and no place for another");
        equal(true, answer.get("quiet"), "new requests make no sound");
    }

    private static void theListAsThePageSeesIt() {
        Phone phone = Phone.begun();
        Notes notes = new Notes(phone.disk);
        Phone second = joined(phone);
        phone.clock += 1000;
        Phone third = joined(second);
        phone.speaker.take(second.me(), Phone.values(second.store.look().list.entries));
        notes.change(kept -> {
            kept.cards.put(second.me(), new Notes.Card("Home PC", Notes.Card.PC).itsOwn());
            kept.heard.put(second.me(), 7L);
        });
        View.Now now = now();
        now.waits = View.OFFLINE;
        now.online = second.me()::equals;
        Map<String, Object> answer = page(phone, now);
        equal("in", answer.get("is"), "in");
        equal(2.0, answer.get("companies"), "companies");
        equal(null, answer.get("number"), "no digits before the server said yes");
        equal("offline", answer.get("waits"), "why");
        equal(Json.object(Json.write(Json.map("key", phone.me(), "name", "This phone", "kind", "phone", "here", true))), row(answer.get("devices"), 0), "this phone first");
        equal(Json.object(Json.write(Json.map("key", second.me(), "name", "Home PC", "kind", "pc", "online", true, "lastSeen", 7))), row(answer.get("devices"), 1), "a device that is there");
        equal(Json.object(Json.write(Json.map("key", third.me()))), row(answer.get("devices"), 2), "one nobody has named yet");
        equal("", row(answer.get("news"), 0).get("device"), "the newest first");
        equal("Home PC", row(answer.get("news"), 0).get("by"), "with who did it");
        equal("Home PC", row(answer.get("news"), 1).get("device"), "then the one before");
        equal("This phone", row(answer.get("news"), 1).get("by"), "by this phone");

        View view = new View(phone.store.look(), notes.read(), HERE);
        List<Object> falls = view.falls(second.me());
        equal(1, falls.size(), "one falls with it");
        equal(third.me(), row(falls, 0).get("key"), "the one it let in");
        equal("Home PC", row(falls, 0).get("by"), "and who let it in");
        equal(phone.clock, row(falls, 0).get("seen"), "since when");

        Acts acts = new Acts(phone.speaker, notes);
        equal(Speaker.NotRemoved.CHANGED, acts.remove(second.me(), Collections.emptyList(), Collections.emptyList()), "another list came: ask again");
        equal(3, phone.store.look().list.standing().in.size(), "and nobody is out");
        equal(null, acts.remove(second.me(), Collections.singletonList(third.me()), Collections.singletonList(third.me())), "the person keeps one");
        answer = page(phone, now());
        equal(2, size(answer.get("devices")), "one is gone, the kept one is there");
        equal(true, row(answer.get("devices"), 1).get("behind"), "and does not know it yet");
        equal(Speaker.NotRemoved.CHANGED, acts.remove(second.me(), Collections.emptyList(), Collections.emptyList()), "twice: the one it let in is asked about again");
        equal(null, acts.remove(third.me(), Collections.emptyList(), Collections.emptyList()), "now that one too");
        String left = Arrays.toString(phone.record());
        equal("not_found: This device is not in your list any more.", Phone.refusal(() -> acts.remove(third.me(), Collections.emptyList(), Collections.emptyList())), "twice is no harm");
        equal(left, Arrays.toString(phone.record()), "and writes nothing");
    }

    private static void outAndLeft() {
        Phone phone = Phone.begun();
        Phone second = joined(phone);
        Notes notes = new Notes(second.disk);
        notes.change(kept -> kept.cards.put(phone.me(), new Notes.Card("Home PC", Notes.Card.PC)));
        phone.speaker.remove(second.me(), Collections.emptyList(), Collections.emptyList());
        phone.tells(second);
        Map<String, Object> answer = page(second, now());
        equal("out", answer.get("is"), "out");
        equal("Home PC", answer.get("outBy"), "by whom");
        equal(0, size(answer.get("devices")), "it sees no device any more");
        equal(null, answer.get("number"), "and no number");

        Phone third = joined(phone);
        Notes its = new Notes(third.disk);
        Acts acts = new Acts(third.speaker, its);
        String leaving = acts.leave();
        equal("left", page(third, now()).get("is"), "left");
        equal(Acts.Start.SPEAK, Acts.start(third.store.look(), its, third.clock), "it still tells the others");
        equal(Acts.Start.SPEAK, Acts.start(third.store.look(), its, third.clock + 30 * Phone.DAY - 1), "for thirty days");
        equal(Acts.Start.QUIET, Acts.start(third.store.look(), its, third.clock + 30 * Phone.DAY), "and not longer");
        equal(Acts.Start.SPEAK, Acts.start(third.store.look(), its, third.clock - 365 * Phone.DAY), "a clock that was set back ends nothing");
        List<String> there = Collections.singletonList(phone.me());
        check(acts.known(leaving, there, key -> false), "nobody is online: no need to wait");
        check(!acts.known(leaving, there, key -> true), "one that is there has not heard it");
        its.change(kept -> kept.knows.get(leaving).add(phone.me()));
        check(acts.known(leaving, there, key -> true), "now it has");
        equal(Acts.Start.QUIET, Acts.start(third.store.look(), its, third.clock), "nobody is left to tell");
        phone.speaker.take(third.me(), Phone.values(third.store.look().list.entries));
        List<?> devices = (List<?>) page(phone, now()).get("devices");
        equal((double) phone.clock, row(devices, 1).get("left"), "the others see the day it left");
        equal(Look.Is.IN, phone.is(), "and are still in");
    }

    private static void whenThePhoneSpeaks() {
        Phone phone = Phone.begun();
        equal(Acts.Start.SPEAK, Acts.start(phone.store.look(), new Notes(phone.disk), phone.clock + 365 * Phone.DAY), "in: it speaks, though there is nobody else");
        Phone next = new Phone();
        next.speak();
        next.speaker.newKey();
        next.speaker.joinBy(phone.root(), phone.me(), com.teydralab.autark.android.relay.Crypto.b64url(com.teydralab.autark.android.relay.Crypto.random(16)));
        next.start();
        equal(Acts.Start.SPEAK_ANEW, Acts.start(next.store.look(), new Notes(next.disk), next.clock), "its word to join went out: it waits for the list");
    }

    private static void yesOnlyWhereItMayBe() {
        Phone phone = new Phone();
        check(!Acts.leavesFirst(phone.store.look(), null, false, false), "a new phone just begins");
        equal("conflict: This phone is joining a My ID right now.", Phone.refusal(() -> Acts.leavesFirst(phone.store.look(), null, true, true)), "not while it joins");
        Acts.begin(phone.speak(), phone.store.look());
        String root = phone.root();
        equal("conflict: This phone already has a My ID.", Phone.refusal(() -> Acts.leavesFirst(phone.store.look(), null, false, false)), "not beside another one");
        check(Acts.leavesFirst(phone.store.look(), null, true, false), "in its place: it leaves that first");
        equal(root, phone.root(), "asking changes nothing");

        phone.disk.files.put(PersonRecord.FILE, new byte[] { 1, 2, 3 });
        phone.start();
        equal(Look.Is.DAMAGED, phone.is(), "a record nobody can read");
        Acts.begin(phone.speak(), phone.store.look());
        equal(Look.Is.IN, phone.is(), "the person begins anew");
        check(!root.equals(phone.root()), "with another My ID");

        byte[] newer = Crypto.utf8("autark-my-id 2 something else\nthat this app does not know");
        phone.disk.files.put(PersonRecord.FILE, newer);
        phone.start();
        try {
            Acts.leavesFirst(phone.store.look(), null, true, false);
            throw new AssertionError("a newer app's record is no reason to begin anew");
        } catch (RecordError kept) { equal(RecordError.Unusable.NEWER, kept.is, "a newer app wrote it"); }
        check(Arrays.equals(newer, phone.record()), "it stays as it is");
    }

    // ------------------------------------------------------------------ the number

    /** A meeting server that says what the test tells it to. */
    private static final class Server implements TakeNumber.Ask {
        final List<String> asked = new ArrayList<>();
        final List<Object> answers = new ArrayList<>();
        @Override public void ask(String command, Map<String, Object> person, java.util.function.Consumer<TakeNumber.Reply> answer) {
            asked.add(command);
            check(!Json.write(person).contains("card"), "the server hears no name");
            Object next = answers.isEmpty() ? null : answers.remove(0);
            answer.accept(next == null ? null : next instanceof Boolean ? new TakeNumber.Reply((Boolean) next, 0) : new TakeNumber.Reply(null, (Integer) next));
        }
    }

    private static TakeNumber.Took round(Phone phone, Server server, Object... answers) {
        server.asked.clear();
        server.answers.clear();
        server.answers.addAll(Arrays.asList(answers));
        List<TakeNumber.Took> took = new ArrayList<>();
        new TakeNumber(phone.store, phone.speaker, new Notes(phone.disk), () -> phone.clock, server).round(took::add);
        equal(1, took.size(), "one end");
        return took.get(0);
    }

    private static void theNumberIsTaken() {
        Phone phone = Phone.begun();
        Server server = new Server();
        equal(TakeNumber.Is.SOON, round(phone, server, true, false).is, "taken, but not known under it");
        equal(null, page(phone, now()).get("number"), "one yes is not enough");
        equal(TakeNumber.Is.HAVE, round(phone, server, true, true).is, "both");
        equal(Arrays.asList("take", "have"), server.asked, "first take, then have");
        Map<String, Object> answer = page(phone, now());
        equal(PersonProof.numberOf(PersonProof.longOf(phone.root())), answer.get("number"), "now it is shown");
        equal(null, answer.get("waits"), "and nothing waits");
        round(phone, server, true);
        equal(Collections.singletonList("have"), server.asked, "the next time it only says that it has it");
        Phone second = joined(phone);
        round(second, server, true);
        equal(Collections.singletonList("have"), server.asked, "only the first device takes it");
        equal(TakeNumber.Is.NONE, round(speaking(new Phone()), server).is, "a phone in no My ID asks nothing");
        equal(Collections.emptyList(), server.asked, "really nothing");
    }

    private static void aNumberSomebodyElseHas() {
        Phone phone = Phone.begun();
        Server server = new Server();
        for (int i = 1; i < TakeNumber.MAX_TAKEN; i++) {
            String root = phone.root();
            equal(TakeNumber.Is.OTHER, round(phone, server, false).is, "a new one");
            check(!root.equals(phone.root()), "another root");
            equal(Look.Is.IN, phone.is(), "in it");
        }
        String root = phone.root();
        TakeNumber.Took took = round(phone, server, false);
        equal(TakeNumber.Is.SOON, took.is, "then it waits");
        equal(3_600_000L, took.ms, "for an hour");
        round(phone, server, true, true);
        equal(Collections.emptyList(), server.asked, "a server that always says no is not asked all day");
        equal(root, phone.root(), "and the My ID stays");
        phone.clock += Phone.DAY;
        equal(TakeNumber.Is.HAVE, round(phone, server, true, true).is, "the next day it goes on");

        Phone two = Phone.begun();
        Phone second = joined(two);
        root = two.root();
        equal(TakeNumber.Is.SOON, round(two, server, false).is, "no number for a My ID with two devices");
        equal(root, two.root(), "is no reason to throw it away");
        check(two.store.look().list.standing().in.contains(second.me()), "nobody falls out");
    }

    private static void aServerThatIsSilentCostsNothing() {
        Phone phone = Phone.begun();
        Server server = new Server();
        round(phone, server, true, true);
        String record = Arrays.toString(phone.record());
        for (int minute = 0; minute < 60; minute++) {
            phone.clock += 60_000;
            Object answer = minute % 3 == 0 ? null : minute % 3 == 1 ? (Object) 60 : (Object) 0;
            TakeNumber.Took took = round(phone, server, answer);
            equal(answer == null ? TakeNumber.Is.OFFLINE : TakeNumber.Is.SOON, took.is, "silent or busy");
            equal(answer == null ? 5_000L : answer.equals(60) ? 60_000L : 30_000L, took.ms, "when it asks again");
        }
        equal(record, Arrays.toString(phone.record()), "an hour of that changes nothing");
        equal(PersonProof.numberOf(PersonProof.longOf(phone.root())), page(phone, now()).get("number"), "the number is still shown");
        equal(3_600_000L, round(phone, server, 1_000_000).ms, "it never waits longer than an hour");
        for (String text : Arrays.asList("{}", "{\"t\":\"number\",\"yes\":1}", "{\"t\":\"error\",\"yes\":true}", "{\"t\":\"error\",\"wait\":\"x\"}")) {
            TakeNumber.Reply reply = TakeNumber.Reply.in(Json.object(text));
            check(reply.yes == null && reply.wait == 0, "no yes and no no: " + text);
        }
        equal(true, TakeNumber.Reply.in(Json.object("{\"t\":\"number\",\"yes\":true}")).yes, "a yes");
        equal(12.0, TakeNumber.Reply.in(Json.object("{\"t\":\"error\",\"wait\":12}")).wait, "a wait");
    }

    private static void aDiskThatFailsWhileTheNumberIsTaken() {
        Phone phone = Phone.begun();
        Server server = new Server();
        String root = phone.root();
        phone.disk.full = true;
        TakeNumber.Took took = round(phone, server, false);
        equal(TakeNumber.Is.SOON, took.is, "somebody else has it, but no new one can be written");
        equal(30_000L, took.ms, "so it tries again soon");
        equal(root, phone.root(), "and stays what it was");
        phone.disk.full = false;
        phone.disk.silent = true;
        equal(TakeNumber.Is.SOON, round(phone, server, true, true).is, "a disk that does not answer");
        equal(Collections.emptyList(), server.asked, "the server is not asked without a record");
        phone.disk.silent = false;
        equal(TakeNumber.Is.HAVE, round(phone, server, true, true).is, "afterwards it goes on");
        equal(root, phone.root(), "with the same My ID");
    }

    private static Phone speaking(Phone phone) { phone.speak(); return phone; }

    private static Phone joined(Phone by) {
        Phone phone = speaking(new Phone());
        by.lets(phone);
        return phone;
    }
}
