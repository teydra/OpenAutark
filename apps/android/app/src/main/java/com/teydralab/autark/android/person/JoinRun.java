// This device joins a My ID (joining, 24.12.2026), as the desktop's join/run.ts: it asks who answers for a number typed or a code scanned
// (JoinLanes, both ways at once), and once one device proved that request it gives its word and takes the list.
// - A typed number needs the server: what the own network says waits until the server has answered too, and all of them are asked together.
//   A scanned code names its device, so there either way is enough.
// - From the moment its word went out the join may have happened on the other side. Then nothing ends it but the list, or that device
//   itself saying that it never came in: the connection may break and this app may end in between (`on`, `resume`).
// - Until the list was taken this device is in nothing, and it never says otherwise.
// - A PC the phone is linked to needs no digits (Linked): the word and the list go over that line (`known`), the rest is the same.
// Owns: the steps and what the page is told. Never: the digits' rules (JoinRequest), the record (Speaker), who speaks (Joining).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DigitProof;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.find.Rules;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

final class JoinRun {
    /** When it asks for the list once more after its word went out and none came. Then with the next start or network. */
    private static final long[] LATER = { 0, 5_000, 20_000, 60_000, 5 * 60_000 };

    interface Host {
        Notes.Card card();
        /** Who signs here. It throws, with `resumes` also when the key whose word went out cannot be opened right now. */
        Speaker speaker(boolean resumes);
        JoinFinds.Server line(Speaker speaker, String key);
        /** Devices of that number on the own network; null: there is no own network. */
        JoinFinds.Around near(JoinRequest.To to);
        /** The way without the server; null: there is none, and it asks the old way alone. */
        default JoinLanes.Door door(JoinRequest.To to) { return null; }
        /** This device is in another My ID: it leaves that one now, unless its key there is silent. `then` hears once: null, or what went wrong. */
        void leave(Consumer<RuntimeException> then);
        /** It is in, through `by`. `card` null: that one sent none. */
        void came(String root, String by, Notes.Card card);
        /** Nothing goes on here any more, and it is in nothing new. */
        void idle();
        void changed();
    }

    /** A PC the phone is linked to: hears the word {key, join, sig, card} and answers once, on My ID's thread. Null: nobody knows whether it arrived. */
    interface Knows { void ask(Map<String, Object> word, Consumer<Let> then); }

    static final class Let {
        final boolean no;
        final Object list;
        final Object card;
        Let(boolean no, Object list, Object card) { this.no = no; this.list = list; this.card = card; }
    }

    /** What the page is told. With the digits, so only for the window that shows them. */
    static final class State {
        final boolean scanned;
        final boolean proved;
        /** Null: there are none to show. */
        final String digits;
        /** When they end. */
        final long until;
        /** Beside four digits: a device of an older version holds the request too and takes the first two. */
        final boolean older;
        /** Null: it goes on. */
        final JoinStop stop;
        private State(boolean scanned, boolean proved, String digits, long until, boolean older, JoinStop stop) {
            this.scanned = scanned; this.proved = proved; this.digits = digits; this.until = until; this.older = older; this.stop = stop;
        }
    }

    private static final class Run {
        final JoinRequest.To to;
        boolean over;
        boolean bound;
        /** Null: it asks nobody, its word is out already. */
        JoinLanes lanes;
        /** Its word, once it went out the new way. */
        Word out;
        Consumer<Boolean> held;
        JoinFinds.Server line;
        JoinFinds.Around near;
        final ListAsk.Slot list = new ListAsk.Slot();
        /** After proof the request hands over this talk. Close it even if the app stops before the list comes. */
        Runnable close;
        JoinStop stop;
        /** Null: it rests nowhere. */
        Runnable wake;
        Run(JoinRequest.To to) { this.to = to; }
        /** Who may give the list. A code of the new kind names no number, but the My ID that proved it has one. */
        JoinRequest.To reach() { return out == null ? to : JoinRequest.To.number(PersonProof.numberOf(PersonProof.longOf(out.root))); }
    }

    /** The join whose word is out. */
    private static final class Word {
        final Speaker speaker;
        final String key;
        final String root;
        final String by;
        final List<Object> told;
        Word(Speaker speaker, String key, String root, String by, List<Object> told) { this.speaker = speaker; this.key = key; this.root = root; this.by = by; this.told = told; }
    }

