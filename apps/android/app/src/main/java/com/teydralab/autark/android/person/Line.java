// What two devices of one person say to each other on a line that is up (My ID, 24.12.2026), as the desktop's runtime/person/line.ts.
//   {"t":"list","v":1,"list":[...],"card":{"name","kind"},"cards":{key:{"name","kind"}},"agents":{entry:name}}   to one that is in here
//   {"t":"have","v":1,"h":digest}                     the answer to a list, after what was new in it was taken; with "left":true the last
//                                                     word to one that left by itself: this is known here, whatever else the two hold
//   {"t":"ping","v":1,"n":word,"h":digest}           from another device that is in: the list first if the digests differ
//   {"t":"pong","v":1,"n":word,"h":digest}           the answer, with the same word and this phone's digest
//   {"t":"notice","v":1,"notice":{"chain","removal"}} to one that is out here: its own removal and nothing else
//   {"t":"heard","v":1}                               its answer: now it knows
// What the other side sends is as strange as its key allows: who may say what is decided by Speaker, and what stands beside the list is
// taken as plain text and never decides anything. Fields and kinds of messages nobody knows yet are passed over.
// Every message has a price (Patience), and what it asks for is done when it is its device's turn (Turns). No more than MAX_WAITING of
// them wait: the line ends with the next one, and what waited goes with it.
// Owns: these messages. Never: the encryption, a socket, whom to connect to. All of it on My ID's one thread.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.LongSupplier;
import java.util.function.Predicate;

public final class Line {
    private static final int MAX_ID = 64;
    private static final int MAX_TOLD = 256;
    private static final int MAX_AGAIN = 3;
    /**
     * Messages of one line that wait for their turn. An honest device has one or two there, however long its list is: a list is one message,
     * and it tells the next one only when it is its own turn. A new line begins with the whole list, so nothing gets lost.
     */
    static final int MAX_WAITING = 8;
    /** The kinds of the list itself. */
    private static final Set<String> OWN = new HashSet<>(Arrays.asList("list", "have", "notice", "heard", "ping", "pong"));

    /** The encrypted connection to one device. */
    public interface Channel {
        void send(Map<String, Object> message) throws Exception;
        /** Right too when it is closed. */
        void close();
    }

    /** What every line of this phone shares. */
    public static final class Deps {
        final PersonStore store;
        final Speaker speaker;
        final Notes notes;
        final LongSupplier clock;
        final Around around;
        public Deps(PersonStore store, Speaker speaker, Notes notes, LongSupplier clock, Around around) {
            this.store = store;
            this.speaker = speaker;
            this.notes = notes;
            this.clock = clock;
            this.around = around;
        }
    }

    public interface Around {
        /** This phone's own name and kind. */
        Notes.Card card();
        /** The list is another one now: every other line has to tell it. */
        void changed();
        /** Only names, times or who has heard what: the screen may ask again. */
        void noted();
        /** Something else than the list, of a device this phone trusts now: {t, v, ...}. Its form is for who reads it to check. */
        default void further(Line line, Map<?, ?> said) {}
    }

    /** The key of the other device, as the handshake proved it. */
    public final String peer;
    private final Channel channel;
    private final Deps deps;
    private final Patience.Purse purse;
    private final Consumer<Runnable> turn;
    private final Runnable removalHeard;
    /** This phone ended it: what still waits for its turn counts for nothing. A line the other side closed is heard to its end. */
    private boolean over;
    /** What waits for its turn, the next one first. A JSON null is a message too. */
    private final List<Object> waiting = new LinkedList<>();
    /** The digest of what this phone told last, and how often it told again since both held the same. */
    private String told = "";
    private int again;
    private boolean noticed;
    /** Only while ending: the same signed removal may be answered once on this standing line. */
    private Map<String, Object> removal;
    /** This phone has said its last word here, `heard` or `have` to one that left by itself: the other side closes the line. */
    boolean last;

    /** `turn` does a thing when it is this device's turn. */
    public Line(String peer, Channel channel, Deps deps, Patience.Purse purse, Consumer<Runnable> turn) {
        this(peer, channel, deps, purse, turn, () -> {});
    }

    Line(String peer, Channel channel, Deps deps, Patience.Purse purse, Consumer<Runnable> turn, Runnable removalHeard) {
        this.removalHeard = removalHeard;
        this.peer = peer;
        this.channel = channel;
        this.deps = deps;
        this.purse = purse;
        this.turn = turn;
    }

