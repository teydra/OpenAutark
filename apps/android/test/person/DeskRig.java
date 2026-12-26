// Owns: one phone that is in, its desk on a disk and a clock the test moves, and the new devices that knock there, as the desk's tests need them.
// Never: what a test wants; the ways a knock comes by (PersonServiceTest); a rule of the desk.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

final class DeskRig implements Desk.Host {
    static final long SECOND = 1_000, MINUTE = 60 * SECOND;

    final Phone phone = Phone.begun();
    final String root = phone.root(), me = phone.me();
    final Time time = new Time(phone.clock);
    final Reach reach = new Reach(time);
    /** What the person noticed, in order: "rings", "came", "met". */
    final List<String> seen = new ArrayList<>();
    Speaker speaker;
    Desk desk;
    private Parts parts;
    private final byte[][] box = Crypto.x25519Pair();
    private int names;

    /** What came of one entry. Null: nothing yet. "in", the word of a no, or "refused: " with its code. */
    static final class Said { String is; }

    DeskRig() { this(true); }

    /** `there`: it has stood at the server for long. Else it came there just now, and typed digits wait. */
    DeskRig(boolean there) {
        reach.reached(true);
        if (there) time.until(time.at + MINUTE);
        starts();
    }

    /** The app starts on this phone. */
    void starts() {
        phone.start();
        parts = Parts.open(true, () -> phone.disk, () -> phone.seal, () -> time.at, Crypto::random);
        speaker = parts.store.speak(false).speaker;
        desk = new Desk(parts, speaker, reach, () -> time.at, time, this);
    }

    void restarts() {
        desk.stop();
        now();
        starts();
    }

    /** The app ends; nothing of the desk waits any more. */
    void ends() {
        desk.stop();
        reach.stop();
        now();
        equal(0, time.waiting(), "nothing waits when it is over");
    }

    // ------------------------------------------------------------------ what the desk needs

    @Override public byte[][] box() { return box; }
    @Override public Notes.Card card() { return new Notes.Card("Laptop", "pc"); }
    @Override public Desk.Place place() {
        return new Desk.Place(PersonProof.numberOf(PersonProof.longOf(root)), Whom.fingerprintOf(me), Collections.emptyList());
    }
    @Override public void changed() {}
    @Override public void ring(String kind) { seen.add("rings"); }
    @Override public void came(Entry entry, Notes.Card card, String kind) { seen.add("came"); }
    @Override public void met(String key) { seen.add("met"); }

    // ------------------------------------------------------------------ the time

    /** Everything that is due now, and what comes of it. */
    void now() { time.until(time.at); }
    void later(long ms) { time.until(time.at + ms); }

    // ------------------------------------------------------------------ who knocks

    PlayedNew device(String digits) { return device(digits, null); }
    PlayedNew device(String digits, byte[] value) { return new PlayedNew("New " + ++names, root, digits, value, time::post); }

    /** Its request for this phone; it is not here yet. */
    PlayedNew.Asks asks(PlayedNew one, boolean scanned) { return one.asks(me, Crypto.b64url(box[1]), scanned); }
    /** The same request once more, in a talk of its own. */
    PlayedNew.Asks again(PlayedNew one, PlayedNew.Asks before) { return one.asksAgain(before, Crypto.b64url(box[1])); }

    /** A device that is in, or says so, asks for the list. `signs`: null: with its own key. */
    PlayedNew.Asks wantsList(PlayedNew one, String signs) {
        one.knows(me, Crypto.b64url(box[1]));
        return hears(one.again(Crypto.b64url(box[1]), signs), null);
    }

    /** It comes to the desk; nothing is looked at yet. `address`: null: through the server. */
    PlayedNew.Asks knocks(PlayedNew.Asks one, String address) {
        desk.hear(new Desk.Knocked(one.there, one.e, one.c, address));
        return one;
    }
    PlayedNew.Asks hears(PlayedNew.Asks one, String address) {
        knocks(one, address);
        now();
        return one;
    }

    PlayedNew.Asks server(String digits) { return hears(asks(device(digits), false), null); }
    PlayedNew.Asks near(String digits, String address) { return hears(asks(device(digits), false), address); }
    PlayedNew.Asks scans(String digits, String code) { return hears(asks(device(digits, ScanCode.read(code).value()), true), null); }

    /** What somebody throws at the desk who knows no key. */
    static final class Thrown implements JoinTalk.Ear {
        /** The code it ended with. Null: it stands. */
        String end;
        int words;
        @Override public void word(String word) { words++; }
        @Override public void end(String code) { end = code; }
    }

    Thrown thrown(String address) {
        Thrown one = new Thrown();
        JoinTalk[] ends = PlayedNew.talk(time::post);
        ends[0].hear(one);
        desk.hear(new Desk.Knocked(ends[1], Crypto.b64url(Crypto.random(32)), Crypto.b64url(Crypto.random(64)), address));
        return one;
    }

    // ------------------------------------------------------------------ what the person does

    /** The person types; nothing that waits has its turn yet. */
    Said enters(String digits) {
        Said said = new Said();
        desk.enter(digits, new Desk.Then() {
            @Override public void entered(Desk.Entered is) { says(is.no == null ? "in" : is.no.word); }
            @Override public void refused(PersonError why) { says("refused: " + why.code); }
            private void says(String what) {
                equal(null, said.is, "an entry is answered once");
                said.is = what;
            }
        });
        return said;
    }

    /** The person types, and everything that takes no time happens. */
    Said types(String digits) {
        Said said = enters(digits);
        now();
        return said;
    }

    /** The digits of `one` were typed: it says its last word and takes the list. */
    void comesIn(PlayedNew.Asks one, Said said) {
        one.joins();
        now();
        equal("in", said.is, "the entry");
        equal(Speaker.Joined.IN, one.takes(), "the new device");
        now();
    }

    // ------------------------------------------------------------------ what can be seen

    /** What the page shows: how many ask, and its marks. "" when nobody asks. */
    String shows() {
        Desk.State state = desk.state();
        if (state == null) return "";
        return state.count + (state.scanned ? " scanned" : "") + (state.full ? " full" : "") + (state.quiet ? " quiet" : "");
    }

    List<Object> list() { return Phone.values(parts.store.look().list.entries); }

    /** How many entries stand in the list: 1 is this phone alone. */
    int listed() { return list().size(); }

    /** How many requests in a row came to nothing, as it stands on the disk. */
    int missed() {
        byte[] file = phone.disk.files.get(Tries.FILE);
        return file == null ? 0 : ((Number) Json.object(new String(file, StandardCharsets.UTF_8)).get("missed")).intValue();
    }
}
