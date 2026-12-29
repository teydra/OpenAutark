// The desk of a phone that is already in (My ID, joining), as the desktop's runtime/person/join/desk.ts: it hears the requests of new
// devices, holds a few of them, and tries the two digits the person types here. A device it lets in has every company of that person.
// - Three places: two for requests through the server, one for the own network. A newer request never pushes an older one out.
// - Who was refused may be the person's own, so a refusal marks its place (Refused). Refused at the server: digits go to the own
//   network's request alone. Refused on the own network: to all that are held. Refused at both: to nobody.
// - A request that proves it read this screen's code has a place of its own and hears at once that it is held. Until its five minutes
//   are over or somebody came in, digits are tried against a scan alone, also when it is gone.
// - This phone came to the server a moment ago: digits wait until every new device had time to find it, and are tried once (EntryWait).
// - One entry is one try for each request it was tried against, and closes them all. Two right proofs: nobody comes in.
// - Three requests that came to nothing, and it no longer rings until somebody came in or the person opens the code.
// - A device that also asks without the server is shown once: its request here stays hidden beside the other one (Twins).
// Here only the person types digits, on this screen; no agent does. Before the proof only pc or phone is shown of a request.
// Owns: places, entries, the code's value. Never: the list (Speaker), a device that asks for it again (Again), who carries the words, a
// screen, a notification. All of it runs on My ID's one thread.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DigitProof;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.LongSupplier;
import java.util.function.Predicate;
import java.util.regex.Pattern;

final class Desk {
    /** What the code says beside its value. */
    static final class Place {
        final String number, device;
        final List<String> at;
        Place(String number, String device, List<String> at) { this.number = number; this.device = device; this.at = at; }
    }

    /** What the desk needs around it. */
    interface Host {
        /** The pair this phone signed for its session at the server; the own network uses the same one. */
        byte[][] box();
        Notes.Card card();
        /** Null: there is no number yet. */
        Place place();
        void changed();
        void ring(String kind);
        /** `card` is null when the new device named none that can be shown. */
        void came(Entry entry, Notes.Card card, String kind);
        /** A device that was let in while this phone was off stands in the list now. */
        void met(String key);
    }

    /** What the page shows. Before the proof there is no name. */
    static final class State {
        /** `kind` when a PC and a phone ask at once. */
        static final String BOTH = "both";
        final int count;
        final String kind;
        final long until;
        final boolean scanned, full, quiet;
        /** How many digits the new device shows: two through the server, four without it, none with a copied link. */
        final int digits;
        /** Tries that are left for the four. */
        final int left;
        /** Who came with the copied link and waits for a yes: its request, and its name if it told one. */
        final String tap, name;
        State(int count, String kind, long until, boolean scanned, boolean full, boolean quiet) { this(count, kind, until, scanned, full, quiet, 2, 0, null, null); }
        private State(int count, String kind, long until, boolean scanned, boolean full, boolean quiet, int digits, int left, String tap, String name) {
            this.count = count; this.kind = kind; this.until = until; this.scanned = scanned; this.full = full; this.quiet = quiet;
            this.digits = digits; this.left = left; this.tap = tap; this.name = name;
        }
        static State four(String kind, long until, int left, boolean full, boolean quiet) { return new State(1, kind, until, false, full, quiet, 4, left, null, null); }
        static State tap(String tap, String kind, String name, long until) { return new State(1, kind, until, false, false, false, 0, 0, tap, name); }
    }

    enum No {
        NO_MATCH("no-match"), TWO("two"), FULL("full"), NONE("none"), SCAN("scan");
        /** As the page reads it. */
        final String word;
        No(String word) { this.word = word; }
    }

    static final class Entered {
        /** Null: it is in. */
        final No no;
        final String key, kind, name;
        /** So many of the four digits' tries are left; null: they were not those. */
        final Integer left;
        private Entered(No no, String key, String kind, String name, Integer left) { this.no = no; this.key = key; this.kind = kind; this.name = name; this.left = left; }
        static Entered no(No no) { return new Entered(no, null, null, null, null); }
        static Entered wrong(int left) { return new Entered(No.NO_MATCH, null, null, null, left); }
        static Entered in(String key, String kind, String name) { return new Entered(null, key, kind, name, null); }
    }

    /** Hears one of the two, once. */
    interface Then { void entered(Entered entered); void refused(PersonError why); }