    /** The short name of an entry, for what stands beside the list. */
    static String entryId(Entry entry) { return hash(entry.id()); }

    /** Entries in any order give the same digest: what both sides hold is a set. */
    static String digestOf(List<Entry> list) {
        List<String> ids = new ArrayList<>();
        for (Entry entry : list) ids.add(entryId(entry));
        Collections.sort(ids);
        return hash(String.join("\n", ids));
    }

    private static String hash(String text) { return Crypto.b64url(Crypto.sha256(Crypto.utf8(text))); }

    public void close() { over = true; waiting.clear(); channel.close(); }

    /** A message of the other device came in: any JSON value. */
    public void gets(Object message) {
        if (over) return;
        if (!purse.spend(Patience.Cost.MESSAGE)) { close(); return; }
        if (last) return;
        if (removal != null) { repeat(message); return; }
        if (waiting.size() == MAX_WAITING) { close(); return; }
        waiting.add(message);
        turn.accept(() -> {
            if (over || removal != null) return;
            Patience.Cost cost;
            try { cost = hear(waiting.remove(0)); } catch (RuntimeException notNow) { cost = new Patience.Cost(0, 0, Patience.How.FAILED); } // the record cannot be read or written now: the next line tries again
            if (!purse.spend(cost)) close();
        });
    }

    /** Turns have stopped. The same notice may already be waiting for its turn, or come in the last seconds. */
    void removed(Entry entry) {
        removal = entry.map();
        while (!waiting.isEmpty()) repeat(waiting.remove(0));
    }

    private void repeat(Object message) {
        if (last || over || !(message instanceof Map)) return;
        Map<?, ?> said = (Map<?, ?>) message;
        if (!"notice".equals(said.get("t"))) return;
        Object notice = said.get("notice");
        if (notice instanceof Map && removal.equals(((Map<?, ?>) notice).get("removal"))) reply();
    }

    private void reply() { last = true; say(Json.map("t", "heard", "v", 1)); }

    /** Says what this phone knows: the list to one that is in, its own removal to one that is out, to one that left by itself only that
     *  this is known here, nothing to anybody else. */
    public void tell() {
        if (last || removal != null) return;
        Taking.Given given = deps.speaker.give(peer);
        if (given == null || given.notice != null) {
            Look look = deps.store.look();
            if (left(look)) { answer(look); return; }
        }
        if (given == null) { close(); return; }
        if (given.notice != null) {
            say(Json.map("t", "notice", "v", 1, "notice", map(given.notice)));
            return;
        }
        Notes.Kept kept = deps.notes.read();
        Set<String> keys = new HashSet<>();
        Set<String> ids = new HashSet<>();
        for (Entry entry : given.list) {
            if (entry.kind == Entry.Kind.OPEN || entry.kind == Entry.Kind.ADD) keys.add(entry.key);
            ids.add(entryId(entry));
        }
        Map<String, Object> cards = new LinkedHashMap<>();
        for (Map.Entry<String, Notes.Card> card : kept.cards.entrySet()) if (cards.size() < MAX_TOLD && keys.contains(card.getKey())) cards.put(card.getKey(), card.getValue().map());
        Map<String, Object> agents = new LinkedHashMap<>(kept.agents);
        agents.keySet().retainAll(ids);
        for (Iterator<String> first = agents.keySet().iterator(); agents.size() > MAX_TOLD;) { first.next(); first.remove(); } // the last ones
        told = digestOf(given.list);
        say(Json.map("t", "list", "v", 1, "list", maps(given.list), "card", deps.around.card().map(), "cards", cards, "agents", agents));
    }

    static Map<String, Object> map(Taking.Notice notice) { return Json.map("chain", maps(notice.chain), "removal", notice.removal.map()); }

    static List<Object> maps(List<Entry> entries) {
        List<Object> all = new ArrayList<>();
        for (Entry entry : entries) all.add(entry.map());
        return all;
    }

    private void say(Map<String, Object> message) {
        try { channel.send(message); } catch (Exception broken) { close(); }
    }

    /** The other device left by itself, and this phone is still in. */
    private boolean left(Look look) { return look.is == Look.Is.IN && Whom.wentItself(look.list, peer); }

