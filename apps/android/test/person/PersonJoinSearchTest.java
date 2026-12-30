// A new device that searches while its digits stand (My ID, joining), after sleep and with answers that come late: the same tests as the
// desktop's test/unit/person/join-search.test.ts. The shared cases move the clock step by step, so what sleep does stands here.
// Each runs twice: with a server that answers in the same moment, and with one that answers a step later.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DigitProof;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

public final class PersonJoinSearchTest {
    private static final long START = 1_800_000_000_000L;
    private static final long SECOND = 1_000;
    private static final Runnable NOTHING = () -> {};

    /** The server answers a search in the same moment. */
    private static boolean atOnce;

    public static void main(String[] args) {
        for (int way = 0; way < 2; way++) {
            atOnce = way == 1;
            firstReplyTooLate();
            replyAfterSleep();
            lateEmptyList();
            justInTime();
            clockSetBack();
            wakesLate();
            digitsThatRanOut();
            shortRetry();
            mixedVersions();
            lostIsAskedAnew();
            aHundredAnswers();
            rightOneFirst();
            eightAtOnce();
        }
        passedOn();
        System.out.println("person join search: 14 tests, " + People.assertions + " checks ok");
    }

    /** What the server says to one search. */
    private interface Says { void to(Run run, JoinFinds.Answer then); }

    /** An answer that waits until the test lets it go. */
    private static final class Held {
        private Runnable reply;
        void holds(Runnable reply) { this.reply = reply; }
        void lets() {
            if (reply == null) throw new AssertionError("nobody waits for this answer");
            reply.run();
        }
    }

    /** A run whose searches the server answers with `says`, one after the other; the last answer stays. */
    private static final class Run implements JoinFinds.Server {
        final Time time = new Time(START);
        /** So far the clock was set back; the timers run on. */
        long back;
        int changes;
        boolean right;
        JoinStop stopped;
        /** When each search came to the server, from the start on. */
        final List<Long> at = new ArrayList<>();
        final Tries tries = new Tries(new Phone().disk, this::now);
        final JoinRequest request;
        final JoinSearch search;
        private final String number;
        private final Says[] says;

        Run(String number, JoinFinds.Around near, Says... says) {
            this.number = number;
            this.says = says;
            JoinRequest.To to = JoinRequest.To.number(number);
            request = new JoinRequest(to, People.pub("a new device"), tries, this::now, time, () -> changes++, new JoinRequest.Outcome() {
                @Override public void right(JoinRequest.Right with) { right = true; search().stop(); }
                @Override public void stopped(JoinStop why) { if (stopped == null) stopped = why; search().stop(); }
            }, DigitProof.newDigits(), null);
            search = new JoinSearch(to, this, request, near, this::now, time, why -> {
                stopped = why;
                search().stop();
                request().cancel(JoinWords.CANCELLED);
            }, JoinSearch.MISSES);
            search.run();
            time.settle();
        }

        private JoinSearch search() { return search; }
        private JoinRequest request() { return request; }
        private long now() { return time.at - back; }
        private void soon(Runnable work) { if (atOnce) work.run(); else time.post(work); }

        @Override public void ready(long ms, Consumer<Boolean> then) { soon(() -> then.accept(true)); }
        @Override public void find(String number, JoinFinds.Answer then) {
            at.add(time.at - START);
            Says one = says[Math.min(at.size(), says.length) - 1];
            soon(() -> one.to(this, then));
        }
        @Override public void wake() {}
        @Override public void stop() {}

        /** The time passes, and whatever it brings is done. */
        void pass(long ms) { time.until(time.at + ms); }
        /** The time passes while everything that is due waits. */
        void sleep(long ms) { time.at += ms; }
        /** An answer comes, before any timer that is due. */
        void lets(Held held) { held.lets(); time.settle(); }
        boolean shows() { return request.digits() != null; }
        JoinStop.Why why() { return stopped == null ? null : stopped.why; }
        /** How many wrong ones stand on the disk for this number: as many as are missing until it rests. Asked once, at the end. */
        int guesses() {
            int more = 0;
            for (; tries.rest(number) == 0; more++) People.check(tries.wrong(number), "it is written down");
            return Tries.WRONG_IN_A_ROW - more;
        }

        void busy() { People.equal(JoinStop.Why.BUSY, stopped == null ? null : stopped.why, "nobody vouches for the digits any more"); }
        void searched(Long... wanted) { People.equal(Arrays.asList(wanted), at, "when it searched"); }
    }

    private static final Says NO_ANSWER = (run, then) -> {};