    private final Host host;
    private final Tries tries;
    private final LongSupplier clock;
    private final Timers timers;
    /** Two digits for each request: drawn, except in the tests of the shared cases. */
    private final Supplier<String> digits;
    private Run run;

    JoinRun(Host host, Tries tries, LongSupplier clock, Timers timers) { this(host, tries, clock, timers, DigitProof::newDigits); }
    JoinRun(Host host, Tries tries, LongSupplier clock, Timers timers, Supplier<String> digits) {
        this.host = host;
        this.tries = tries;
        this.clock = clock;
        this.timers = timers;
        this.digits = digits;
    }

    /** Null: this device does not ask. */
    State state() {
        Run now = run;
        if (now == null) return null;
        boolean scanned = !now.to.typed();
        if (now.stop != null) return new State(scanned, false, null, 0, false, now.stop);
        if (now.bound || now.lanes != null && now.lanes.proved()) return new State(scanned, true, null, 0, false, null);
        String digits = now.lanes == null ? null : now.lanes.digits();
        return new State(scanned, false, digits, digits == null ? 0 : now.lanes.until(), digits != null && now.lanes.older(), null);
    }

    /** Its word is out, or a device proved the digits: nobody can say that it did not come in. */
    boolean bound() { return busy() && (run.bound || run.lanes != null && run.lanes.proved()); }
    boolean busy() { return run != null && !run.over; }

    /** Comes back at once; the rest shows in `state`. */
    void start(JoinRequest.To to) {
        if (bound()) return;
        drop(run);
        Run mine = run = new Run(to);
        long rest = to.typed() ? tries.rest(to.number) : 0;
        if (rest != 0) { stop(mine, JoinStop.until(JoinStop.Why.REST, rest)); return; }
        host.changed();
        Speaker speaker;
        String key;
        try {
            speaker = host.speaker(false);
            key = speaker.newKey();
        } catch (RuntimeException broken) {
            drop(mine);
            run = null;
            host.idle();
            host.changed();
            throw broken;
        }
        guard(mine, () -> ask(mine, speaker, key));
    }

    /** "New numbers": once more for what was asked last. */
    void again() { if (run != null && !bound()) start(run.to); }

    void cancel() {
        if (run == null || bound()) return;
        drop(run);
        run = null;
        host.idle();
        host.changed();
    }

    /** The app started, or the network came back: a word that went out and got no list goes on. Without a word that is out: nothing. */
    void resume(String key, String root, String by) {
        if (busy()) { wake(); return; }
        if (root == null || by == null) return;
        JoinRequest.To to = JoinRequest.To.number(PersonProof.numberOf(PersonProof.longOf(root)));
        Speaker speaker = host.speaker(true);
        Run mine = run = new Run(to);
        mine.bound = true;
        guard(mine, () -> on(mine, new Word(speaker, key, root, by, new ArrayList<>())));
    }

    /** Joins through a PC of this person that this phone is linked to. Nobody pressed anything, so what does not go ends without a word. */
    void known(String root, String by, Knows knows) {
        if (busy()) return;
        drop(run);
        Run mine = run = new Run(JoinRequest.To.number(PersonProof.numberOf(PersonProof.longOf(root))));
        mine.bound = true;
        Word out;
        Map<String, Object> word;
        try {
            Speaker speaker = host.speaker(false);
            String key = speaker.newKey(), join = Crypto.b64url(Crypto.random(16));
            Speaker.JoinWord given = speaker.mayJoin(root, by) == null ? speaker.joinBy(root, by, join) : null; // on the disk before it is sent
            if (given == null || given.why != null) { quiet(mine); return; }
            out = new Word(speaker, key, root, by, new ArrayList<>());
            word = Json.map("key", key, "join", join, "sig", given.sig, "card", host.card().map());
        } catch (RuntimeException broken) { quiet(mine); return; }
        host.changed();
        knows.ask(word, let -> guard(mine, () -> {
            if (mine.over) return;
            if (let == null) on(mine, out);
            else if (let.no) { out.speaker.newKey(); quiet(mine); }
            else took(mine, out, by, let.list, Notes.Card.of(let.card), () -> on(mine, out));
        }));
    }

