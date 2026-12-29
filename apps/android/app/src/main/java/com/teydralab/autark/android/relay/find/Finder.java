// Owns: one device key of this phone on the public relays (29.12.2026): its inbox (every device it knows, its door, and for two
// minutes who asks at that door), which message belongs to whom, and waking a PC that rests. Whoever is in the list is knocked at.
// Everything public here may be called from any thread; App is asked on Due's thread and must not wait there.
// Never: the lists themselves, a link, or a word's meaning: App has them.
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.relay.Crypto;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.UnaryOperator;

public final class Finder {
    /** Another device as the app's list has it. */
    public static final class Other {
        /** Its Ed25519 device key, base64url. */
        final String key;
        final boolean phone, known, removed;
        /** Its kind is not known: it is taken for a phone until one of its offers is missed (Pair). */
        final boolean unsure;
        /** Never gets a link: it is a friend's, so only texts and their confirmations go between the two (Pair). */
        final boolean texts;
        final List<Map<String, Object>> row;
        final Map<String, Object> gone;

        private Other(String key, Boolean phone, boolean known, boolean removed, boolean texts, List<Map<String, Object>> row, Map<String, Object> gone) {
            this.key = key;
            this.phone = phone == null || phone;
            unsure = phone == null;
            this.known = known;
            this.removed = removed;
            this.texts = texts;
            this.row = row;
            this.gone = gone;
        }

        /** `phone`: null when nobody here knows it. `known`: heard over the relays in an earlier run. `row`: what shows it that this device belongs to it, or null. */
        public static Other listed(String key, Boolean phone, boolean known, List<Map<String, Object>> row) { return new Other(key, phone, known, false, false, row, null); }
        /** Taken out: it hears `gone` (a word) when it knocks, and nothing else. */
        public static Other removed(String key, Map<String, Object> gone) { return new Other(key, true, true, true, false, null, gone); }
        /** To write with, and nothing else. */
        public static Other texts(String key) { return new Other(key, null, true, false, true, null, null); }
    }

    public interface Exchange { CompletableFuture<String> with(String sdp); }

    /** A room at a company PC for this phone and one other, kept until `end` (which must not wait). */
    public interface Passage {
        /** This phone's login, and the one for the other. */
        Pass mine();
        Pass theirs();
        void end();
    }

    /** The app behind it. A wrong device can cause each of these but never get through the handshake that follows. */
    public interface App {
        /** Makes an offer, gives its SDP to `exchange` and goes on with the answer's. */
        void offer(String key, Exchange exchange);
        /** Answers an offer; the SDP goes to `send`. */
        void answer(String key, String offer, Consumer<String> send);
        /** The same two, also through the company PC of `pass` (null: straight only). */
        default void offer(String key, Pass pass, Exchange exchange) { offer(key, exchange); }
        default void answer(String key, String offer, Pass pass, Consumer<String> send) { answer(key, offer, send); }
        /** Asks this phone's company for a PC that passes on; null when there is none. */
        default void passage(Consumer<Passage> then) { then.accept(null); }
        /** Where the other device (a PC) can be reached from outside now: ip:port. */
        void addresses(String key, List<String> at);
        /** The first word of it in this run. */
        void heard(String key);
        /** One of the two has an older app: this one, or the other. */
        void old(String key, boolean thisOne);
        void word(String key, Map<String, Object> word, Runnable stored);
        /** A device taken out has heard it. */
        default void told(String key) {}
        /** In a list, or known as removed. */
        boolean knows(String key);
        /** Someone at the door shows its rows. If they hold, the app stores the device and then runs `stored`. */
        void row(String key, List<Object> rows, Runnable stored);
    }

    /** At the door: listened to for `row` only. */
    private final class Stranger {
        final String key;
        final Lines.Way way;
        final Words words;
        Stranger(String key, byte[] root) {
            this.key = key;
            way = new Lines.Way(root, false);
            byte[] place = Roots.place(Strict.b64url(key, 32, 32));
            words = new Words(due, body -> { Map<String, Object> message = message(body); lines.send(place, way, topic -> message, 20_000, null); },
                (word, stored) -> { if ("row".equals(word.get("w"))) app.row(key, Strict.list(word.get("rows")), stored); });
        }
    }

    private final class Waking {
        final Lines.Way way;
        final byte[] place;
        final String doc = Words.doc();
        final Function<String, Map<String, Object>> body;
        final Consumer<String> answer;
        final Words words;
        int step;
        Waking(byte[] key, byte[] root, Function<String, Map<String, Object>> body, Consumer<String> answer) {
            way = new Lines.Way(root, false);
            place = Roots.place(key);
            this.body = body;
            this.answer = answer;
            words = new Words(due, got -> { Map<String, Object> message = message(got); lines.send(place, way, topic -> message, 20_000, null); },
                (word, stored) -> { stored.run(); if ("closed".equals(word.get("w"))) over("closed"); });
        }