    /** So many devices of one person. */
    private static PlayedOld[] some(int count) {
        PlayedOld[] made = new PlayedOld[count];
        Phone first = Phone.begun();
        for (int i = 0; i < count; i++) {
            Phone one = first;
            if (i > 0) { one = new Phone(); one.speak(); first.lets(one); }
            made[i] = new PlayedOld("device " + i, one, "192.168.1." + (10 + i));
        }
        return made;
    }

    private static Found found(PlayedOld... devices) {
        List<Object> entries = new ArrayList<>();
        for (PlayedOld one : devices) entries.add(one.entry());
        Found found = Found.in(Json.map("root", devices[0].root(), "entries", entries), devices[0].number(), Signatures::fits);
        if (found == null || found.devices.size() != devices.length) throw new AssertionError("the devices stand for this number");
        return found;
    }

    /** What becomes of the request to one device; null: the server hands it on. */
    private interface Asked { void ask(Run run, PlayedOld device, JoinRequest.First first, JoinRequest.Reply then); }

    private static void handsOn(Run run, PlayedOld device, JoinRequest.First first, JoinRequest.Reply then) {
        JoinTalk[] talk = PlayedNew.talk(run.time::post);
        device.knock(talk[1], first.scanned, first.e, first.c, false);
        then.talk(talk[0]);
    }

    private static Says names(Asked asked, PlayedOld... devices) {
        return (run, then) -> then.found(found(devices), JoinRequest.By.SERVER, (fp, first, reply) -> {
            for (PlayedOld one : devices) if (one.fp().equals(fp)) { asked.ask(run, one, first, reply); return; }
            throw new AssertionError("it asks only whom the server named");
        });
    }
    private static Says names(PlayedOld... devices) { return names(PersonJoinSearchTest::handsOn, devices); }

    /** The server names them all, and the answer about `slow` waits. */
    private static Says namesSlow(Held held, PlayedOld slow, PlayedOld... devices) {
        return names((run, device, first, then) -> {
            if (device != slow) { handsOn(run, device, first, then); return; }
            JoinTalk[] talk = PlayedNew.talk(run.time::post);
            device.knock(talk[1], first.scanned, first.e, first.c, false);
            held.holds(() -> then.talk(talk[0]));
        }, devices);
    }

    /** The first answer comes fifteen seconds after its search began, before the timer that was due: no digits, not even for a moment. */
    private static void firstReplyTooLate() {
        PlayedOld a = some(1)[0];
        Held late = new Held();
        Run run = new Run(a.number(), null, namesSlow(late, a, a));
        run.sleep(15 * SECOND);
        run.lets(late);
        People.equal(0, run.changes, "the screen heard of no digits");
        People.check(!run.shows(), "none stand there");
        People.check(run.stopped != null, "it is over");
        run.pass(0);
        run.searched(0L);
    }

    /** An answer that waited while the phone slept does not renew a search whose time had gone. */
    private static void replyAfterSleep() {
        PlayedOld[] two = some(2);
        Held late = new Held();
        Run run = new Run(two[0].number(), null, names(two[0]), namesSlow(late, two[1], two));
        run.pass(10 * SECOND);
        People.check(run.shows(), "the digits stand");
        run.sleep(6 * SECOND);
        People.check(!run.shows(), "their time is over");
        People.check(run.stopped == null, "looking at them does not end the run");
        run.lets(late);
        run.busy();
        People.equal(JoinWords.CANCELLED, two[0].last().end, "the device that had the request hears that it is over");
        run.pass(10 * SECOND);
        run.searched(0L, 10 * SECOND);
        People.equal(1, run.changes, "the digits showed once");
    }

    /** The same when the late answer names nobody. */
    private static void lateEmptyList() {
        PlayedOld a = some(1)[0];
        Held late = new Held();
        Run run = new Run(a.number(), null, names(a), (at, then) -> late.holds(then::nobody));
        run.pass(10 * SECOND);
        run.sleep(6 * SECOND);
        run.lets(late);
        run.busy();
        run.pass(0);
        People.check(!run.shows(), "no digits stand there");
    }

    /** An answer in time renews them, counted from the beginning of its search. */
    private static void justInTime() {
        PlayedOld[] two = some(2);
        Held slow = new Held();
        Run run = new Run(two[0].number(), null, names(two[0]), namesSlow(slow, two[1], two), NO_ANSWER);
        run.pass(10 * SECOND);
        run.sleep(4_999);
        run.lets(slow);
        run.pass(10 * SECOND);
        People.check(run.shows(), "a millisecond before they still stand");
        run.pass(1);
        run.busy();
    }