    /** The answer to a list, and the last word to a device that left. */
    private void answer(Look look) {
        Map<String, Object> have = Json.map("t", "have", "v", 1, "h", digestOf(look.list == null ? Collections.emptyList() : look.list.entries));
        last = left(look);
        if (last) have.put("left", true);
        say(have);
    }

    /** What it cost beside the message itself. After the last word nothing counts any more. */
    private Patience.Cost hear(Object message) {
        if (last || !(message instanceof Map)) return Patience.Cost.NOTHING;
        Map<?, ?> said = (Map<?, ?>) message;
        Object t = said.get("t");
        if ("list".equals(t) || "notice".equals(t)) {
            if (!purse.may()) { close(); return Patience.Cost.NOTHING; }
            return "list".equals(t) ? list(said) : notice(said.get("notice"));
        }
        if ("have".equals(t) && said.get("h") instanceof String) have((String) said.get("h"), Boolean.TRUE.equals(said.get("left")));
        else if ("heard".equals(t)) heard();
        else if ("ping".equals(t)) return ping(said);
        else if (t instanceof String && Integer.valueOf(1).equals(whole(said.get("v"))) && !OWN.contains(t) && removal == null && deps.speaker.trustedList(peer) != null) deps.around.further(this, said);
        return Patience.Cost.NOTHING;
    }

    private static Object whole(Object number) { return number instanceof Number && ((Number) number).doubleValue() == ((Number) number).intValue() ? ((Number) number).intValue() : null; }

    /** Says something else than the list (the desktop's person/talk.ts). False: this line says no more to this device. */
    boolean further(Map<String, Object> message) {
        if (over || last || removal != null || deps.speaker.trustedList(peer) == null) return false;
        say(message);
        return !over;
    }

    /** A ping asks for news, not an acknowledgement of a removal. The pong comes after any list it brought. */
    private Patience.Cost ping(Map<?, ?> message) {
        DeviceList list = deps.speaker.trustedList(peer);
        if (list == null) return Patience.Cost.NOTHING;
        String digest = digestOf(list.entries);
        boolean differs = !digest.equals(message.get("h"));
        if (differs) tell();
        Object word = message.get("n");
        if (word instanceof String && ((String) word).length() <= MAX_ID && !over && !last && removal == null) {
            DeviceList now = differs ? deps.speaker.trustedList(peer) : list;
            if (now != null) say(Json.map("t", "pong", "v", 1, "n", word, "h", now == list ? digest : digestOf(now.entries)));
        }
        // Sending the list costs as much as opening a line; gets already charged for the message.
        return differs ? new Patience.Cost(Patience.OPENING.messages - 1, 0, null) : Patience.Cost.NOTHING;
    }

    private Patience.Cost list(Map<?, ?> message) {
        Speaker.Took took = deps.speaker.take(peer, message.get("list"));
        if (took == null) { tell(); return Patience.Cost.NOTHING; } // it is out here: it hears that and nothing else
        Patience.How how = took.stopped ? Patience.How.STOPPED : took.useless > 0 ? null : Patience.How.FINE; // a newer version's entries are no fault
        boolean noted = false;
        if (!took.stopped) try { noted = beside(message, took.refused); } catch (RuntimeException notNow) { how = Patience.How.FAILED; }
        if (took.news > 0) deps.around.changed(); else if (noted) deps.around.noted();
        return new Patience.Cost(0, (int) took.useless, how);
    }