        void send() {
            if (!wakings.contains(this)) return;
            Map<String, Object> envelope = message(new LinkedHashMap<>());
            lines.send(place, way, topic -> {
                Map<String, Object> message = new LinkedHashMap<>(envelope);
                message.putAll(Messages.cut(Messages.writeWord(Strict.map("w", "wake", "body", body.apply(topic))), doc).get(0));
                return message;
            }, 20_000, null);
            if (step < Words.AGAIN_MS.length) due.after(Words.AGAIN_MS[step++], this::send);
            else due.after(10_000, () -> over(null));
        }

        void over(String said) {
            if (!wakings.remove(this)) return;
            // Its `closed` may come again until our `got` reached it, but nobody here needs that: the way closes with the answer.
            lines.stand(inbox);
            answer.accept(said);
        }
    }

    private static final int STRANGERS = 8;
    private static final long STRANGER_MS = 2 * 60_000, SEEN_MS = 10 * 60_000;
    /** Messages remembered for one way; a door can be fed by anyone. */
    private static final int SEEN = 2_000;

    final Due due;
    final Lines lines;
    final App app;
    /** This device's own public key, and the number of this run. */
    final String key, run = Words.doc();
    private final Clock clock;
    private final byte[] place;
    private final UnaryOperator<byte[]> root;
    private final Lines.Way door;
    /** The numbers of this device's runs a moment ago: a relay may play their messages back, and they are nobody else's. */
    private final Set<String> before = new HashSet<>();
    private final Map<String, Pair> pairs = new LinkedHashMap<>();
    private final Map<String, Stranger> strangers = new LinkedHashMap<>();
    private final List<Waking> wakings = new ArrayList<>();
    private final Map<Lines.Way, Map<String, Long>> seen = new HashMap<>();
    private boolean looking, closed;
    private volatile boolean standing;

    private final Lines.Inbox inbox = new Lines.Inbox() {
        @Override public byte[] place() { return place; }
        @Override public Collection<Lines.Way> ways() {
            List<Lines.Way> ways = new ArrayList<>();
            for (Pair pair : pairs.values()) ways.add(pair.way);
            for (Stranger stranger : strangers.values()) ways.add(stranger.way);
            for (Waking waking : wakings) ways.add(waking.way);
            if (door != null) ways.add(door);
            return ways;
        }
        @Override public void heard(Lines.Way way, byte[] json) { Finder.this.heard(way, json); }
        @Override public void stands(boolean stands) {
            standing = stands;
            if (stands) for (Pair pair : new ArrayList<>(pairs.values())) pair.stands();
        }
        @Override public void renewed(long sure) { for (Pair pair : new ArrayList<>(pairs.values())) pair.renewed(sure); }
        @Override public void timed() { for (Pair pair : new ArrayList<>(pairs.values())) pair.timed(); }
    };

    /** `devicePub`: this device's Ed25519 key; `root`: the pair root with another's (DeviceKey.pairRoot), so the seed stays where it is. */
    public Finder(Due due, Clock clock, Lines lines, byte[] devicePub, UnaryOperator<byte[]> root, App app) { this(due, clock, lines, devicePub, root, app, true); }

    /** `open`: it listens at its own door too, where a device it does not know may show its rows. */
    public Finder(Due due, Clock clock, Lines lines, byte[] devicePub, UnaryOperator<byte[]> root, App app, boolean open) {
        this.due = due;
        this.clock = clock;
        this.lines = lines;
        this.app = app;
        this.root = root;
        key = Strict.b64url(devicePub);
        place = Roots.place(devicePub);
        door = open ? new Lines.Way(Roots.door(devicePub), true) : null;
        due.post(() -> { clock.check(); lines.stand(inbox); });
    }

    // ------------------------------------------------------------------ what the app says

    /** `memory` keeps this run's number and gives those of the last minutes. Before anything else is said here. */
    public void ran(Function<String, Collection<String>> memory) { due.post(() -> before.addAll(memory.apply(run))); }

    /** The whole list as it is now; who is new in it is knocked at. */
    public void others(Collection<Other> others) {
        due.post(() -> {
            if (closed) return;
            Map<String, Other> now = new LinkedHashMap<>();
            for (Other other : others) if (!other.key.equals(key)) now.put(other.key, other);
            for (Iterator<Pair> all = pairs.values().iterator(); all.hasNext(); ) {
                Pair pair = all.next();
                Other other = now.get(pair.other.key);
                if (other != null && other.removed == pair.other.removed && other.texts == pair.other.texts) { pair.other = other; continue; }
                pair.close();
                seen.remove(pair.way);
                all.remove();
            }
            for (Other other : now.values()) {
                if (pairs.containsKey(other.key)) continue;
                byte[] theirs = Strict.b64url(other.key, 32, 32), with = theirs == null ? null : rootWith(theirs);
                if (with == null) continue; // no key of a device: nobody can stand behind it
                Stranger stranger = strangers.remove(other.key);
                if (stranger != null) seen.remove(stranger.way);
                Pair pair = new Pair(this, other, with);
                pairs.put(other.key, pair);
                pair.knock();
            }
            lines.stand(inbox);
        });
    }