    /** The clock is set back while the server answers: the digits end after the same time. */
    private static void clockSetBack() {
        PlayedOld a = some(1)[0];
        Held answer = new Held();
        Says named = names(a);
        Run run = new Run(a.number(), null, named, (at, then) -> answer.holds(() -> named.to(at, then)), NO_ANSWER);
        run.pass(10 * SECOND);
        run.back += 3_600 * SECOND;
        run.lets(answer);
        run.pass(14_999);
        run.searched(0L, 10 * SECOND, 20 * SECOND);
        People.check(run.shows(), "a millisecond before they still stand");
        run.pass(1);
        People.check(!run.shows(), "then they are gone");
        run.busy();
    }

    private static void wakesLate() {
        PlayedOld a = some(1)[0];
        Run run = new Run(a.number(), null, names(a));
        run.sleep(16 * SECOND);
        run.pass(0);
        run.searched(0L);
        run.busy();
    }

    /** The right digits, typed on the other device after their time here was over. */
    private static void digitsThatRanOut() {
        PlayedOld a = some(1)[0];
        Run run = new Run(a.number(), null, names(a));
        String digits = run.request.digits();
        run.sleep(15 * SECOND);
        a.last().types(digits);
        run.time.settle();
        People.check(!run.request.proved() && !run.right, "nobody is taken");
        People.check(a.last().proven == null, "the other device gets no proof");
        run.busy();
        run.pass(0);
        People.equal(1, run.changes, "the digits showed once");
    }

    /** The server asks for a second's rest: the next search waits for that alone, and one look around at a time is enough. */
    private static void shortRetry() {
        PlayedOld a = some(1)[0];
        int[] looks = { 0 };
        Run run = new Run(a.number(), (each, done) -> { if (looks[0]++ == 0) done.run(); },
            names(a), (at, then) -> then.no(JoinWords.BLOCKED, 1), names(a));
        run.pass(15 * SECOND);
        People.equal(2, looks[0], "looks at the own network");
        run.searched(0L, 10 * SECOND, 11 * SECOND);
        People.check(run.shows(), "the digits stand");
    }

    private static void mixedVersions() {
        PlayedOld[] two = some(2);
        Run run = new Run(two[0].number(), null, names((at, device, first, then) -> {
            if (device == two[1]) then.no("update_required", 0);
            else handsOn(at, device, first, then);
        }, two));
        People.check(!run.shows() && run.changes == 0, "no digits while another device can take them elsewhere");
        People.equal(JoinStop.Why.OLD_APP, run.stopped == null ? null : run.stopped.why, "show the update instruction");
    }

    private static void lostIsAskedAnew() {
        PlayedOld[] three = some(3);
        int[] asked = { 0, 0 };
        Run run = new Run(three[0].number(), null, names((at, device, first, then) -> {
            if (device == three[2]) { asked[1]++; then.no(JoinWords.FULL, 0); }
            else if (device == three[1] && asked[0]++ == 0) then.no(JoinWords.UNAVAILABLE, 0);
            else handsOn(at, device, first, then);
        }, three));
        People.equal("1 1 0", asked[0] + " " + asked[1] + " " + three[1].talks.size(), "each was asked once");
        run.pass(20 * SECOND);
        People.equal("2 1 1", asked[0] + " " + asked[1] + " " + three[1].talks.size(), "the lost request alone goes out again");
    }

    // ------------------------------------------------------------------ many answers in one moment

    /** All pairs there are, beginning with this one. */
    private static List<String> pairsFrom(int first) {
        List<String> pairs = new ArrayList<>();
        for (int i = 0; i < 100; i++) pairs.add("" + (first + i) % 100 / 10 + (first + i) % 10);
        return pairs;
    }

    /** The device answers with every one of these pairs and waits for no word in between. */
    @SuppressWarnings("unchecked")
    private static void saysAll(PlayedOld device, List<String> pairs) {
        PlayedOld.Talk talk = device.last();
        for (String pair : pairs) {
            DigitProof.Heard heard = DigitProof.hear((Map<String, Object>) talk.first.get("ask"), device.root(), device.me(), null);
            try { talk.sealed.say(Json.map("t", "answer", "answer", heard.answer(pair))); }
            catch (DigitProof.NoMatch never) { throw new AssertionError(never); }
        }
    }

    /** One device answers with all hundred pairs, the right one among them: the first is looked at, and it is over for everybody. */
    private static void aHundredAnswers() {
        PlayedOld[] two = some(2);
        Run run = new Run(two[0].number(), null, names(two));
        People.check(run.shows(), "the digits stand");
        saysAll(two[0], pairsFrom(Integer.parseInt(run.request.digits()) + 50));
        run.time.settle();
        People.equal(JoinStop.Why.NO_MATCH, run.why(), "the first one was wrong");
        People.check(!run.right && !run.request.proved(), "the right one after it is not looked at");
        for (PlayedOld one : two) {
            People.equal(JoinWords.NO_MATCH, one.last().end, one.name + " hears that it is over");
            People.equal(new ArrayList<String>(), one.last().words, one.name + " hears nothing else");
        }
        People.equal(1, run.guesses(), "wrong ones that count");
    }