    /** One knock of a new device; `address`: who sent it, on the own network. The server counts addresses itself and names none. */
    static final class Knocked {
        final JoinTalk talk;
        final String e, c, address;
        Knocked(JoinTalk talk, String e, String c, String address) { this.talk = talk; this.e = e; this.c = c; this.address = address; }
    }

    private static final class Code { final byte[] value = Crypto.random(DigitProof.SCAN_BYTES); Object timer; }

    /** How long the code's value counts after its view was closed. */
    static final long CODE_MS = 5 * 60_000;
    private static final int SEEN = 4_096;
    /** First words that wait for their turn. */
    static final int WAITING = 32;
    static final int LISTS_A_MINUTE = 60;
    private static final Pattern TWO = Pattern.compile("[0-9]{2}");

    private final Parts parts;
    private final Speaker speaker;
    private final Reach reach;
    private final LongSupplier clock;
    private final Timers timers;
    private final Host host;
    /** Null: nobody asks without the server here. */
    private final Twins twins;
    private List<Held> held = new ArrayList<>();
    private final Refused refused;
    private int wrong;
    private Code code;
    /** Runs while digits count for a scan alone. Opening the code again does not end it: the new device may still show digits. */
    private Object scanned;
    private final Set<String> seen = new LinkedHashSet<>();
    /** Keys whose request came to nothing here; one of them in the list means the person used another of their devices. */
    private final Set<String> missed = new LinkedHashSet<>();
    private final Rate rate;
    private final Again again;
    private final ArrayDeque<Runnable> line = new ArrayDeque<>();
    private boolean moving;
    private int waiting;
    private final ArrayDeque<Runnable> entries = new ArrayDeque<>();
    private boolean entering;
    private final EntryWait wait;
    private boolean stopped;

    Desk(Parts parts, Speaker speaker, Reach reach, LongSupplier clock, Timers timers, Host host) { this(parts, speaker, reach, clock, timers, host, null); }
    Desk(Parts parts, Speaker speaker, Reach reach, LongSupplier clock, Timers timers, Host host, Twins twins) {
        this.parts = parts;
        this.speaker = speaker;
        this.reach = reach;
        this.clock = clock;
        this.timers = timers;
        this.host = host;
        this.twins = twins;
        rate = new Rate(clock);
        again = new Again(speaker, parts.store::look, host::card, timers, rate, host::met);
        refused = new Refused(timers, host::changed);
        wait = new EntryWait(reach, timers, host::changed);
    }

    /** Null: nobody asks. */
    State state() {
        List<Held> scans = at(held, Held.Place.SCAN), shown = scans.isEmpty() ? shown() : scans;
        if (shown.isEmpty()) return null;
        long until = 0;
        for (Held one : shown) until = Math.max(until, one.until);
        return new State(shown.size(), kindOf(shown), until, !scans.isEmpty(), scans.isEmpty() && refused.at(Held.Place.SERVER), quiet());
    }

    /** The notice can outlast a scan, so it covers the typed requests behind it as well. */
    String noticeKind() { return kindOf(shown()); }

    private static String kindOf(List<Held> requests) {
        if (requests.isEmpty()) return null;
        String kind = requests.get(0).kind;
        for (Held one : requests) if (!one.kind.equals(kind)) return State.BOTH;
        return kind;
    }

    /** Too many requests came to nothing: new ones are held, but nothing rings. */
    boolean quiet() { return parts.tries.quiet(); }

    /** The entry the page is at: only digits typed under this name count, so a page that shows an older one tries nothing. */
    String group() { return wait.group(); }
    /** Null: no digits wait. By this name they can still be taken back. */
    String waits() { return wait.waiting(); }
    /** Digits are being tried now, and can no longer be taken back. */
    boolean checking() {
        if (wait.waiting() != null) return false;
        for (Held one : held) if (one.tried) return true;
        return false;
    }
    void cancelEntry(String waits) { wait.cancel(waits); }

    // ------------------------------------------------------------------ what the person does

    /** The person typed two digits. One entry at a time; it takes a few seconds. */
    void enter(String digits, Then then) {
        String since = wait.group();
        entries.add(() -> step(then, () -> {
            if (digits == null || !TWO.matcher(digits).matches()) throw new PersonError("bad_request", "Type the two digits the new device shows.");
            here();
            parts.tries.agentsMay();
            wait.settled(since, open(), (proceed) -> step(then, () -> {
                here();
                if (proceed && since.equals(wait.group())) enter(digits, open(), then);
                else told(() -> then.entered(Entered.no(No.NONE)));
            }));
        }));
        nextEntry();
    }

