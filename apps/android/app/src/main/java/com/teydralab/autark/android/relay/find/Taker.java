// Owns: the side that lets somebody in (29.12.2026), step by step as the PC's shared/link/typed/taker.ts. One Taker is one request it
// has heard; with a QR code or a join code it goes on at once, with four digits only once a person has typed them. Until then nothing
// leaves, so nobody learns that this device is there. All of it runs on Due's thread.
// Every `take` is a guess for whoever answers it, so each one without a right `mine` counts, and the third ends the request.
// `admit` runs once, after every check; the same device with the right proof gets its answer again until the time is over.
// Never: bytes (ProofV2), sockets, screens, who may let whom in (Host.admit).
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.ProofV2;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

public final class Taker {
    /** The answer to who was let in or not, from any thread. */
    public interface Answer {
        /** The fields of `done`: name, dev, list, note, grant. */
        void done(Map<String, Object> fields);
        /** declined, busy or ended. */
        void no(String why);
    }

    /** Who listens. */
    interface Host {
        /** Lets the device or person in, or says why not. Called once. */
        void admit(Map<String, Object> mine, Rules.Met on, Answer answer);
        /** The friend's note came back and holds. */
        void back(Map<String, Object> note);
        /** Null: let in. Else wrong, late, declined, busy, ended or stopped. */
        void end(String why);
    }

    private static final class Try {
        ProofV2.Talk talk;
        String ak, askerY;
        byte[] scalar;
        Rules.Line line;
        ProofV2.Session session;
        boolean pointed, over;
        Due.Timer waits;
        Consumer<Boolean> done;
    }

    private final Due due;
    private final Rules.Carrier carrier;
    private final Map<String, Object> ask;
    private final String q, rk, place, id;
    private final Roots.Meeting began;
    private final Rules.Self me;
    private final List<?> chain;
    private final Host host;
    private final Timers timers;
    /** Tries that are left. */
    int left = Rules.TRIES;
    /** Whose proof was right: from then on the request no longer needs its `ask`. */
    String key;
    private Try now;
    private Map<String, Object> answer;
    private boolean over;

    /** `id` and `chain`: R or the company key, and what leads from it to this device's key. */
    Taker(Due due, Rules.Carrier carrier, Map<String, Object> ask, String place, Roots.Meeting began, Rules.Self me, String id, List<?> chain, long lasts, Host host) {
        this.due = due; this.carrier = carrier; this.ask = ask; this.place = place; this.began = began; this.me = me; this.id = id; this.chain = chain; this.host = host;
        q = (String) ask.get("q");
        rk = (String) ask.get("rk");
        timers = new Timers(due);
        timers.after(lasts, () -> {
            finish("late");
            if (now != null) now.line.close();
        });
    }

    /** One try with this secret; `done`: true once a right proof came back. While one runs, another is not begun. */
    void take(byte[] secret, Consumer<Boolean> done) {
        if (over || key != null || now != null && !now.over) { done.accept(false); return; }
        Try one = new Try();
        Roots.Meeting meeting;
        try {
            byte[][] reply = Crypto.x25519Pair();
            byte[] number = unhex(q), theirs = Strict.b64url(rk, 32, 32);
            one.talk = new ProofV2.Talk(number, theirs, reply[1], (String) ask.get("kind"), (String) ask.get("want"), place);
            one.ak = Strict.b64url(reply[1]);
            one.scalar = Crypto.random(32);
            meeting = Roots.talk(reply[0], theirs, number, began);
        } catch (RuntimeException bad) { // a key that gives nothing secret
            finish("ended");
            done.accept(false);
            return;
        }
        one.done = done;
        now = one;
        one.line = carrier.talk(meeting, new Rules.Ear() {
            @Override public void word(Map<String, Object> word, Runnable stored) {
                Taker.this.word(one, word, secret);
                stored.run();
            }
            @Override public void sign() { waitFor(one); }
        });
        send(one, 0);
        waitFor(one);
    }