    private void quiet(Run mine) {
        drop(mine);
        if (run == mine) run = null;
        host.idle();
        host.changed();
    }

    /** The phone woke or changed its network: a rest is over, and a line that is dead is noticed now. */
    void wake() {
        if (!busy()) return;
        if (run.line != null) run.line.wake();
        if (run.wake != null) run.wake.run();
    }

    void stop() { drop(run); run = null; }

    // ---------------------------------------------------------------- one run

    private void ask(Run mine, Speaker speaker, String key) {
        Rules.Self me = new Rules.Self() {
            @Override public String key() { return key; }
            @Override public String sign(String text) { return speaker.sign(text.getBytes(StandardCharsets.UTF_8), Speaker.As.NEXT); }
        };
        mine.lanes = new JoinLanes(mine.to, key, me, host.door(mine.to), tries, clock, timers, digits, new JoinLanes.Runner() {
            @Override public JoinFinds.Server line() {
                if (mine.line == null) mine.line = host.line(speaker, key);
                return mine.line;
            }
            @Override public JoinFinds.Around near(JoinRequest.To to) { return host.near(to); }
            @Override public Notes.Card card() { return host.card(); }
            @Override public void word(Rules.Met by, long at, JoinLanes.Word then) { JoinRun.this.word(mine, speaker, key, by, at, then); }
            @Override public void took(Rules.Met by, Object list, Notes.Card card, Consumer<Boolean> held) {
                if (mine.over || mine.out == null) { held.accept(false); return; }
                mine.held = held;
                guard(mine, () -> JoinRun.this.took(mine, mine.out, by.key, list, card, () -> held(mine, false)));
            }
            @Override public void right(JoinRequest.Right right) {
                if (mine.over || mine.stop != null) { right.talk.end(JoinWords.CANCELLED); return; }
                guard(mine, () -> join(mine, speaker, key, right));
            }
            @Override public void stopped(JoinStop why) {
                if (mine.over || mine.stop != null) return;
                long rest = mine.to.typed() && why.why == JoinStop.Why.NO_MATCH ? tries.rest(mine.to.number) : 0;
                stop(mine, rest == 0 ? why : JoinStop.until(JoinStop.Why.REST, rest));
            }
            @Override public void out(Rules.Met by, JoinStop.Why no) {
                if (mine.over || mine.stop != null) return;
                guard(mine, () -> { if (no != null) forget(mine, mine.out, no); else on(mine, mine.out); });
            }
            @Override public void changed() { host.changed(); }
        });
        mine.lanes.run();
    }

    /** The new way: its word goes with this device's proof, so all that has to come first happens here. */
    private void word(Run mine, Speaker speaker, String key, Rules.Met by, long at, JoinLanes.Word then) {
        if (mine.over || mine.stop != null) { then.of(null, null); return; }
        mine.bound = true;
        host.changed();
        BooleanSupplier late = () -> Math.abs(clock.getAsLong() - at) > JoinWords.JOIN_MS;
        giving(then, () -> {
            JoinStop.Why no = late.getAsBoolean() ? JoinStop.Why.LATE : whyOf(speaker.mayJoin(by.id, by.key));
            if (no != null) { then.of(null, no); return; }
            host.leave(wrong -> giving(then, () -> {
                if (wrong != null || mine.over || late.getAsBoolean()) { then.of(null, JoinStop.Why.LATE); return; }
                Speaker.JoinWord word = speaker.joinBy(by.id, by.key, by.join); // on the disk before it is sent
                if (word.why != null) { then.of(null, whyOf(word.why)); return; }
                mine.out = new Word(speaker, key, by.id, by.key, new ArrayList<>());
                then.of(word.sig, null);
            }));
        });
    }

    private static void giving(JoinLanes.Word then, Runnable work) {
        try { work.run(); } catch (RuntimeException broken) { then.of(null, JoinStop.Why.LATE); }
    }

    /** The new way's other side hears once whether its list was kept. */
    private static void held(Run mine, boolean yes) {
        Consumer<Boolean> held = mine.held;
        mine.held = null;
        if (held != null) held.accept(yes);
    }