    /** The person says no, to all of them. */
    void decline() {
        List<Held> shown = shown();
        if (shown.isEmpty()) return;
        parts.tries.miss(false);
        for (Held one : shown) {
            missed.add(one.heard.key);
            one.talk.say(Json.map("t", "declined")); // the code of the end is not sealed, so it alone says nothing
            drop(one, JoinWords.DECLINED);
        }
    }

    /** The code is on the screen: a new value each time. The person is there, so it rings again. What comes back is what the code says. */
    String openCode() {
        Place place = host.place();
        if (place == null) throw new PersonError("unavailable", "My ID has no number yet. Connect to the internet first.");
        forgetCode();
        code = new Code();
        wrong = 0;
        boolean quiet = quiet();
        parts.tries.loud();
        if (quiet) host.changed(); // told only then: a screen that asks again at every change would ask for ever
        return ScanCode.text(place.number, place.device, code.value, place.at);
    }

    void codeClosed() {
        Code shown = code;
        if (shown != null && shown.timer == null) shown.timer = timers.set(() -> { if (code == shown) code = null; }, CODE_MS);
    }

    void stop() {
        if (stopped) return;
        stopped = true;
        forgetCode();
        forgetScan();
        refused.stop();
        again.stop();
        for (Held one : new ArrayList<>(held)) drop(one, JoinWords.UNAVAILABLE);
    }

    // ------------------------------------------------------------------ what the ways bring

    /** A request was refused because this phone holds as many as it may: by the server (`address` null), or by this phone on the own
     *  network. In turn, after the requests that came before it. */
    void full(String address) { inTurn(() -> refuse(address == null ? Held.Place.SERVER : Held.Place.NEAR, address)); }

    void hear(Knocked knock) {
        if (stopped) { knock.talk.end(JoinWords.UNAVAILABLE); return; }
        if (waiting >= WAITING) { knock.talk.end(JoinWords.FULL); full(knock.address); return; }
        waiting++;
        inTurn(() -> {
            waiting--;
            try { heard(knock); } catch (RuntimeException failed) { knock.talk.end(JoinWords.UNAVAILABLE); }
        });
    }

    /** The list changed: somebody whose request came to nothing here may have come in through another device. */
    void listed() {
        List<String> keys = new ArrayList<>(missed);
        for (Held one : held) keys.add(one.heard.key);
        for (String key : keys) {
            if (!speaker.trusts(key)) continue;
            missed.clear();
            parts.tries.loud();
            host.changed();
            return;
        }
    }

    /** The other request of a device here came, went, or did not come in time. */
    void twins() {
        if (stopped) return;
        for (Held one : new ArrayList<>(held)) {
            if (one.both == null || one.tried || one.over) continue;
            Twins.Is is = twins.of(one.both);
            if (is == Twins.Is.SHOWN) { if (one.hidden) show(one); continue; }
            one.hidden = true;
            if (is == Twins.Is.OVER) drop(one, JoinWords.UNAVAILABLE);
        }
        host.changed();
    }

    /** The other way brought nothing: it stands here like any that never had one. */
    private void show(Held one) {
        if (full(one.place, false)) { drop(one, JoinWords.FULL); refuse(one.place, one.address); return; }
        if (shown().isEmpty()) wait.reset();
        one.hidden = false;
        if (!quiet()) host.ring(one.kind);
    }

