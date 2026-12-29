// Owns: two phones that pair with each other through the app's own Pairing over small relays in this process (29.12.2026): a number with
// wrong and right digits, a scan, a friend's request that is declined, and somebody who answers under a number that is not his.
// The same against the PC's code, with every purpose and a lost last word: with-pc-pair.mjs. The bytes: relay/PairingVectorsTest.
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.person.Entry;
import com.teydralab.autark.android.person.PersonProof;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.ProofV2;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.BooleanSupplier;

public final class PairingTest {
    private static final int SPEED = 5;
    private static int assertions;

    private static final class Phone implements AutoCloseable {
        final byte[] seed = Crypto.random(32), pub = Crypto.ed25519Public(seed), root = Crypto.random(32);
        /** The person: a root key, and one entry in which it names this phone. */
        final String id = Strict.b64url(Crypto.ed25519Public(root));
        final Due due;
        final Lines lines;
        final Pairing pairing;
        /** What the app heard, in its order. */
        final List<String> heard = new CopyOnWriteArrayList<>();
        volatile List<Rules.Asked> asked = Collections.emptyList();
        volatile String end = "none";
        Pairing.Listening listening;

        final Rules.Self me = new Rules.Self() {
            @Override public String key() { return Strict.b64url(pub); }
            @Override public String sign(String text) { return Strict.b64url(Crypto.sign(seed, Crypto.utf8(text))); }
        };

        final List<?> chain = Collections.singletonList(Strict.map("t", "open", "root", id, "key", me.key(),
                "yes", Strict.b64url(Crypto.sign(root, Crypto.utf8(Entry.openText(id, me.key())))), "sig", me.sign(Entry.firstText(id, me.key()))));

        Phone(SmallRelays relays, Due.Time time) {
            due = new Due(time);
            Clock clock = new Clock(due, relays.hosts(), host -> time.wall());
            lines = new Lines(due, clock, relays.hosts(), relays::url);
            pairing = new Pairing(due, clock, lines);
        }

        /** The nine digits of the person's ID. */
        String number() { return PersonProof.numberOf(PersonProof.longOf(id)); }

        /** Waits for a friend's request and says no to it once it has proven itself. */
        void listen(Pairing.Root root) {
            listening = pairing.listen(root, me, Collections.singletonList(ProofV2.PERSON), 1, 0, new Desk.App() {
                @Override public String id() { return id; }
                @Override public List<?> chain() { return chain; }
                @Override public void admit(Rules.Asked one, Map<String, Object> mine, Rules.Met on, Taker.Answer answer) { heard.add("admit"); answer.no("declined"); }
                @Override public void changed(List<Rules.Asked> now, boolean crowded) { asked = new ArrayList<>(now); }
                @Override public void over(Rules.Asked one, String why) { heard.add("over " + why); }
            });
        }

        Pairing.Asking ask(Pairing.To to) {
            Map<String, Object> about = Strict.map("name", "Phone", "id", id, "chain", chain);
            return pairing.ask(ProofV2.PERSON, to, Collections.emptyList(), me, about, new Asker.App() {
                @Override public void found(Rules.Met taker) { heard.add("found " + taker.key); }
                @Override public void wrong(int left) { heard.add("wrong " + left); }
                @Override public void keep(Map<String, Object> done, Rules.Met taker, Asker.Kept kept) { heard.add("keep"); kept.no(); }
                @Override public void end(String why) { end = String.valueOf(why); }
            });
        }

        String enter(FindTest.Fast time, String digits) throws InterruptedException {
            List<String> entered = new CopyOnWriteArrayList<>();
            listening.enter(asked.get(0).q, digits, entered::add);
            within(time, 60_000, () -> !entered.isEmpty(), "the digits are answered");
            return entered.get(0);
        }

        @Override public void close() {
            due.post(lines::close);
            due.post(due::stop);
        }
    }

