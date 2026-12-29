// Owns: the side that wants in (29.12.2026), step by step as the PC's shared/link/typed/asker.ts: it shows four digits, has scanned a
// QR code or holds a join code. One Asker is one request, and all of it runs on Due's thread.
// Anybody may answer a request, since a number is quickly tried out. So up to eight answers are looked at side by side, and an answer
// that is not from the one sought ends only itself. The first right proof wins; three wrong ones end the request. What a device says
// before its proof was right (also `no`) is believed for its own answer only.
// Nothing about this device leaves before that proof, and nothing is kept before checkDone.
// Never: bytes (ProofV2), sockets, screens, what is stored (App.keep).
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.person.Entry;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.ProofV2;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Consumer;

public final class Asker {
    /** What becomes of a request. Called on Due's thread: whatever takes longer goes to a thread of its own, answers come from any. */
    public interface App {
        /** Whether a list held here says this device is out. */
        default boolean removed(String id, String key) { return false; }
        /** A right proof came: from now on only this one counts. */
        default void found(Rules.Met taker) {}
        /** Another wrong proof; so many are left. */
        default void wrong(int left) {}
        /** Signs the joining of a device, after whatever has to come first, such as leaving another My ID or a record on the disk. `sig` hears
            it once, from any thread; until then nothing of this device leaves. Null or a throw ends the request as broken. */
        default void join(Rules.Met taker, Rules.Self me, Consumer<String> sig) { sig.accept(me.sign(Entry.joinText(taker.id, taker.key, me.key(), taker.join))); }
        /** Stores what `done` brought, after every check, then says so. */
        void keep(Map<String, Object> done, Rules.Met taker, Kept kept);
        /** Null: paired. Else silent (nobody with a right proof within the time), late (a right one, but no `done`), wrong, declined,
            busy, ended, broken (its `done` did not hold or could not be kept) or stopped. */
        void end(String why);
    }

    public interface Kept {
        /** `back`: the word a friend's note goes back with, or null. */
        void yes(Map<String, Object> back);
        void no();
    }

    private static final class One {
        final ProofV2.Talk talk;
        final String ak;
        byte[] scalar, y;
        Rules.Line line;
        /** `who` has not come yet. */
        boolean open = true;
        boolean over;
        Due.Timer waits;
        One(ProofV2.Talk talk, String ak) { this.talk = talk; this.ak = ak; }
    }

    private final Due due;
    private final Rules.Carrier carrier;
    private final String want, place;
    private final Roots.Meeting began;
    private final byte[] secret;
    private final ProofV2.Sought sought;
    private final Rules.Self me;
    private final Map<String, Object> about;
    private final App app;
    private final Runnable ended;
    private final Timers timers;
    private final byte[][] reply = Crypto.x25519Pair();
    private final byte[] number = Crypto.random(16);
    final String q = Strict.hex(number), rk = Strict.b64url(reply[1]);
    /** Every answer by its key, also those that are over: the same key again is the same answer. */
    private final Map<String, One> takes = new HashMap<>();
    private One won;
    private Rules.Met taker;
    private ProofV2.Session session;
    private int wrongs;
    private boolean keeping, over;

    /** `place`: the nine digits, `qr` or `code`, and `began` the root that belongs to it. `about`: what `mine` says beside its proof
        (name, dev, id, chain). `ended` runs after App.end: nothing new is said from here on. */
    Asker(Due due, Rules.Carrier carrier, String want, String place, Roots.Meeting began, byte[] secret, ProofV2.Sought sought, Rules.Self me, Map<String, Object> about, App app, Runnable ended) {
        this.due = due; this.carrier = carrier; this.want = want; this.place = place; this.began = began; this.secret = secret;
        this.sought = sought; this.me = me; this.about = about; this.app = app; this.ended = ended;
        timers = new Timers(due);
    }

    void start() {
        timers.after(Rules.REQUEST_FOR, () -> finish(won != null ? "late" : "silent"));
        ask();
        // Not once an answer is there: an `ask` goes out before the words of a talk and would hold them up.
        for (long ms : Rules.ASK_SOON) timers.after(ms, () -> { if (won == null && takes.isEmpty()) sendAsk(); });
    }

    private void ask() {
        if (won != null) return;
        sendAsk();
        timers.after(Rules.ASK_EVERY, this::ask);
    }

    private void sendAsk() { carrier.send(Strict.map("t", "ask", "q", q, "rk", rk, "kind", "phone", "want", want)); }

    /** The person gave up. */
    void stop() {
        if (won != null && !over) won.line.say(Strict.map("w", "no", "why", "ended"), null);
        finish("stopped");
    }