    private void heard(Knocked knock) {
        JoinTalk talk = knock.talk;
        if (stopped || talk.over()) { talk.end(JoinWords.UNAVAILABLE); return; }
        JoinSeal.Cipher cipher = JoinSeal.answer(host.box(), knock.e);
        Map<String, Object> first = cipher == null || knock.c == null ? null : SealedTalk.open(cipher, knock.c);
        if (first == null) { talk.end(JoinWords.UNAVAILABLE); return; }
        SealedTalk sealed = new SealedTalk(talk, cipher);
        if (!Double.valueOf(JoinWords.VERSION).equals(first.get("v"))) { sealed.end(JoinWords.OLD_APP); return; }
        if (first.containsKey("again")) { again.hear(sealed, first.get("again"), knock.e); return; }
        Look look = parts.store.look();
        Object kind = first.get("kind");
        boolean known = Notes.Card.PC.equals(kind) || Notes.Card.PHONE.equals(kind);
        Map<String, Object> ask = object(first.get("ask"));
        if (!known || ask == null || look.me == null || look.root == null) { sealed.end(JoinWords.UNAVAILABLE); return; }
        String request = String.valueOf(ask.get("request")), id = ask.get("key") + "|" + request + "|" + ask.get("y");
        for (Held one : held) if (one.id.equals(id)) { other(one, sealed, knock.address); return; }
        DigitProof.Heard heard = DigitProof.hear(ask, look.root, look.me, code == null ? null : code.value);
        // A mark that does not hold ends it like any other request that cannot be used, whether a code is open or not.
        if (heard == null || seen.contains(request) || speaker.trusts(heard.key)) { sealed.end(JoinWords.UNAVAILABLE); return; }
        Held.Place place = heard.scanned ? Held.Place.SCAN : knock.address == null ? Held.Place.SERVER : Held.Place.NEAR;
        String both = twins != null && place != Held.Place.SCAN ? bothOf(first.get("ask2")) : null;
        Twins.Is is = both == null ? Twins.Is.SHOWN : twins.of(both);
        if (is == Twins.Is.OVER) { sealed.end(JoinWords.UNAVAILABLE); return; }
        boolean hidden = is == Twins.Is.HIDDEN;
        if (full(place, hidden)) {
            sealed.end(JoinWords.FULL);
            if (place != Held.Place.SCAN && !hidden) refuse(place, knock.address);
            return;
        }
        if (seen.size() >= SEEN) seen.remove(seen.iterator().next());
        seen.add(request);
        Held one = new Held(id, place, heard, sealed, (String) kind, clock.getAsLong() + JoinWords.OPEN_MS, knock.address);
        one.both = both;
        one.hidden = hidden;
        hold(one);
    }

    private static String bothOf(Object said) { return said instanceof String && ((String) said).length() <= 120 ? (String) said : null; }

    /** Hidden ones have places of their own, so whoever only claims to ask twice takes none from the others. */
    private boolean full(Held.Place place, boolean hidden) {
        return only(at(held, place), (one) -> one.hidden == hidden).size() >= (place == Held.Place.SERVER ? 2 : 1);
    }

    @SuppressWarnings("unchecked") // names are the only keys the parser makes
    private static Map<String, Object> object(Object value) { return value instanceof Map ? (Map<String, Object>) value : null; }

    private void hold(Held one) {
        one.timer = timers.set(() -> miss(one, JoinWords.TIMEOUT), JoinWords.OPEN_MS);
        boolean rings = !quiet() && !one.hidden;
        held.add(one);
        listen(one);
        if (one.heard.scanned) {
            wait.reset();
            forgetScan();
            scanned = timers.set(() -> scanned = null, JoinWords.OPEN_MS);
            one.talk.say(Json.map("t", "here"));
        }
        host.changed();
        if (rings && held.contains(one)) host.ring(one.kind);
    }

    /** The same request by the other way: on the own network it can still be tried when the server's places are taken. */
    private void other(Held one, SealedTalk sealed, String address) {
        if (one.place != Held.Place.SERVER || one.tried || address == null) { sealed.end(JoinWords.TAKEN); return; }
        if (full(Held.Place.NEAR, one.hidden)) { if (!one.hidden) refuse(Held.Place.NEAR, address); sealed.end(JoinWords.TAKEN); return; } // refused there like any other
        SealedTalk before = one.talk;
        one.place = Held.Place.NEAR;
        one.address = address;
        one.talk = sealed;
        before.end(JoinWords.TAKEN);
        listen(one);
        host.changed();
    }

    private void listen(Held one) {
        SealedTalk talk = one.talk;
        talk.hear(new SealedTalk.Ear() {
            @Override public void word(Map<String, Object> word) { if (one.talk == talk && !one.over) said(one, word); }
            @Override public void end(String why) { if (one.talk == talk) miss(one, null); }
        });
    }

    private void said(Held one, Map<String, Object> word) {
        Object t = word.get("t");
        if ("gone".equals(t) && !one.asked) {
            one.asked = true;
            DeviceList list = parts.store.look().list;
            boolean tells = list != null && Keys.isKey(word.get("key")) && rate.take("gone", LISTS_A_MINUTE);
            one.talk.say(Json.map("t", "gone", "list", tells ? Line.maps(JoinTold.goneOf(list, (String) word.get("key"))) : new ArrayList<>()));
        } else if ("end".equals(t) && one.answered && !one.looked) {
            one.looked = true;
            try { one.proven = one.heard.finish(object(word.get("end"))); }
            catch (DigitProof.NoMatch | RuntimeException wrongProof) { drop(one, JoinWords.NO_MATCH); return; }
            one.talk.next(JoinSeal.proven(one.proven));
            one.moved.run();
        } else if ("join".equals(t) && one.proven != null && one.join == null) {
            one.join = word;
            one.moved.run();
        } else miss(one, JoinWords.UNAVAILABLE);
    }

