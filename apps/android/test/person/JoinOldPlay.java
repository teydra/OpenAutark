// The cases of person-join-v1.json for the device that is in: the real desk of a phone, asked by new devices as a case says. The words of
// the new devices are made here with the phone's own halves of the talk; what a PC sent in an exact case is opened besides.
// Owns: playing one such case. Never: what it wants (JoinSteps); a rule of the desk.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.pub;
import static com.teydralab.autark.android.person.PersonLineTest.cast;
import static com.teydralab.autark.android.person.PersonLineTest.known;
import static com.teydralab.autark.android.person.PersonLineTest.number;
import static com.teydralab.autark.android.person.PersonLineTest.rows;
import static com.teydralab.autark.android.person.PersonLineTest.text;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DigitProof;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

final class JoinOldPlay {
    private final Map<String, Object> file;
    private final Map<String, Object> one;
    private final String me;
    private final long begin;
    /** It comes to the server only in the case. Else it has been there for long, and a restart changes nothing about that. */
    private final boolean later;
    private final boolean exact;
    private final Time time;
    private final JoinSteps did;

    private final Phone phone = new Phone();
    private Speaker speaker;
    private Reach reach;
    private Desk desk;
    private final Map<String, New> news = new HashMap<>();
    /** For each entry of digits, in order: how often it heard what came of it. */
    private final List<int[]> typed = new ArrayList<>();
    /** The values of the codes that were on its screen, in order. */
    private final List<byte[]> codes = new ArrayList<>();

    private JoinOldPlay(Map<String, Object> file, Map<String, Object> one, boolean later) {
        this.file = file;
        this.one = one;
        this.me = text(one, "me");
        this.begin = number(file, "begin");
        this.later = later;
        this.exact = one.get("draws") != null;
        this.time = new Time(begin - Phone.DAY);
        this.did = new JoinSteps(() -> time.at - begin, "desk");
        // Every key of the file has its letter from here on.
        for (Map.Entry<String, Object> key : cast(file.get("keys")).entrySet()) {
            People.equal(text(cast(key.getValue()), "pub"), pub(key.getKey()), "the key " + key.getKey());
        }
        PersonLineTest.holds(phone, People.seed(me), People.checked(entries(one.get("inside"))), begin);
    }

    static void run(Map<String, Object> file, Map<String, Object> one, boolean later) {
        known(one, "name", "guards", "side", "me", "inside", "draws", "steps");
        JoinOldPlay play = new JoinOldPlay(file, one, later);
        if (!later) {
            play.reach = new Reach(play.time);
            play.reach.reached(true);
        }
        play.time.until(play.begin);
        play.opens();
        JoinSteps wanted = new JoinSteps(() -> 0, "desk");
        for (Map<String, Object> step : rows(one, "steps")) {
            play.step(step);
            wanted.wants(step, false);
        }
        play.did.same(wanted, "the device that is in");
        play.stops();
        play.reach.stop();
        People.equal(0, play.time.waiting(), "nothing waits when it is over");
        // Each for itself: one that hears twice would hide one that never hears.
        for (int[] heard : play.typed) People.equal(1, heard[0], "whoever typed digits hears once, also when it stops meanwhile");
    }

    // ------------------------------------------------------------------ the phone that is in

    /** The app starts on this phone. */
    private void opens() {
        Parts parts = Parts.open(true, () -> phone.disk, () -> phone.seal, () -> time.at, Crypto::random);
        speaker = parts.store.speak(false).speaker;
        if (later) reach = new Reach(time);
        desk = new Desk(parts, speaker, reach, () -> time.at, time, new Host());
    }

    /** What is due at this moment still comes: whoever typed digits hears that it is over. What waits for later must be gone. */
    private void stops() {
        desk.stop();
        if (later) reach.stop();
        time.until(time.at);
    }

    private byte[][] box() {
        Map<String, Object> pair = cast(cast(file.get("boxes")).get(me));
        return new byte[][] { JoinSteps.bytes(text(pair, "seed")), Crypto.fromB64url(text(pair, "pub")) };
    }

    private final class Host implements Desk.Host {
        @Override public byte[][] box() { return JoinOldPlay.this.box(); }
        @Override public Notes.Card card() { return new Notes.Card("Laptop " + me, "pc"); }
        @Override public Desk.Place place() {
            return new Desk.Place(PersonProof.numberOf(PersonProof.longOf(pub("R"))), Whom.fingerprintOf(pub(me)), Collections.emptyList());
        }
        @Override public void changed() {}
        @Override public void ring(String kind) { did.tells("rings", kind); }
        @Override public void came(Entry entry, Notes.Card card, String kind) {
            Map<String, Object> came = Json.map("key", JoinSteps.name(entry.key), "kind", kind);
            if (card != null) came.put("card", card.map());
            did.tells("came", came);
        }
        @Override public void met(String key) { did.tells("met", JoinSteps.name(key)); }
    }