    private byte[] rootWith(byte[] theirs) {
        try { return root.apply(theirs); } catch (RuntimeException none) { return null; }
    }

    /** A link to this device stands, or the last one ended. */
    public void linked(String other, boolean stands) { with(other, pair -> pair.linked(stands)); }

    /** Someone opened something that needs this device. */
    public void need(String other) { with(other, pair -> { if (!pair.linked) pair.knock(); }); }

    /** The app is in front of a person, or no longer. */
    public void looking(boolean looks) {
        due.post(() -> {
            if (looking == looks) return;
            looking = looks;
            if (looks) lines.check();
            for (Pair pair : new ArrayList<>(pairs.values())) pair.looks(looks);
        });
    }

    /** The network changed. The lines themselves are told once, by who owns them. */
    public void moved() { due.post(() -> { for (Pair pair : new ArrayList<>(pairs.values())) pair.knock(); }); }

    /** Says a word to this device until it has it; nothing of it outlives the app. */
    public void say(String other, String doc, Map<String, Object> word, Runnable got) { with(other, pair -> pair.words.say(doc, word, got)); }

    /** It is not said any more. */
    public void drop(String other, String doc) { with(other, pair -> pair.words.drop(doc)); }

    /** Asks the small process of a PC that rests to start the app. `body` gets the topic to sign; `answer` hears "got", "closed" or null. */
    public void wake(byte[] wakeKey, Function<String, Map<String, Object>> body, Consumer<String> answer) {
        due.post(() -> {
            byte[] with = closed ? null : rootWith(wakeKey);
            if (with == null) { answer.accept(null); return; }
            Waking waking = new Waking(wakeKey, with, body, answer);
            wakings.add(waking);
            lines.stand(inbox);
            waking.send();
        });
    }

    public void close() {
        due.post(() -> {
            closed = true;
            for (Pair pair : pairs.values()) pair.close();
            pairs.clear();
            strangers.clear();
            wakings.clear();
            lines.leave(inbox);
        });
    }

    private void with(String other, Consumer<Pair> work) {
        due.post(() -> {
            Pair pair = pairs.get(other);
            if (pair != null) work.accept(pair);
        });
    }

    // ------------------------------------------------------------------ for the pairs

    /** It listens at a relay now; may be asked from any thread. */
    public boolean standing() { return standing; }

    boolean looking() { return looking; }
    boolean stands() { return lines.stands(inbox); }

    /** A body with its envelope; `ts` comes when it leaves. */
    Map<String, Object> message(Map<String, Object> body) {
        Map<String, Object> message = Strict.map("v", (long) Messages.VERSION, "m", Words.doc(), "f", run);
        message.putAll(body);
        return message;
    }

    // ------------------------------------------------------------------ what comes in

    private void heard(Lines.Way way, byte[] json) {
        if (closed) return;
        Messages.Read read = Messages.read(json, clock.seconds());
        Pair pair = null;
        for (Pair one : pairs.values()) if (one.way == way) { pair = one; break; }
        if (read.message == null) {
            if ("time".equals(read.refused) && !way.open) clock.check();
            if ("version".equals(read.refused) && pair != null) pair.other();
            return;
        }
        String f = (String) read.message.get("f");
        if (run.equals(f) || before.contains(f) || again(way, (String) read.message.get("m"))) return;
        String t = (String) read.message.get("t");
        if (pair != null) { pair.message(read.message); return; }
        if (way == door) {
            if (t.equals("meet")) meet((String) read.message.get("key"));
            return;
        }
        for (Stranger stranger : strangers.values()) if (stranger.way == way) {
            if (t.equals("say")) stranger.words.piece(read.message);
            return;
        }
        for (Waking waking : new ArrayList<>(wakings)) if (waking.way == way) {
            if (t.equals("say")) waking.words.piece(read.message);
            else if (t.equals("got") && waking.doc.equals(read.message.get("doc"))) waking.over("got");
            return;
        }
    }

    private boolean again(Lines.Way way, String m) {
        long now = due.time.elapsed();
        Map<String, Long> of = seen.computeIfAbsent(way, any -> new LinkedHashMap<>());
        for (Iterator<Long> all = of.values().iterator(); all.hasNext() && now - all.next() > SEEN_MS; ) all.remove();
        if (of.containsKey(m)) return true;
        if (of.size() >= SEEN) return way.open; // full within ten minutes: a door is closed for now, a pair goes on
        of.put(m, now);
        return false;
    }

    private void meet(String theirs) {
        if (theirs.equals(key) || pairs.containsKey(theirs) || strangers.containsKey(theirs) || strangers.size() >= STRANGERS || app.knows(theirs)) return;
        byte[] with = rootWith(Strict.b64url(theirs, 32, 32));
        if (with == null) return;
        Stranger stranger = new Stranger(theirs, with);
        strangers.put(theirs, stranger);
        due.after(STRANGER_MS, () -> { if (strangers.remove(theirs, stranger)) { stranger.words.close(); seen.remove(stranger.way); lines.stand(inbox); } });
        lines.stand(inbox);
    }
}