    private void join(Run mine, Speaker speaker, String key, JoinRequest.Right right) {
        mine.bound = true;
        SealedTalk talk = right.talk;
        mine.close = () -> talk.end(JoinWords.CANCELLED);
        Runnable work = () -> {
            host.changed();
            JoinStop.Why no = late(right) ? JoinStop.Why.LATE : whyOf(speaker.mayJoin(right.root, right.by));
            if (no != null) { refuse(mine, talk, no); return; }
            host.leave(wrong -> ending(mine, talk, () -> {
                if (wrong != null) throw wrong;
                if (mine.over) { talk.end(JoinWords.CANCELLED); return; }
                if (late(right)) { refuse(mine, talk, JoinStop.Why.LATE); return; }
                Speaker.JoinWord word = speaker.joinBy(right.root, right.by, right.proven.join); // on the disk before it is sent
                if (word.why != null) { refuse(mine, talk, whyOf(word.why)); return; }
                say(mine, talk, word.sig, new Word(speaker, key, right.root, right.by, right.told));
            }));
        };
        ending(mine, talk, work);
    }

    /** The other one waits this long for the word. After sleep it is over there, and the My ID this device is in must not go for nothing. */
    private boolean late(JoinRequest.Right right) { return right.talk.over() || Math.abs(clock.getAsLong() - right.at) > JoinWords.JOIN_MS; }

    /** Whatever goes wrong: the other one waits for a word, and on the own network nothing else ends that. */
    private void ending(Run mine, SealedTalk talk, Runnable work) {
        guard(mine, () -> {
            try { work.run(); } catch (RuntimeException broken) { talk.end(JoinWords.CANCELLED); throw broken; }
        });
    }

    private void refuse(Run mine, SealedTalk talk, JoinStop.Why why) { talk.end(JoinWords.CANCELLED); stop(mine, JoinStop.of(why)); }

    private static JoinStop.Why whyOf(Taking.NoJoin no) {
        return no == null ? null : no == Taking.NoJoin.REMOVED ? JoinStop.Why.REMOVED : JoinStop.Why.FINISHED;
    }

    /** Gives its word and waits for the list. */
    private void say(Run mine, SealedTalk talk, String sig, Word out) {
        boolean[] done = new boolean[1];
        Object[] timer = new Object[1];
        Consumer<Map<String, Object>> heard = list -> {
            if (done[0]) return;
            done[0] = true;
            mine.close = null;
            if (timer[0] != null) timers.clear(timer[0]);
            talk.end(list == null ? JoinWords.TIMEOUT : JoinWords.DONE);
            guard(mine, () -> {
                if (mine.over) return;
                if (list == null) on(mine, out);
                else took(mine, out, out.by, list.get("list"), Notes.Card.of(list.get("card")), () -> on(mine, out));
            });
        };
        timer[0] = timers.set(() -> heard.accept(null), JoinWords.JOIN_MS);
        mine.close = () -> heard.accept(null);
        talk.expect(JoinWords.LIST);
        talk.hear(new SealedTalk.Ear() {
            @Override public void word(Map<String, Object> word) { heard.accept("list".equals(word.get("t")) ? word : null); }
            @Override public void end(String code) { heard.accept(null); }
        });
        talk.say(Json.map("t", "join", "sig", sig, "card", host.card().map()));
    }

    /** Its word is out and there is no list yet: every device that answers may give it. */
    private void on(Run mine, Word out) {
        host.changed();
        if (mine.over) return;
        if (mine.line == null) mine.line = host.line(out.speaker, out.key);
        later(mine, out, 0);
    }

    private void later(Run mine, Word out, int round) {
        if (round == LATER.length) { stop(mine, JoinStop.of(JoinStop.Why.NOBODY)); return; } // the record keeps it: the next start or network asks again
        rest(mine, LATER[round], () -> everybody(mine, all -> {
            List<Object[]> asks = new ArrayList<>();
            for (JoinFinds.Met met : all) {
                if (!met.found.root.equals(out.root)) continue;
                // The one that let it in comes first: it alone can say that it never did.
                for (boolean first : new boolean[] { true, false })
                    for (Found.Device device : met.found.devices) if (device.pub.equals(out.by) == first) asks.add(new Object[] { met, device.pub });
            }
            next(mine, out, asks, 0, () -> later(mine, out, round + 1));
        }));
    }