    private Map<String, Object> shows() {
        Desk.State state = desk.state();
        if (state == null) return null;
        Map<String, Object> shows = Json.map("count", state.count, "kind", state.kind, "until", state.until - begin);
        if (state.scanned) shows.put("scanned", true);
        if (state.full) shows.put("full", true);
        if (state.quiet) shows.put("quiet", true);
        return shows;
    }

    // ------------------------------------------------------------------ what happens

    private void step(Map<String, Object> step) {
        known(step, "at", "out", "asks", "key", "digits", "kind", "same", "again", "twice", "wrong", "address", "scan", "v", "bare", "broken",
                "e", "text", "c", "from", "says", "word", "way", "ends", "enters", "declines", "opens", "closes", "full", "reached", "learns", "restart");
        long at = begin + number(step, "at");
        passes(at);
        happens(step);
        passes(at); // the desk does each piece as an event of its own
    }

    private void passes(long until) {
        while (time.step(until)) did.shows(shows());
        time.until(until);
        did.shows(shows());
    }

    private void happens(Map<String, Object> step) {
        if (step.get("asks") != null) asks(step);
        else if (step.get("from") != null) says(news.get(text(step, "from")), step);
        else if (step.get("enters") != null) enters(text(step, "enters"));
        else if (step.get("declines") != null) desk.decline();
        else if (step.get("opens") != null) shows(desk.openCode());
        else if (step.get("closes") != null) desk.codeClosed();
        else if (step.get("full") != null) desk.full(null);
        else if (step.get("reached") != null) reach.reached((Boolean) step.get("reached"));
        else if (step.get("learns") != null) {
            speaker.take(pub("B"), entries(step.get("learns")));
            desk.listed();
        } else if (step.get("restart") != null) {
            stops();
            opens();
        }
    }

    private void enters(String digits) {
        int[] heard = { 0 };
        typed.add(heard);
        desk.enter(digits, new Desk.Then() {
            @Override public void entered(Desk.Entered is) {
                heard[0]++;
                if (is.no != null) { did.entered(Json.map("no", is.no.word)); return; }
                Map<String, Object> in = Json.map("ok", true, "key", JoinSteps.name(is.key), "kind", is.kind);
                if (is.name != null) in.put("name", is.name);
                did.entered(in);
            }
            @Override public void refused(PersonError why) {
                heard[0]++;
                did.entered(Json.map("error", why.code));
            }
        });
    }

    private void shows(String code) {
        codes.add(ScanCode.read(code).value());
        did.tells("code", exact ? JoinSteps.code(code) : codes.size());
    }

    // ------------------------------------------------------------------ the new devices

    /** One of them in one exchange. */
    private final class New implements JoinTalk.Wire {
        final String name, key, kind;
        final DigitProof.Asked asked;
        /** The pair its `e` comes from. */
        final byte[][] pair;
        final String e;
        final JoinTalk talk = new JoinTalk(this);
        private JoinSeal.Cipher cipher;
        private Map<String, Object> answer;
        private String join;

        New(String name, String key, String kind, DigitProof.Asked asked, byte[][] pair) {
            this.name = name;
            this.key = key;
            this.kind = kind;
            this.asked = asked;
            this.pair = pair;
            JoinSeal.Opened opened = JoinSeal.open(Crypto.b64url(box()[1]), new JoinSeal.Fresh() {
                @Override public byte[][] pair() { return New.this.pair; }
                @Override public byte[] bytes(int length) { return Crypto.random(length); }
            });
            this.e = opened.e;
            this.cipher = opened.cipher;
        }

        @Override public void say(String c) {
            Map<String, Object> word = SealedTalk.open(cipher, c);
            if (word == null) throw new AssertionError(name + " cannot open what it hears");
            did.says(name, JoinSteps.line(word, exact));
            if ("answer".equals(word.get("t"))) answer = cast(word.get("answer"));
        }
        @Override public void end(String code) { did.says(name, Json.map("ends", code)); }

        void says(Map<String, Object> word) { talk.came(SealedTalk.sealed(cipher, word)); }