    private static byte[] unhex(String hex) {
        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(hex.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    private void send(Try one, int at) {
        if (one.pointed || one.over || over) return;
        carrier.send(Strict.map("t", "take", "q", q, "ak", one.ak));
        if (at < Rules.TAKE_AGAIN.length) timers.after(Rules.TAKE_AGAIN[at], () -> send(one, at + 1));
    }

    /** The person said no, or the request left the screen. Before a right proof nothing goes out. */
    void stop() {
        if (over) return;
        if (key != null) say(now, "ended");
        finish("stopped");
    }

    private static void say(Try one, String why) { one.line.say(Strict.map("w", "no", "why", why), null); }

    private void word(Try one, Map<String, Object> word, byte[] secret) {
        if (one.over) return;
        Object w = word.get("w");
        if (w.equals("point") && !one.pointed) {
            one.pointed = true;
            who(one, (String) word.get("y"), secret);
        } else if (w.equals("mine") && one.session != null) mine(one, word);
        else if (w.equals("no") && answer == null) {
            if (word.get("why").equals("wrong") && key == null) miss(one);
            else finish("ended");
        } else if (w.equals("done") && answer != null && answer.get("note") != null) {
            if (ProofV2.noteHolds(word.get("note"), (String) Strict.object(answer.get("note")).get("them"), id, key)) host.back(Strict.object(word.get("note")));
        }
    }

    private void who(Try one, String askerY, byte[] secret) {
        if (over) return;
        byte[] y = ProofV2.point(secret, one.talk, one.scalar);
        ProofV2.Session session;
        try { session = ProofV2.conclude(one.talk, one.scalar, Strict.b64url(askerY, 32, 32), y, false, id, me.key()); }
        catch (RuntimeException bad) { refuse(one); return; } // a point that gives nothing secret
        String sig;
        try { sig = me.sign(ProofV2.signedText("who", q, rk, one.ak, Strict.b64url(y))); }
        catch (RuntimeException locked) { finish("ended"); return; }
        one.askerY = askerY;
        one.session = session;
        one.line.say(Strict.map("w", "who", "y", Strict.b64url(y), "proof", Strict.b64url(session.takerProof), "id", id, "key", me.key(), "sig", sig, "chain", chain), null);
    }

    private void mine(Try one, Map<String, Object> mine) {
        String no = ProofV2.checkMine(mine, q, rk, one.ak, (String) ask.get("want"), one.askerY, id, me.key(), one.session);
        if (key != null) {
            if (no == null && key.equals(mine.get("key")) && answer != null) one.line.say(answer, null);
            return;
        }
        if (over) return;
        if ("proof".equals(no)) { refuse(one); return; }
        if (no != null) { say(one, "ended"); finish("ended"); return; }
        key = (String) mine.get("key");
        timers.off(one.waits);
        one.done.accept(true);
        // Not waited for: a person may have to accept first, and the asker should know that its word came.
        Answer told = new Answer() {
            private boolean said;
            @Override public void done(Map<String, Object> fields) { due.post(() -> tell(fields, null)); }
            @Override public void no(String why) { due.post(() -> tell(null, why)); }
            private void tell(Map<String, Object> fields, String why) {
                if (said || over) return;
                said = true;
                answered(one, fields, why);
            }
        };
        try { host.admit(mine, new Rules.Met(id, me.key(), one.session.session, one.session.join, unhex(q)), told); }
        catch (RuntimeException bad) { told.no("ended"); }
    }

    private void answered(Try one, Map<String, Object> fields, String why) {
        if (fields != null) {
            Map<String, Object> done = Strict.map("w", "done");
            done.putAll(fields);
            try { Messages.writeWord(done); answer = done; } catch (RuntimeException bad) { why = "ended"; } // a word the other side could not read
        }
        if (answer != null) one.line.say(answer, null);
        else say(one, why);
        finish(answer != null ? null : why);
    }

    private void refuse(Try one) {
        say(one, "wrong");
        miss(one);
    }

    private void miss(Try one) {
        if (one.over) return;
        one.over = true;
        timers.off(one.waits);
        due.after(Rules.LINGER, one.line::close);
        if (--left == 0) finish("wrong");
        one.done.accept(false);
    }

    private void waitFor(Try one) {
        if (over || one.over || key != null) return;
        timers.off(one.waits);
        one.waits = timers.after(Rules.TAKE_FOR, () -> miss(one));
    }

    /** After a yes the line stands until the time is over, for a `done` that got lost. */
    private void finish(String why) {
        if (over) return;
        over = true;
        Try one = now;
        boolean running = why != null && one != null && !one.over;
        if (why != null) timers.clear();
        if (running) {
            one.over = true;
            due.after(Rules.LINGER, one.line::close);
        }
        host.end(why);
        if (running && key == null) one.done.accept(false);
    }
}
