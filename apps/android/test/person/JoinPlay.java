// A case of person-join-v1.json played as the new device: this phone's JoinRun with everything below it, and the older devices spoken
// for by the case, as person-join-new.ts does it on the PC. What was drawn is not compared: a phone draws its own.
// Owns: the play of one case, how a step of it is spelled. Never: a case; a rule of joining.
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
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Consumer;

final class JoinPlay {
    private final Map<String, Object> file;
    private final Map<String, Object> one;
    private final long begin;
    /** Every answer comes as an event of its own; else within the question. A phone sees both. */
    private final boolean later;
    /** The case searches at the server itself and says who is there; else it says who was found. */
    private final boolean searches;
    private final Time time;
    /** By how much the clock of the device is off. Its timers do not care. */
    private long off;
    private final JoinSteps did;

    private final Phone.TestDisk disk = new Phone.TestDisk();
    private final Phone.TestSeal seal = new Phone.TestSeal();
    /** What the phone draws for its keys, in order. */
    private final Deque<byte[]> keys = new ArrayDeque<>();
    private Speaker speaker;
    private JoinRun run;

    /** What the older devices hold by now. */
    private final List<Object> list = new ArrayList<>();
    private final Map<String, Old> olds = new HashMap<>();
    /** The one asked last. */
    private Old last;
    private final Map<String, Runnable> stands = new HashMap<>();
    /** The value in the code it scanned. */
    private byte[] value;

    private Object server = "answers";
    private Consumer<Object> answered;
    private boolean searched;
    private JoinFinds.Each found;
    private Runnable all;
    /** Whom the server has named so far: it names them again in every later search. */
    private final List<Who> named = new ArrayList<>();
    private final List<Who> there = new ArrayList<>();

    private JoinPlay(Map<String, Object> file, Map<String, Object> one, boolean searches, boolean later) {
        this.file = file;
        this.one = one;
        this.begin = number(file, "begin");
        this.time = new Time(begin);
        this.searches = searches;
        this.later = later;
        this.did = new JoinSteps(() -> time.at - begin);
        for (Object entry : (List<?>) one.get("inside")) list.add(entry(entry));
        if (one.get("keys") != null) for (Object name : (List<?>) one.get("keys")) keys.add(People.seed((String) name));
    }

    /** Plays the case, and again with answers that come later. */
    static void run(Map<String, Object> file, Map<String, Object> one, boolean searches) {
        known(one, "name", "guards", "side", "inside", "digits", "keys", "draws", "steps");
        for (boolean later : new boolean[] { false, true }) {
            JoinPlay play = new JoinPlay(file, one, searches, later);
            play.opens();
            for (Map<String, Object> step : rows(one, "steps")) play.step(step);
            play.compare(later ? "with answers that come later" : "with answers that come at once");
            play.run.stop();
            play.time.settle();
            People.equal(0, play.time.waiting(), "nothing waits when it is over");
        }
    }

    /** A device that is in already asks another one for the list. */
    static void asks(Map<String, Object> file, Map<String, Object> one) {
        known(one, "name", "guards", "side", "inside", "me", "draws", "steps");
        JoinPlay play = new JoinPlay(file, one, false, false);
        for (Map<String, Object> step : rows(one, "steps")) {
            known(step, "at", "out", "asks", "from", "says", "text", "c");
            play.time.until(play.begin + number(step, "at"));
            if (step.get("asks") != null) play.asks(text(step, "asks")); else play.says(play.olds.get(text(step, "from")), step);
            play.time.settle();
        }
        play.compare("a device that is in");
        play.time.until(play.time.at + Phone.DAY);
        People.equal(0, play.time.waiting(), "nothing waits when it is over");
    }

    private void asks(String name) {
        Phone me = device(text(one, "me"), list);
        ListAsk.Me with = new ListAsk.Me(pub(text(one, "me")), data -> me.speaker.sign(data, Speaker.As.NOW), me.speaker.way());
        gives((is, by, way) -> ListAsk.ask(new JoinFinds.Met(is, way), pub(name), with, time,
                answer -> did.tells("is", answer.is.name().toLowerCase(Locale.ROOT))), JoinRequest.By.NEAR, Collections.singletonList(new Who(name, "R", null, false)));
    }

    private void compare(String how) {
        JoinSteps wanted = new JoinSteps(() -> 0);
        for (Map<String, Object> step : rows(one, "steps")) wanted.wants(step, "in".equals(one.get("side")));
        did.same(wanted, how);
    }

    // ------------------------------------------------------------------ this phone