    // ------------------------------------------------------------------ the digits

    private static List<Held> only(List<Held> of, Predicate<Held> which) {
        List<Held> some = new ArrayList<>();
        for (Held one : of) if (which.test(one)) some.add(one);
        return some;
    }

    private static List<Held> at(List<Held> of, Held.Place place) { return only(of, (one) -> one.place == place); }

    /** What the person sees. */
    private List<Held> shown() { return only(held, (one) -> !one.hidden); }

    /** On an older page two digits are typed while the device's other request stands there: then they are for the hidden one. */
    private List<Held> open() {
        List<Held> shown = shown();
        return only(shown.isEmpty() ? held : shown, (one) -> !one.tried);
    }

    private void enter(String digits, List<Held> open, Then then) {
        if (open.isEmpty()) { no(then, No.NONE); return; }
        List<Held> scan = at(open, Held.Place.SCAN);
        if (scan.isEmpty() && scanned != null) { no(then, No.SCAN); return; } // no try and no wrong entry
        boolean nearAlone = refused.at(Held.Place.SERVER) || reach.is() == Reach.Is.AWAY;
        List<Held> tried = !scan.isEmpty() ? scan : !nearAlone ? open : refused.at(Held.Place.NEAR) ? Collections.emptyList() : at(open, Held.Place.NEAR);
        if (tried.isEmpty()) { no(then, No.FULL); return; }
        // Written down first, so the count holds when this phone is switched off in between.
        if (!parts.tries.miss(false)) throw new PersonError("unavailable", "This phone could not write to its storage. Try again.");
        for (Held one : tried) one.tried = true;
        host.changed();
        for (Held one : tried) answer(one, digits);
        List<Held> answered = only(tried, (one) -> one.answered);
        if (answered.isEmpty()) {
            parts.tries.unmiss(); // none of them could be answered at all: that was no entry
            here();
            no(then, No.NONE);
            return;
        }
        until(JoinWords.OTHERS_MS, answered, () -> only(answered, (one) -> !one.over && one.proven == null).isEmpty(), then, () -> {
            List<Held> right = right(answered);
            if (right.size() != 1) { none(answered, right.isEmpty() ? No.NO_MATCH : No.TWO, then); return; }
            Held one = right.get(0);
            // It asks the others whether this phone was removed; a second right proof that comes meanwhile still counts.
            until(JoinWords.JOIN_MS, answered, () -> right(answered).size() != 1 || one.join != null, then, () -> {
                if (right(answered).size() > 1) none(answered, No.TWO, then);
                else if (one.join == null || one.over) none(answered, No.NO_MATCH, then);
                else letIn(one, answered, then);
            });
        });
    }

    private static List<Held> right(List<Held> of) { return only(of, (one) -> one.proven != null && !one.over); }

    private void answer(Held one, String digits) {
        timers.clear(one.timer);
        try {
            Map<String, Object> answer = one.heard.answer(digits);
            one.answered = true;
            one.talk.say(Json.map("t", "answer", "answer", answer));
        } catch (DigitProof.NoMatch | RuntimeException noAnswer) { drop(one, JoinWords.UNAVAILABLE); } // a point that cannot be used gives its place back
    }

    private void letIn(Held one, List<Held> tried, Then then) {
        here();
        String peer = one.proven.peer;
        Speaker.LetIn in;
        try { in = Keys.isSig(one.join.get("sig")) ? speaker.letIn(peer, one.proven.join, (String) one.join.get("sig")) : null; }
        catch (RuntimeException unwritten) {
            for (Held each : tried) drop(each, JoinWords.UNAVAILABLE); // the record cannot be written at the moment
            throw unwritten;
        }
        if (in != null && (in.entry != null || in.why != null)) parts.tries.agentsMay();
        if (in == null || in.entry == null) {
            Taking.NoRoom why = in == null ? null : in.why;
            for (Held each : tried) drop(each, why == Taking.NoRoom.FULL ? JoinWords.FINISHED : JoinWords.NO_MATCH);
            if (why == Taking.NoRoom.DEEP) throw PersonError.refuse("This device can let in no more devices. Type the digits on another one of yours.");
            if (why == Taking.NoRoom.FULL) throw PersonError.refuse("This My ID holds as many devices as it can.");
            no(then, No.NO_MATCH);
            return;
        }
        Notes.Card card = Notes.Card.of(one.join.get("card"));
        again.endLater(one.talk);
        one.talk.say(Json.map("t", "list", "list", Line.maps(speaker.give(peer).list), "card", host.card().map()));
        close(one);
        for (Held each : tried) drop(each, JoinWords.NO_MATCH);
        parts.tries.loud();
        missed.clear();
        wrong = 0;
        forgetCode();
        forgetScan();
        host.came(in.entry, card, one.kind);
        host.changed();
        told(() -> then.entered(Entered.in(peer, card == null ? one.kind : card.kind, card == null ? null : card.name)));
    }