        Map<String, Object> proves() {
            DigitProof.Checked checked;
            try { checked = asked.check(answer); } catch (DigitProof.NoMatch wrong) { throw new AssertionError("the proof of the desk is wrong"); }
            Map<String, Object> word = Json.map("t", "end", "end", checked.end);
            String c = SealedTalk.sealed(cipher, word);
            cipher = JoinSeal.proven(checked.proven); // before it is heard: the desk may speak at once
            join = checked.proven.join;
            talk.came(c);
            return word;
        }

        Map<String, Object> joins(String by) {
            String sig = People.sign(key, Entry.joinText(pub("R"), pub(me), pub(key), by));
            Map<String, Object> word = Json.map("t", "join", "sig", sig, "card", new Notes.Card("New phone", "phone").map());
            says(word);
            return word;
        }
    }

    private void asks(Map<String, Object> step) {
        String name = text(step, "asks");
        New asks;
        Map<String, Object> word;
        if (step.get("again") != null) {
            String key = text(step, "again");
            // The same pair and the same word are the same letters.
            byte[][] pair = step.get("twice") == null ? Crypto.x25519Pair() : news.get(text(step, "twice")).pair;
            asks = new New(name, key, step.get("text") == null ? "phone" : text(Json.object(text(step, "text")), "kind"), null, pair);
            String question = JoinWords.againText(pub("R"), pub(me), pub(key), step.get("wrong") == null ? asks.e : Crypto.b64url(Crypto.random(32)));
            word = Json.map("v", 1, "kind", asks.kind, "again", Json.map("key", pub(key), "sig", People.sign(key, question)));
        } else {
            New first = step.get("same") == null ? null : news.get(text(step, "same"));
            String key = first == null ? text(step, "key") : first.key;
            DigitProof.Asked asked = first != null ? first.asked
                    : new DigitProof.Request(text(step, "digits"), pub("R"), pub(key), scanned(text(step, "scan"))).to(pub(me));
            asks = new New(name, key, first == null ? text(step, "kind") : first.kind, asked, Crypto.x25519Pair());
            Object v = step.get("v");
            word = Json.map("v", v == null ? 1 : v, "kind", asks.kind);
            if (step.get("bare") == null) word.put("ask", asked.ask);
        }
        news.put(name, asks);
        String c = SealedTalk.sealed(asks.cipher, word);
        desk.hear(new Desk.Knocked(asks.talk, asks.e, step.get("broken") == null ? c : otherByte(c), text(step, "address")));
        if (step.get("e") == null) return;
        alike(word, step);
        Map<String, Object> ofPc = SealedTalk.open(JoinSeal.answer(box(), step.get("e")), text(step, "c"));
        People.equal(Json.object(text(step, "text")), ofPc, "what the case asks, opened by this phone");
    }

    /** What is said here is what the case says, but for what is drawn. */
    private static void alike(Map<String, Object> word, Map<String, Object> step) {
        if (step.get("text") == null) return;
        People.equal(JoinSteps.line(Json.object(text(step, "text")), true), JoinSteps.line(word, true), "the word said here");
    }

    /** The value in the code it scanned; null: it scanned none. */
    private byte[] scanned(String which) {
        if (which == null) return null;
        if ("wrong".equals(which)) return Crypto.random(DigitProof.SCAN_BYTES);
        return codes.get(codes.size() - ("old".equals(which) ? 2 : 1));
    }

    private static String otherByte(String c) {
        byte[] bytes = Crypto.fromB64url(c);
        bytes[0] ^= 1;
        return Crypto.b64url(bytes);
    }

    private void says(New from, Map<String, Object> step) {
        if (step.containsKey("ends")) { from.talk.ended(text(step, "ends")); return; }
        if (step.get("word") != null) { from.says(cast(step.get("word"))); return; }
        boolean wrong = step.get("wrong") != null;
        switch (text(step, "says")) {
            case "gone": from.says(Json.map("t", "gone", "key", pub(text(step, "key")))); return;
            case "way":
                Map<String, Object> way = Json.map("t", "way", "way", entries(step.get("way")));
                alike(way, step);
                from.says(way);
                return;
            case "end":
                if (wrong) from.says(Json.map("t", "end", "end", Json.map("proof", Crypto.b64url(Crypto.random(32)))));
                else alike(from.proves(), step);
                return;
            case "join": alike(from.joins(wrong ? Crypto.b64url(Crypto.random(16)) : from.join), step); return;
            default: throw new AssertionError("a word nobody says here: " + step.get("says"));
        }
    }

    private List<Object> entries(Object ids) {
        List<Object> entries = new ArrayList<>();
        for (Object id : (List<?>) ids) entries.add(rows(file, "entries").get(((Double) id).intValue()).get("entry"));
        return entries;
    }
}