    private void next(Run mine, Word out, List<Object[]> asks, int at, Runnable none) {
        if (at == asks.size()) { none.run(); return; }
        String pub = (String) asks.get(at)[1];
        Runnable other = () -> next(mine, out, asks, at + 1, none);
        ListAsk.Me me = new ListAsk.Me(out.key, data -> out.speaker.sign(data, Speaker.As.NEXT), null);
        ListAsk.ask((JoinFinds.Met) asks.get(at)[0], pub, me, timers, mine.list, answer -> guard(mine, () -> {
            if (mine.over) return;
            if (answer.is == ListAsk.Is.LIST) took(mine, out, pub, answer.given, answer.card, other);
            else if (answer.is == ListAsk.Is.NOTICE) forget(mine, out, JoinStop.Why.REMOVED);
            else if (answer.is == ListAsk.Is.UNKNOWN && pub.equals(out.by)) forget(mine, out, JoinStop.Why.LATE);
            else other.run();
        }));
    }

    /** Whoever answers for the number now, by both ways. */
    private void everybody(Run mine, Consumer<List<JoinFinds.Met>> then) {
        if (mine.near != null) mine.near.stop();
        JoinRequest.To reach = mine.reach();
        mine.near = host.near(reach);
        JoinFinds.everybody(mine.near, mine.line, reach.number, () -> mine.over, all -> guard(mine, () -> { if (!mine.over) then.accept(all); }));
    }

    /** `refused`: this was no list it can stand in. */
    private void took(Run mine, Word out, String by, Object list, Notes.Card card, Runnable refused) {
        Runnable take = () -> {
            Speaker.Joined is = out.speaker.joined(list, out.told);
            if (is == Speaker.Joined.REFUSED) { refused.run(); return; }
            if (is != Speaker.Joined.IN) { held(mine, true); stop(mine, JoinStop.of(is == Speaker.Joined.REMOVED ? JoinStop.Why.REMOVED : JoinStop.Why.FINISHED)); return; }
            held(mine, true); // it stands on the disk
            if (mine.to.number != null) tries.joined(mine.to.number);
            drop(mine);
            if (run == mine) run = null;
            host.came(out.root, by, card);
        };
        if (!out.speaker.leavesFor(list, out.told)) { take.run(); return; }
        host.leave(wrong -> guard(mine, () -> { // only now: without this list it stays where it is
            if (wrong != null) throw wrong;
            if (!mine.over) take.run();
        }));
    }

    /** It never came in, or is out again: the key that gave its word is worth nothing now. */
    private void forget(Run mine, Word out, JoinStop.Why why) {
        out.speaker.newKey();
        stop(mine, JoinStop.of(why));
    }

    private void rest(Run mine, long ms, Runnable then) {
        Object[] timer = new Object[1];
        Runnable go = () -> {
            timers.clear(timer[0]);
            mine.wake = null;
            if (!mine.over) guard(mine, then);
        };
        mine.wake = go;
        timer[0] = timers.set(go, ms);
    }

    /** What goes wrong in here ends this run, and the page can offer to try again. */
    private void guard(Run mine, Runnable work) {
        try { work.run(); } catch (RuntimeException broken) { if (!mine.over && mine.stop == null) stop(mine, JoinStop.of(JoinStop.Why.LATE)); }
    }

    /** It stands still and says why; the page offers what helps. */
    private void stop(Run mine, JoinStop why) {
        if (mine.over || mine.stop != null) return;
        drop(mine);
        if (run != mine) return;
        mine.stop = why;
        host.idle();
        host.changed();
    }

    private static void drop(Run mine) {
        if (mine == null || mine.over) return;
        mine.over = true;
        if (mine.lanes != null) mine.lanes.stop();
        held(mine, false);
        if (mine.close != null) mine.close.run();
        mine.list.stop();
        if (mine.near != null) mine.near.stop();
        if (mine.line != null) mine.line.stop();
        if (mine.wake != null) mine.wake.run();
    }
}