    /** What stands beside a list, and the answer to it. True: something is different now. */
    private boolean beside(Map<?, ?> message, int refused) {
        Look look = deps.store.look();
        List<Entry> list = look.list == null ? Collections.emptyList() : look.list.entries;
        Set<String> ever = look.list == null ? Collections.emptySet() : look.list.standing().ever;
        Map<String, String> signers = new HashMap<>();
        for (Entry entry : list) signers.put(entryId(entry), entry.kind == Entry.Kind.OPEN ? entry.key : entry.by);
        // Only what is taken along, not the message: the note may have to wait.
        long at = deps.clock.getAsLong();
        Notes.Card card = Notes.Card.of(message.get("card"));
        Map<String, Notes.Card> cards = new LinkedHashMap<>();
        first(message.get("cards"), (key, value) -> {
            Notes.Card other = Notes.Card.of(value);
            if (other != null && !key.equals(look.me) && !key.equals(peer) && ever.contains(key)) cards.put(key, other);
        });
        Map<String, String> agents = new LinkedHashMap<>();
        first(message.get("agents"), (id, value) -> {
            String agent = Notes.plain(value);
            String signer = signers.get(id);
            if (agent != null && signer != null && !signer.equals(look.me)) agents.put(id, agent);
        });
        Set<String> there = refused == 0 && message.get("list") instanceof List ? idsOf((List<?>) message.get("list")) : null;
        boolean noted = deps.notes.change((there == null ? "part " : "list ") + peer, kept -> {
            kept.heard.put(peer, at);
            if (card != null) kept.cards.put(peer, card.itsOwn());
            for (Map.Entry<String, Notes.Card> other : cards.entrySet()) {
                Notes.Card before = kept.cards.get(other.getKey());
                if (before == null || !before.own) kept.cards.put(other.getKey(), other.getValue());
            }
            for (Map.Entry<String, String> agent : agents.entrySet()) if (signers.get(agent.getKey()).equals(peer) || !kept.agents.containsKey(agent.getKey())) kept.agents.put(agent.getKey(), agent.getValue());
            if (there != null) knows(kept, there::contains);
        });
        answer(look);
        return noted;
    }

    /** The other side holds exactly what this one does, so it knows every removal made here. Otherwise it hears the list once more.
     *  A phone that left takes no list any more, so theirs may stay another one for good: `left` says that they know of its leaving.
     *  Then it has nothing more to say and closes the line; the other side waits for it. */
    private void have(String h, boolean left) {
        Look look = deps.store.look();
        String mine = digestOf(look.list == null ? Collections.emptyList() : look.list.entries);
        boolean same = h.equals(mine);
        Entry leaving = look.is == Look.Is.LEFT ? Whom.leaveOf(look.list, look.me) : null;
        if (same || leaving != null && left) {
            again = 0;
            String word = leaving == null ? null : entryId(leaving);
            long at = deps.clock.getAsLong();
            if (deps.notes.change((same ? "have " : "left ") + peer, kept -> { kept.heard.put(peer, at); knows(kept, own -> same || own.equals(word)); })) deps.around.noted();
            if (leaving != null) close();
        } else if (!told.equals(mine) && again++ < MAX_AGAIN) tell();
    }

    /** Only the first one on a line is looked at. */
    private Patience.Cost notice(Object notice) {
        if (noticed) return Patience.Cost.NOTHING;
        noticed = true;
        Speaker.Heard heard = deps.speaker.hear(peer, notice);
        if (heard.holds) reply();
        if (heard.holds || heard.news > 0) deps.around.changed();
        return new Patience.Cost(0, (int) heard.useless, heard.stopped ? Patience.How.STOPPED : null);
    }

    /** Counts only from one that is out here; a device that is in cannot make this one forget to tell it. */
    private void heard() {
        Taking.Given given = deps.speaker.give(peer);
        if (given == null || given.notice == null) return;
        long at = deps.clock.getAsLong();
        if (deps.notes.change("told " + peer, kept -> kept.told.put(peer, at))) {
            removalHeard.run();
            deps.around.noted();
        }
        close();
    }

    private void knows(Notes.Kept kept, Predicate<String> does) {
        for (Map.Entry<String, List<String>> removal : kept.knows.entrySet()) if (!removal.getValue().contains(peer) && does.test(removal.getKey())) removal.getValue().add(peer);
    }

    private interface Row { void is(String key, Object value); }

    /** The first MAX_TOLD rows of an object of the other side; nothing when it is none. */
    private static void first(Object rows, Row each) {
        if (!(rows instanceof Map)) return;
        int count = 0;
        for (Map.Entry<?, ?> row : ((Map<?, ?>) rows).entrySet()) {
            if (count++ >= MAX_TOLD) return;
            each.is((String) row.getKey(), row.getValue());
        }
    }

    /** The entries in the list the other side sent. Only asked for one of which nothing was refused. */
    private static Set<String> idsOf(List<?> given) {
        Set<String> ids = new HashSet<>();
        for (Object value : given) { Entry entry = Entry.in(value); if (entry != null) ids.add(entryId(entry)); }
        return ids;
    }
}