    private void opens() {
        Chance chance = length -> length == 32 && !keys.isEmpty() ? keys.remove() : Crypto.random(length);
        speaker = new PersonStore(disk, seal, this::clock, chance).speak(false).speaker;
        run = new JoinRun(new Host(), new Tries(disk, this::clock), this::clock, time, () -> text(one, "digits"));
    }

    private long clock() { return time.at + off; }

    private void answers(Runnable work) { if (later) time.post(work); else work.run(); }

    private final class Host implements JoinRun.Host {
        @Override public Notes.Card card() { return new Notes.Card("New phone", "phone"); }
        @Override public Speaker speaker(boolean resumes) { return speaker; }
        @Override public JoinFinds.Server line(Speaker who, String key) { return new Server(); }
        @Override public JoinFinds.Around near(JoinRequest.To to) { return JoinPlay.this::near; }
        @Override public void leave(Consumer<RuntimeException> then) { did.tells("leaves", true); answers(() -> then.accept(null)); }
        @Override public void came(String root, String by, Notes.Card card) {
            Map<String, Object> in = Json.map("root", JoinSteps.name(root), "by", JoinSteps.name(by));
            if (card != null) in.put("card", card.map());
            did.tells("in", in);
        }
        @Override public void idle() {}
        @Override public void changed() {}
    }

    private Map<String, Object> screen() {
        JoinRun.State state = run.state();
        if (state == null) return null;
        Map<String, Object> shows = Json.map();
        if (state.scanned) shows.put("scanned", true);
        if (state.proved) shows.put("proved", true);
        if (state.digits != null) { shows.put("digits", state.digits); shows.put("until", state.until - begin); }
        if (state.stop != null) {
            shows.put("stop", state.stop.why.word);
            if (state.stop.soon) shows.put("soon", true);
            if (state.stop.again != 0) shows.put("again", state.stop.again - begin);
        }
        return shows;
    }

    // ------------------------------------------------------------------ whom it finds

    /** A device as the case names it. */
    private static final class Who {
        final String name;
        final String root;
        final Map<String, Object> refuses;
        final boolean stays;
        Who(String name, String root, Map<String, Object> refuses, boolean stays) {
            this.name = name;
            this.root = root;
            this.refuses = refuses;
            this.stays = stays;
        }
    }

    private final class Server implements JoinFinds.Server {
        @Override public void ready(long ms, Consumer<Boolean> then) { answers(() -> then.accept(!"offline".equals(server))); }
        @Override public void find(String number, JoinFinds.Answer then) {
            boolean forList = run.bound(); // it is in and wants the list: the own network says whom it asks for that
            boolean first = !searched;
            searched = true;
            if (searches && !forList) did.tells("searches", true);
            Consumer<Object> says = now -> {
                if (now instanceof Map) then.no(text(cast(now), "code"), Json.num(cast(now), "wait", 0));
                else if ("offline".equals(now)) then.no(null, 0);
                else {
                    List<Who> whom = forList || !searches && first ? Collections.emptyList() : searches ? there : named;
                    if (whom.isEmpty()) then.nobody(); else gives(then, JoinRequest.By.SERVER, whom);
                }
            };
            if ("waits".equals(server)) answered = says; else answers(() -> says.accept(server));
        }
        @Override public void wake() {}
        @Override public void stop() {}
    }

    private void near(JoinFinds.Each each, Runnable done) {
        if (run.bound()) {
            for (Who who : there) gives(each, JoinRequest.By.NEAR, Collections.singletonList(who));
            done.run();
        } else if (found != null || searches) answers(done); // a later search: the case says itself whom the own network brings
        else { found = each; all = done; }
    }

    /** One answer for those of them that are in one My ID with the first. */
    private void gives(JoinFinds.Each each, JoinRequest.By by, List<Who> whom) {
        String root = whom.get(0).root;
        List<Who> same = new ArrayList<>();
        List<Object> entries = new ArrayList<>();
        for (Who who : whom) if (who.root.equals(root)) { same.add(who); entries.add(entryOf(who)); }
        String digits = PersonProof.numberOf(PersonProof.longOf(pub(root)));
        Found is = Found.in(Json.map("root", pub(root), "entries", entries), digits, Signatures::fits);
        if (is == null || is.devices.size() != same.size()) throw new AssertionError("a device of this case does not hold");
        each.found(is, by, (fp, first, then) -> {
            for (Who who : same) if (Whom.fingerprintOf(pub(who.name)).equals(fp)) { asked(who, first, then); return; }
            throw new AssertionError("it asks somebody who was not found");
        });
    }