    /** A `take` under the root this began on, from whomever. */
    void heard(Map<String, Object> take) {
        if (over || won != null || !q.equals(take.get("q"))) return;
        String ak = (String) take.get("ak");
        int looking = 0;
        for (One one : takes.values()) if (!one.over) looking++;
        if (takes.containsKey(ak) || looking >= Rules.MOST_TAKES) return;
        byte[] theirs = Strict.b64url(ak, 32, 32);
        One one = new One(new ProofV2.Talk(number, reply[1], theirs, "phone", want, place), ak);
        takes.put(ak, one);
        waitFor(one);
        try {
            one.scalar = Crypto.random(32);
            one.y = ProofV2.point(secret, one.talk, one.scalar);
            one.line = carrier.talk(Roots.talk(reply[0], theirs, number, began), new Rules.Ear() {
                @Override public void word(Map<String, Object> word, Runnable stored) { Asker.this.word(one, word, stored); }
                @Override public void sign() { waitFor(one); }
            });
            one.line.say(Strict.map("w", "point", "y", Strict.b64url(one.y)), null);
        } catch (RuntimeException bad) { drop(one); } // a key that gives nothing secret
    }

    private void word(One one, Map<String, Object> word, Runnable stored) {
        Object w = word.get("w");
        if (!over && !one.over) {
            if (w.equals("done") && won == one) {
                if (!keeping) done(word, stored); // its `got` waits until it is kept
                return;
            }
            if (w.equals("who") && one.open) {
                one.open = false;
                timers.off(one.waits);
                try { who(one, word); } catch (RuntimeException bad) { drop(one); }
            } else if (w.equals("no")) {
                if (won == one) finish(word.get("why").equals("wrong") ? "broken" : (String) word.get("why"));
                else if (one.open) drop(one);
            }
        }
        stored.run();
    }

    private void who(One one, Map<String, Object> who) {
        String id = (String) who.get("id"), key = (String) who.get("key");
        if (ProofV2.checkWho(who, q, rk, one.ak, want, sought) != null || app.removed(id, key)) { drop(one); return; }
        ProofV2.Session made = null;
        try { made = ProofV2.conclude(one.talk, one.scalar, one.y, Strict.b64url(who.get("y"), 32, 32), true, id, key); }
        catch (RuntimeException bad) { /* a point that gives nothing secret is a wrong proof */ }
        if (made == null || !ProofV2.proofHolds(made.takerProof, who.get("proof"))) { miss(one); return; }
        won = one;
        session = made;
        taker = new Rules.Met(id, key, made.session, made.join, number);
        for (One other : takes.values()) drop(other);
        app.found(taker);
        if (!over) mine();
    }

    private void miss(One one) {
        wrongs++;
        one.over = true;
        one.line.say(Strict.map("w", "no", "why", "wrong"), said -> one.line.close());
        if (wrongs >= Rules.TRIES) finish("wrong");
        else app.wrong(Rules.TRIES - wrongs);
    }

    private void mine() {
        if (!want.equals(ProofV2.DEVICE)) { mine(null); return; }
        boolean[] told = new boolean[1];
        try {
            app.join(taker, me, joinSig -> due.post(() -> {
                if (told[0] || over) return;
                told[0] = true;
                if (joinSig == null) finish("broken"); else mine(joinSig);
            }));
        } catch (RuntimeException bad) { finish("broken"); }
    }

    private void mine(String joinSig) {
        Map<String, Object> mine;
        try {
            String sig = me.sign(ProofV2.signedText("mine", q, rk, won.ak, Strict.b64url(won.y)));
            mine = Strict.map("w", "mine", "proof", Strict.b64url(session.askerProof), "key", me.key(), "sig", sig, "joinSig", joinSig);
            mine.putAll(about);
            Messages.writeWord(mine);
        } catch (RuntimeException bad) { finish("broken"); return; }
        say(mine);
    }

    /** Said again until `done`: the taker gives the same answer to the same key, also when its first one got lost. */
    private void say(Map<String, Object> mine) {
        if (over || keeping) return;
        won.line.say(mine, said -> { if (!over) timers.after(2 * Rules.PIECE_WITHIN, () -> say(mine)); });
    }

    private void done(Map<String, Object> done, Runnable stored) {
        keeping = true;
        if (ProofV2.checkDone(done, want, taker.id, taker.key, me.key(), (String) about.get("id"), session.join) != null) {
            stored.run();
            finish("broken");
            return;
        }
        Kept kept = new Kept() {
            private boolean told;
            @Override public void yes(Map<String, Object> back) { due.post(() -> tell(null, back)); }
            @Override public void no() { due.post(() -> tell("broken", null)); }
            private void tell(String why, Map<String, Object> back) {
                if (told) return;
                told = true;
                stored.run();
                if (back != null) won.line.say(back, null);
                finish(why);
            }
        };
        try { app.keep(done, taker, kept); } catch (RuntimeException bad) { kept.no(); }
    }

    /** From here on a piece must come within 15 s, until `who` is there. */
    private void waitFor(One one) {
        if (over || !one.open || one.over) return;
        timers.off(one.waits);
        one.waits = timers.after(Rules.PIECE_WITHIN, () -> drop(one));
    }

    private void drop(One one) {
        if (one.over || won == one) return;
        one.over = true;
        timers.off(one.waits);
        if (one.line != null) one.line.close();
    }

    private void finish(String why) {
        if (over) return;
        over = true;
        timers.clear();
        for (One one : new ArrayList<>(takes.values())) drop(one);
        if (won != null) due.after(Rules.LINGER, won.line::close);
        try { app.end(why); } finally { ended.run(); }
    }
}