    public static void main(String[] args) throws Exception {
        number();
        impostor();
        scan();
        System.out.println("Two phones pair over small relays: " + assertions + " assertions");
        System.exit(0);
    }

    private static void number() throws Exception {
        FindTest.Fast time = new FindTest.Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(8, time); Phone here = new Phone(relays, time); Phone there = new Phone(relays, time)) {
            here.listen(Pairing.Root.person(here.number()));
            FindTest.pass(time, 3_000);
            String digits = Pairing.newDigits(), wrong = digits.equals("0000") ? "0001" : "0000";
            there.ask(Pairing.To.number(here.number(), digits));
            within(time, 30_000, () -> here.asked.size() == 1, "the request is seen");
            that(here.asked.get(0).kind.equals("phone") && here.asked.get(0).left == Rules.TRIES, "it says what asks");
            that(here.enter(time, wrong).equals("wrong") && here.enter(time, wrong).equals("wrong"), "wrong digits can be tried again");
            that(here.heard.isEmpty(), "nobody was let in for wrong digits");
            within(time, 5_000, () -> there.heard.equals(Arrays.asList("wrong 2", "wrong 1")), "the one that asks counts too: " + there.heard);
            that(here.enter(time, digits).equals("right"), "the right digits");
            within(time, 30_000, () -> there.end.equals("declined"), "the app's no comes back");
            within(time, 5_000, () -> here.heard.equals(Arrays.asList("admit", "over declined")), "asked once whether to let it in");
            that(there.heard.size() == 3 && there.heard.get(2).equals("found " + here.me.key()), "nothing to keep after a no");
        }
    }

    /** He listens under a number that is not made from his ID: what he answers ends only his answer, and he hears no name and no key. */
    private static void impostor() throws Exception {
        FindTest.Fast time = new FindTest.Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(8, time); Phone stranger = new Phone(relays, time); Phone there = new Phone(relays, time)) {
            String sought = there.number().equals("811926419") ? "482913076" : "811926419"; // anybody's but his
            stranger.listen(Pairing.Root.person(sought));
            FindTest.pass(time, 3_000);
            Pairing.Asking asking = there.ask(Pairing.To.number(sought, "1234"));
            within(time, 30_000, () -> stranger.asked.size() == 1, "a stranger hears that somebody asks");
            List<String> entered = new CopyOnWriteArrayList<>();
            stranger.listening.enter(stranger.asked.get(0).q, "1234", entered::add);
            FindTest.pass(time, 20_000);
            that(there.heard.isEmpty() && there.end.equals("none"), "even with the right digits he is not the one sought");
            that(!stranger.heard.contains("admit") && !entered.contains("right"), "and gets nothing from the one that asks");
            asking.stop();
            within(time, 5_000, () -> there.end.equals("stopped"), "the person gives up");
        }
    }

    private static void scan() throws Exception {
        FindTest.Fast time = new FindTest.Fast(SPEED);
        try (SmallRelays relays = new SmallRelays(8, time); Phone here = new Phone(relays, time); Phone there = new Phone(relays, time)) {
            String text = new Qr(ProofV2.PERSON, Crypto.sha256(here.pub), Crypto.random(16), Collections.emptyList()).text();
            Qr shown = Qr.read(text);
            here.listen(Pairing.Root.qr(shown.value));
            FindTest.pass(time, 3_000);
            there.ask(Pairing.To.qr(shown));
            within(time, 60_000, () -> there.end.equals("declined"), "a scan needs nobody to type");
            that(here.heard.contains("admit") && there.heard.size() == 1, "and is let in or not all the same");
        }
    }

    private static void within(FindTest.Fast time, long ms, BooleanSupplier until, String what) throws InterruptedException {
        long end = time.elapsed() + ms;
        while (!until.getAsBoolean() && time.elapsed() < end) Thread.sleep(5);
        that(until.getAsBoolean(), what);
    }

    private static void that(boolean holds, String what) {
        assertions++;
        if (!holds) throw new AssertionError(what);
    }
}