    /** The right pair comes first and ninety-nine more behind it: they do not open under the keys of the proof, and nobody is let in. */
    private static void rightOneFirst() {
        PlayedOld[] two = some(2);
        Run run = new Run(two[0].number(), null, names(two));
        String digits = run.request.digits();
        List<String> others = pairsFrom(Integer.parseInt(digits) + 1);
        others.remove(digits);
        two[0].last().types(digits);
        saysAll(two[0], others);
        run.time.settle();
        People.equal(JoinStop.Why.LATE, run.why(), "what comes after the proof does not open");
        People.check(!run.right, "it goes on with nobody");
        People.equal(JoinWords.UNREADABLE, two[0].last().end, "the one that said too much hears why");
        People.check(!two[0].last().words.contains("join"), "and gets no word that lets this device in");
        People.equal(JoinWords.CANCELLED, two[1].last().end, "the other one hears that it is over");
        People.equal(0, run.guesses(), "none of them was a wrong one");
    }

    /** As many devices as the server names answer in the same moment, each with another wrong pair: together they have one. */
    private static void eightAtOnce() {
        PlayedOld[] eight = some(8);
        Run run = new Run(eight[0].number(), null, names(eight));
        People.check(run.shows(), "the digits stand");
        List<String> wrong = pairsFrom(Integer.parseInt(run.request.digits()) + 1);
        for (int i = 0; i < eight.length; i++) eight[i].last().types(wrong.get(i));
        run.time.settle();
        People.equal(JoinStop.Why.NO_MATCH, run.why(), "the first one was wrong");
        for (PlayedOld one : eight) {
            People.equal(JoinWords.NO_MATCH, one.last().end, one.name + " hears that it is over");
            People.check(one.last().proven == null, one.name + " has proved nothing");
        }
        People.equal(1, run.guesses(), "wrong ones that count");
    }

    /** Somebody answers for the number and passes every word on to another device, under a key of its own: the digits fit neither side. */
    private static void passedOn() {
        Time time = new Time(START);
        PlayedOld between = some(1)[0], good = some(1)[0];
        JoinStop[] stopped = { null };
        JoinRequest request = new JoinRequest(JoinRequest.To.number(between.number()), People.pub("a new device"), new Tries(new Phone().disk, () -> time.at), () -> time.at, time, NOTHING, new JoinRequest.Outcome() {
            @Override public void right(JoinRequest.Right with) { throw new AssertionError("nobody here can prove the digits"); }
            @Override public void stopped(JoinStop why) { stopped[0] = why; }
        }, DigitProof.newDigits(), null);
        request.add(found(between), JoinRequest.By.SERVER, (fp, first, then) -> {
            JoinSeal.Cipher here = JoinSeal.answer(between.box, first.e);
            JoinSeal.Opened on = JoinSeal.open((String) good.entry().get("box"));
            Map<String, Object> word = new LinkedHashMap<>(SealedTalk.open(here, first.c));
            Map<String, Object> ask = new LinkedHashMap<>();
            for (Map.Entry<?, ?> one : ((Map<?, ?>) word.get("ask")).entrySet()) ask.put((String) one.getKey(), one.getValue());
            ask.put("key", between.me());
            word.put("ask", ask);
            JoinTalk[] mine = PlayedNew.talk(time::post), far = PlayedNew.talk(time::post);
            SealedTalk up = new SealedTalk(mine[1], here), down = new SealedTalk(far[0], on.cipher);
            passes(up, down);
            passes(down, up);
            good.knock(far[1], false, on.e, SealedTalk.sealed(on.cipher, word), false);
            then.talk(mine[0]);
        }, false, NOTHING);
        request.complete();
        time.settle();
        People.check(request.digits() != null, "the digits stand, as for any other device");
        good.last().types(request.digits());
        time.settle();
        People.equal(JoinStop.Why.NO_MATCH, stopped[0] == null ? null : stopped[0].why, "the digits do not fit here");
        People.check(good.last().proven == null, "nor there");
        People.equal(1, good.phone.store.look().list.entries.size(), "nobody came into its list");
    }

    private static void passes(SealedTalk from, SealedTalk to) {
        from.hear(new SealedTalk.Ear() {
            @Override public void word(Map<String, Object> word) { to.say(word); }
            @Override public void end(String code) { to.end(code); }
        });
    }

    private PersonJoinSearchTest() {}
}