    /** Nobody comes in, and all of them are closed. The person has to start again on the new device. */
    private void none(List<Held> tried, No no, Then then) {
        for (Held one : tried) { missed.add(one.heard.key); drop(one, JoinWords.NO_MATCH); }
        here();
        wrong++;
        host.changed();
        no(then, no == No.NO_MATCH && wrong >= Tries.MISSED ? No.SCAN : no);
    }

    /** It came to nothing. One that digits were tried against was counted with those. */
    private void miss(Held one, String why) {
        if (one.over) return;
        if (!one.tried && !one.hidden) { parts.tries.miss(false); missed.add(one.heard.key); }
        drop(one, why);
    }

    private void drop(Held one, String why) {
        if (one.over) return;
        close(one);
        one.talk.end(why);
        host.changed();
    }

    private void close(Held one) {
        one.over = true;
        one.heard.close();
        timers.clear(one.timer);
        held = only(held, (each) -> each != one);
        while (missed.size() > PersonProof.MAX_LINKS) missed.remove(missed.iterator().next());
        one.moved.run();
        if (!one.hidden && shown().isEmpty() || one.place == Held.Place.SCAN) wait.reset();
    }

    /** One was refused there. Not when it came from the address that is held: that is one device, asking twice. */
    private void refuse(Held.Place place, String address) {
        if (stopped) return;
        if (address != null) for (Held one : at(held, Held.Place.NEAR)) if (address.equals(one.address)) return;
        refused.mark(place);
    }

    private void forgetCode() {
        if (code != null && code.timer != null) timers.clear(code.timer);
        code = null;
    }

    private void forgetScan() {
        if (scanned != null) timers.clear(scanned);
        scanned = null;
    }

    private void here() { if (stopped) throw PersonError.refuse("Another part of Autark speaks for this device now. Try again."); }

    // ------------------------------------------------------------------ one after another

    /** Each piece in a step of its own, so what comes meanwhile stands in line and is counted (`WAITING`). */
    private void inTurn(Runnable work) {
        line.add(work);
        if (!moving) { moving = true; timers.set(this::nextPiece, 0); }
    }

    private void nextPiece() {
        Runnable work = line.poll();
        moving = !line.isEmpty();
        if (moving) timers.set(this::nextPiece, 0);
        if (work != null) work.run();
    }

    private void nextEntry() {
        if (entering || entries.isEmpty()) return;
        entering = true;
        entries.remove().run();
    }

    private void no(Then then, No why) { told(() -> then.entered(Entered.no(why))); }

    /** This entry is over; the next one gets its turn. */
    private void told(Runnable tells) {
        entering = false;
        if (!entries.isEmpty()) timers.set(this::nextEntry, 0);
        try { tells.run(); } catch (RuntimeException deaf) { /* whoever asked could not hear it; the desk goes on */ }
    }

    /** One step of an entry: what it throws is what the person reads. */
    private void step(Then then, Runnable work) {
        try { work.run(); }
        catch (PersonError why) { told(() -> then.refused(why)); }
        catch (RuntimeException broken) { told(() -> then.refused(new PersonError("unavailable", "This did not work. Try again."))); }
    }

    /** Until `done`, or the time is over; `next` in a step of its own then. */
    private void until(long ms, List<Held> ones, BooleanSupplier done, Then then, Runnable next) {
        boolean[] ended = {false};
        Object[] timer = {null};
        Runnable end = () -> {
            if (ended[0]) return;
            ended[0] = true;
            timers.clear(timer[0]);
            for (Held one : ones) one.moved = Held.NOTHING;
            timers.set(() -> step(then, next), 0);
        };
        timer[0] = timers.set(end, ms);
        Runnable look = () -> { if (done.getAsBoolean()) end.run(); };
        for (Held one : ones) one.moved = look;
        look.run();
    }
}