    /** How the server names it: with the box key it signed, and the steps from the root to it. */
    private Map<String, Object> entryOf(Who who) {
        List<Object> way = new ArrayList<>();
        if (!"R".equals(who.root) || "A".equals(who.name)) way.add(People.open(who.root, who.name));
        else way.addAll(People.said("R:A A+" + who.name));
        String box = text(box(who.name), "pub");
        return Json.map("pub", pub(who.name), "box", box, "boxSig", People.sign(who.name, "wf-relay-v1|box|" + box),
                "links", device(who.name, way).speaker.proof().map().get("links"));
    }

    private Map<String, Object> box(String name) { return cast(cast(file.get("boxes")).get(name)); }

    // ------------------------------------------------------------------ the older devices

    /** One of them in one exchange. */
    private final class Old implements JoinTalk.Wire {
        final String name;
        final JoinTalk talk = new JoinTalk(this);
        JoinSeal.Cipher cipher;
        String key;
        DigitProof.Heard heard;
        boolean answered;
        DigitProof.Proven proven;
        Map<String, Object> join;

        Old(String name) { this.name = name; }

        /** What the new device says, opened. */
        Map<String, Object> opens(String c) {
            Map<String, Object> word = SealedTalk.open(cipher, c);
            if (word == null) throw new AssertionError(name + " cannot open what it hears");
            return word;
        }

        @Override public void say(String c) {
            Map<String, Object> word = opens(c);
            did.says(name, JoinSteps.line(word, one.get("draws") != null));
            Object t = word.get("t");
            if ("end".equals(t) && answered) {
                try { proven = heard.finish(cast(word.get("end"))); }
                catch (DigitProof.NoMatch wrong) { throw new AssertionError("the proof of the new device is wrong"); }
                cipher = JoinSeal.proven(proven);
            }
            if ("join".equals(t)) join = word;
        }

        @Override public void end(String code) { did.says(name, Json.map("ends", code)); }
    }

    private void asked(Who who, JoinRequest.First first, JoinRequest.Reply then) {
        Old old = new Old(who.name);
        Map<String, Object> pair = box(who.name);
        old.cipher = JoinSeal.answer(new byte[][] { JoinSteps.bytes(text(pair, "seed")), Crypto.fromB64url(text(pair, "pub")) }, first.e);
        Map<String, Object> word = old.opens(first.c);
        Map<String, Object> line = JoinSteps.line(word, one.get("draws") != null);
        if (one.get("draws") != null) line.put("e", true);
        if (first.scanned) line.put("scanned", true);
        did.says(who.name, line);
        old.key = text(cast(word.get(word.get("ask") != null ? "ask" : "again")), "key");
        if (word.get("ask") != null) {
            old.heard = DigitProof.hear(cast(word.get("ask")), pub(who.root), pub(who.name), value);
        }
        if (who.refuses != null) {
            answers(() -> then.no(text(who.refuses, "code"), Json.num(who.refuses, "wait", 0)));
            return;
        }
        olds.put(who.name, old);
        last = old;
        if (who.stays) stands.put(who.name, () -> then.talk(old.talk)); else answers(() -> then.talk(old.talk));
    }

    /** The key this device joins with, as the older ones know it. */
    private String newKey() { return last == null ? pub("K") : last.key; }

    /** The device `name` itself, with what the older ones hold. */
    private Phone device(String name, List<Object> holds) {
        Phone phone = new Phone();
        phone.clock = clock();
        PersonLineTest.holds(phone, People.seed(name), People.checked(holds), begin);
        phone.speak();
        return phone;
    }

    private void lets(String name) {
        Old old = olds.get(name);
        for (Object is : list) if ("add".equals(cast(is).get("t")) && old.proven.peer.equals(cast(is).get("key"))) return;
        Speaker.LetIn in = device(name, list).speaker.letIn(old.proven.peer, old.proven.join, text(old.join, "sig"));
        if (in.entry == null) throw new AssertionError(name + " did not let it in: " + in.why);
        list.add(in.entry.map());
    }

    /** What `name` tells a device with the new key. */
    private Map<String, Object> given(String name, Map<String, Object> word) {
        Taking.Given given = device(name, list).speaker.give(newKey());
        if (given.notice != null) word.put("notice", Phone.notice(given.notice)); else word.put("list", Phone.values(given.list));
        return word;
    }

    private Map<String, Object> wordOf(Old old, Map<String, Object> step) {
        if (step.get("whole") != null) return cast(step.get("whole"));
        if ("in".equals(one.get("side"))) return Json.object(text(step, "text"));
        String says = text(step, "says");
        Map<String, Object> word = Json.map("t", says);
        switch (says) {
            case "here": case "declined": case "unknown": return word;
            case "answer":
                try { word.put("answer", old.heard.answer(text(step, "digits"))); }
                catch (DigitProof.NoMatch closed) { throw new AssertionError(old.name + " cannot answer twice"); }
                old.answered = true;
                return word;
            case "gone": word.put("list", entries(step.get("list"))); return word;
            case "notice": return given(old.name, word);
            case "list":
                if (step.get("list") != null) word.put("list", entries(step.get("list")));
                else {
                    if (old.join != null && old.proven != null) lets(old.name);
                    given(old.name, word);
                }
                word.put("card", new Notes.Card("Laptop " + old.name, "pc").map());
                return word;
            default: throw new AssertionError("a word nobody says here: " + says);
        }
    }

    private Object entry(Object id) { return rows(file, "entries").get(((Double) id).intValue()).get("entry"); }

    private List<Object> entries(Object ids) {
        List<Object> entries = new ArrayList<>();
        for (Object id : (List<?>) ids) entries.add(entry(id));
        return entries;
    }

    // ------------------------------------------------------------------ what a case can let happen

    private void step(Map<String, Object> step) {
        known(step, "at", "start", "out", "finds", "all", "from", "says", "digits", "text", "c", "root", "list", "there", "lets", "ends",
                "removes", "by", "later", "stands", "server", "whole", "refuses", "near", "broken", "cancel", "again", "restart", "resume", "clock");
        long end = begin + number(step, "at");
        while (time.step(end)) did.shows(screen());
        time.until(end);
        happens(step);
        time.settle();
        did.shows(screen());
    }

    private void happens(Map<String, Object> step) {
        if (step.get("start") != null) starts(cast(step.get("start")), step.get("server"));
        else if (step.get("finds") != null) {
            boolean near = Boolean.TRUE.equals(step.get("near"));
            Who who = who(text(step, "finds"), step);
            if (!near) named.add(who);
            gives(found, near ? JoinRequest.By.NEAR : JoinRequest.By.SERVER, Collections.singletonList(who));
        } else if (step.get("from") != null) says(olds.get(text(step, "from")), step);
        else if (step.get("there") != null) {
            there.clear();
            for (Object name : (List<?>) step.get("there")) there.add(who((String) name, step));
        } else if (step.get("server") != null) {
            server = step.get("server");
            if (answered != null) answered.accept(server);
        } else if (step.get("removes") != null) {
            list.add(People.remove("R", text(step, "by"), Collections.singletonList(text(step, "removes")), Collections.emptyList()));
        } else if (step.get("resume") != null) {
            Map<String, Object> of = cast(step.get("resume"));
            run.resume(pub(text(of, "key")), pub(text(of, "root")), pub(text(of, "by")));
        } else if (step.get("lets") != null) lets(text(step, "lets"));
        else if (step.get("stands") != null) stands.get(text(step, "stands")).run();
        else if (step.get("clock") != null) off += number(step, "clock");
        else if (step.get("all") != null) all.run();
        else if (step.get("cancel") != null) run.cancel();
        else if (step.get("again") != null) { anew(); run.again(); }
        else if (step.get("restart") != null) {
            // An abrupt app exit loses its carriers. No last word can go out over them during shutdown.
            for (Old old : olds.values()) old.talk.ended(JoinWords.UNAVAILABLE);
            run.stop();
            speaker.release();
            time.settle();
            opens();
        }
        else if (step.size() > (step.containsKey("out") ? 2 : 1)) throw new AssertionError("a step nobody plays here: " + step.keySet());
    }

    private static Who who(String name, Map<String, Object> step) {
        Map<String, Object> refuses = step.get("refuses") == null ? null : cast(step.get("refuses"));
        return new Who(name, step.get("root") == null ? "R" : text(step, "root"), refuses, Boolean.TRUE.equals(step.get("later")));
    }

    private void starts(Map<String, Object> to, Object reply) {
        known(to, "number", "scan");
        server = reply == null ? "answers" : reply;
        anew();
        ScanCode code = to.get("scan") == null ? null : ScanCode.read(text(to, "scan"));
        value = code == null ? null : code.value();
        run.start(code == null ? JoinRequest.To.number(text(to, "number")) : JoinRequest.To.code(code));
    }

    /** A new run finds everybody anew. */
    private void anew() {
        searched = false;
        found = null;
        all = null;
        answered = null;
        named.clear();
    }

    private void says(Old old, Map<String, Object> step) {
        if (step.containsKey("ends")) { old.talk.ended(text(step, "ends")); return; }
        String c = SealedTalk.sealed(old.cipher, wordOf(old, step));
        if (step.get("broken") != null) {
            byte[] other = Crypto.fromB64url(c);
            other[0] ^= 1;
            c = Crypto.b64url(other);
        }
        old.talk.came(c);
    }
}
