// Owns: this device and one other over the public relays (29.12.2026): knocking until a link stands (at 0, 4, 12 and 30 s, then every
// minute while a person looks, else every half hour, with Android's alarm), who offers, the one try at a time with its 10 seconds,
// the second way through a company PC when the straight one failed (a PC asks for that itself and brings it in its hello), and
// the first meeting (`meet` at the other's door, then this device's rows) until the other was heard once.
// Never: the data channel and its handshake (Finder.App), which prove who is there: what stands here only introduces.
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.relay.Crypto;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

final class Pair {
    private static final long LOOKING_MS = 60_000, RESTING_MS = 29 * 60_000, TRY_MS = 10_000, GATHER_MS = 6_000, SERIES_MS = 10_000;
    /** Tries of one device in a minute. */
    private static final int TRIES = 12;
    /** How long a passage nobody came through is kept: the knocks at 0, 4, 12 and 30 s and the last one's try. */
    private static final long PASSAGE_MS = 40_000;
    private static final long HELLO_TTL = 20_000, WORD_TTL = 60_000, MINUTE_MS = 60_000;

    private final Finder finder;
    Finder.Other other;
    final Lines.Way way;
    private final Lines.Way door;
    private final byte[] place;
    final Words words;
    private final String rowDoc = Words.doc();

    /** The number of the try these knocks are for; every message of it carries it. */
    private String n;
    private int step;
    private Due.Timer next;
    private long seriesAt = Long.MIN_VALUE / 2, oldAt = Long.MIN_VALUE / 2, castAt = Long.MIN_VALUE / 2, renewedAt = Long.MIN_VALUE / 2;
    /** A knock is due and no line of ours stands yet to hear the answer. */
    private boolean waits;
    boolean linked;
    /** Heard on the relays, now or in an earlier run. */
    private boolean known, told;
    private Try now;
    /** When the last tries began: the other device may be in wrong hands, and each one costs both a while awake. */
    private final ArrayDeque<Long> began = new ArrayDeque<>();
    /** The other side's number of the try that led to a link: its knocks still on their way over slow relays begin nothing. */
    private String done;

    /** Of a device whose kind is not known: its offer was due and did not come, so it may be a PC, which waits for this phone's. */
    private boolean missed;
    /** Our own room at a company PC: every knock brings the other side's login while it stands. */
    private Finder.Passage passage;
    private Due.Timer passageEnd;
    private long passageUntil;
    private long askedAt = Long.MIN_VALUE / 2;

    private static final class Try {
        /** The other side's run, and its number for this try. */
        final String f, theirs;
        final boolean offers;
        boolean answered;
        final CompletableFuture<String> answer = new CompletableFuture<>();
        Due.Timer end;
        /** This side's login to the PC that passes on; null: the straight way. `own`: from our passage, not the other side's. */
        Pass pass;
        boolean own;
        Try(String f, String theirs, boolean offers, Finder.Passage ours, Pass brought) {
            this.f = f;
            this.theirs = theirs;
            this.offers = offers;
            own = ours != null;
            pass = own ? ours.mine() : brought;
        }
        /** 2 lets the addresses of a PC that passes on through SdpCheck. */
        int attempt() { return pass == null ? 1 : 2; }
    }

    Pair(Finder finder, Finder.Other other, byte[] root) {
        this.finder = finder;
        this.other = other;
        way = new Lines.Way(root, false);
        byte[] key = Strict.b64url(other.key, 32, 32);
        place = Roots.place(key);
        door = new Lines.Way(Roots.door(key), true);
        known = other.known;
        words = new Words(finder.due, body -> send(body, WORD_TTL), this::word);
    }

    // ------------------------------------------------------------------ knocking

    /** From the start: at once, and by the times of the design. */
    void knock() {
        if (other.removed) return;
        long at = finder.due.time.elapsed();
        finder.due.off(next);
        if (other.texts) { greet(at); return; }
        if (at - seriesAt < SERIES_MS) { next = finder.due.after(seriesAt + SERIES_MS - at, this::knock); return; }
        if (!finder.stands()) { waits = true; return; }
        waits = false;
        seriesAt = at;
        step = 0;
        if (now == null) n = null;
        cast();
    }

    /** Where only texts go nobody waits for a link: one hello, so that a device with texts for this one says them now; and what waits here once more, as nobody answers a hello there. */
    private void greet(long at) {
        if (at - castAt < MINUTE_MS) { next = finder.due.after(castAt + MINUTE_MS - at, this::knock); return; }
        waits = !finder.stands();
        if (waits) return;
        castAt = at;
        n = nonce();
        hello();
        words.heard();
        pace();
    }

    /** This device can be heard from now on. A knock from before may have had its answer sent to lines that were gone already, so one more goes out. */
    void stands() {
        if (waits) knock();
        else again(castAt + SERIES_MS);
    }

    private void again(long at) {
        if (linked || other.removed || now != null || step <= Words.AGAIN_MS.length) return;
        finder.due.off(next);
        next = finder.due.after(at - finder.due.time.elapsed(), this::paced);
    }

    /** The same when dead lines are found out one after the other, so that there was always one that seemed to stand. A relay that ends its lines again and again brings a knock a minute at most. */
    void renewed(long sure) {
        if (waits || castAt < sure) return;
        if (other.texts) { knock(); return; }
        long time = finder.due.time.elapsed();
        // One that is still to come keeps its time: each further line would else put it off by another minute.
        long at = Math.max(time, Math.max(castAt + SERIES_MS, renewedAt > time ? renewedAt : renewedAt + LOOKING_MS));
        renewedAt = at;
        again(at);
    }

    /** The time was wrong until now, so nobody could read what was sent. */
    void timed() { if (!linked) knock(); }

    /** The person looks, or no longer: the pace changes, and one who starts looking gets a knock now. */
    void looks(boolean looking) {
        if (linked || other.removed || waits) return;
        if (looking) knock();
        else if (step > Words.AGAIN_MS.length) pace();
    }

    void linked(boolean stands) {
        if (stands) {
            linked = true;
            if (now != null) done = now.theirs;
            waits = false;
            finder.due.off(next);
            finder.due.off(passageEnd);
            if (now == null || !now.own) giveBack(); // else the link may run through it
            end();
        } else if (linked) {
            linked = false;
            giveBack();
            end();
            knock();
        }
    }

    private void cast() {
        if (now == null) {
            castAt = finder.due.time.elapsed();
            if (n == null || step == 0 || step > Words.AGAIN_MS.length) n = nonce();
            if (!known && other.row != null) meet();
            hello();
        }
        if (step < Words.AGAIN_MS.length) next = finder.due.after(Words.AGAIN_MS[step++], this::cast);
        else { step = Words.AGAIN_MS.length + 1; pace(); }
    }

    private void pace() {
        finder.due.off(next);
        next = finder.due.after(finder.looking() ? LOOKING_MS : RESTING_MS, this::paced);
    }

    private void paced() {
        if (other.texts) knock();
        else if (finder.stands()) cast();
        else waits = true;
    }

    private static String nonce() { return Strict.hex(Crypto.random(16)); }

    private void hello() { send(Strict.map("t", "hello", "n", n, "relays", (long) Relays.LIST, "pass", theirPass()), HELLO_TTL); }

    private Object theirPass() { return passage == null ? null : passage.theirs().map(); }

    // ------------------------------------------------------------------ through a company PC

    /** The straight way failed between two phones: with a passage the knocks begin anew and bring the other side's login. */
    private void ask() {
        long at = finder.due.time.elapsed();
        if (!other.phone || passage != null || at - askedAt < MINUTE_MS) return;
        askedAt = at;
        finder.app.passage(got -> { if (got != null) finder.due.post(() -> through(got)); });
    }

    private void through(Finder.Passage got) {
        if (linked || way.closed || passage != null || now != null && now.pass != null) { got.end(); return; }
        end();
        passage = got;
        passageUntil = finder.due.time.elapsed() + PASSAGE_MS;
        passageEnd = finder.due.after(PASSAGE_MS, () -> { if (now == null) giveBack(); });
        seriesAt = Long.MIN_VALUE / 2;
        knock();
    }

    private void giveBack() {
        finder.due.off(passageEnd);
        Finder.Passage mine = passage;
        passage = null;
        if (mine != null) mine.end();
    }

    /** The other side may not have this device in its list yet: the key at its door, then the rows that show who added it. */
    private void meet() {
        Map<String, Object> meet = Strict.map("v", (long) Messages.VERSION, "t", "meet", "m", Words.doc(), "f", Words.doc(), "key", finder.key);
        finder.lines.send(place, door, topic -> meet, HELLO_TTL, null);
        if (!words.saying(rowDoc)) words.say(rowDoc, Strict.map("w", "row", "rows", other.row), null);
        else words.heard();
    }

    private void send(Map<String, Object> body, long ttl) {
        Map<String, Object> message = finder.message(body);
        finder.lines.send(place, way, topic -> message, ttl, null);
    }

    // ------------------------------------------------------------------ what the other side says

    void message(Map<String, Object> message) {
        String t = (String) message.get("t");
        if (other.removed) {
            if (t.equals("hello") && other.gone != null && !words.saying(rowDoc)) words.say(rowDoc, other.gone, () -> finder.app.told(other.key));
            else if (t.equals("hello")) words.heard();
            else if (t.equals("got")) words.got((String) message.get("doc"));
            return;
        }
        if (t.equals("old")) { finder.app.old(other.key, (Long) message.get("v") > Messages.VERSION); return; }
        if (!told) {
            known = told = true;
            words.drop(rowDoc);
            finder.app.heard(other.key);
        }
        switch (t) {
            case "hello": if (!other.texts) hello(message); break;
            case "offer": if (!other.texts) offer(message); break;
            case "answer": answer(message); break;
            case "say": words.piece(message); break;
            case "got": words.got((String) message.get("doc")); break;
            default: break; // the kinds of other roots say nothing here
        }
        words.heard();
    }

    /** Its version is not ours. */
    void other() {
        long at = finder.due.time.elapsed();
        if (other.removed || at - oldAt < MINUTE_MS) return;
        oldAt = at;
        send(Strict.map("t", "old"), HELLO_TTL);
    }

    private void hello(Map<String, Object> hello) {
        String f = (String) hello.get("f");
        List<Object> at = Strict.list(hello.get("a"));
        Pass pass = Pass.of(hello.get("pass"));
        if (now != null && now.f.equals(f) && (pass == null || now.pass != null) || hello.get("n").equals(done)) return;
        if (often()) return;
        // Its offer may be on its way to the number it knows already: a login in its next hello takes nothing from that.
        String kept = now != null && now.f.equals(f) && !now.offers && !now.answered ? n : null;
        end();
        if (kept != null) n = kept;
        now = new Try(f, (String) hello.get("n"), !other.phone || other.unsure && missed || finder.run.compareTo(f) < 0, passage, pass);
        if (n == null) n = nonce();
        if (at != null) {
            List<String> places = new ArrayList<>();
            for (Object place : at) if (Places.elsewhere((String) place)) places.add((String) place);
            finder.app.addresses(other.key, places);
        }
        Try mine = now;
        if (!mine.offers) {
            hello();
            until(mine, TRY_MS);
            return;
        }
        until(mine, GATHER_MS);
        finder.app.offer(other.key, mine.pass, sdp -> {
            finder.due.post(() -> {
                String own = mine == now ? SdpCheck.own(sdp, true, mine.attempt()) : null;
                if (own == null) { mine.answer.cancel(false); return; }
                send(Strict.map("t", "offer", "to", mine.f, "re", mine.theirs, "n", n, "sdp", own, "pass", mine.own ? theirPass() : null), TRY_MS);
                until(mine, TRY_MS);
            });
            return mine.answer;
        });
    }

    private void offer(Map<String, Object> offer) {
        String f = (String) offer.get("f");
        if (!finder.run.equals(offer.get("to")) || n == null || !n.equals(offer.get("re")) || !other.phone || finder.run.compareTo(f) < 0) return;
        if (now == null || !now.f.equals(f)) { // it heard our knock and its own hello did not reach us
            if (often()) return;
            String kept = n;
            end();
            n = kept;
            now = new Try(f, (String) offer.get("n"), false, passage, null);
            until(now, TRY_MS); // also when what it offers is no good
        }
        Pass pass = Pass.of(offer.get("pass"));
        if (pass == null && now.pass != null && !now.own) return; // from before its login: the one that goes with it follows
        if (pass != null && !now.answered) { // the one who offers decides whose PC it is
            now.pass = pass;
            now.own = false;
        }
        String sdp = now.answered ? null : SdpCheck.check(offer.get("sdp"), true, now.attempt());
        if (sdp == null) return;
        Try mine = now;
        mine.answered = true;
        String re = (String) offer.get("n");
        until(mine, GATHER_MS);
        finder.app.answer(other.key, sdp, mine.pass, answer -> finder.due.post(() -> {
            String own = mine == now ? SdpCheck.own(answer, false, mine.attempt()) : null;
            if (own == null) return;
            send(Strict.map("t", "answer", "to", mine.f, "re", re, "sdp", own), TRY_MS);
            until(mine, TRY_MS);
        }));
    }

    private void answer(Map<String, Object> answer) {
        if (now == null || !now.offers || !now.f.equals(answer.get("f")) || !finder.run.equals(answer.get("to")) || !n.equals(answer.get("re"))) return;
        String sdp = SdpCheck.check(answer.get("sdp"), false, now.attempt());
        if (sdp != null && now.answer.complete(sdp)) until(now, TRY_MS); // the connection itself gets its whole time from here
    }

    private boolean often() {
        long at = finder.due.time.elapsed();
        while (!began.isEmpty() && at - began.peekFirst() >= MINUTE_MS) began.pollFirst();
        if (began.size() >= TRIES) return true;
        began.add(at);
        return false;
    }

    private void until(Try mine, long ms) {
        finder.due.off(mine.end);
        mine.end = finder.due.after(ms, () -> {
            if (mine != now) return;
            missed = !mine.offers && !mine.answered;
            end();
            if (mine.pass == null) ask();
            else if (finder.due.time.elapsed() >= passageUntil) giveBack(); // until then the next knock brings the login again
        });
    }

    /** Forgets the try. A link that comes about a moment later still counts: the app has it, not this. */
    private void end() {
        Try mine = now;
        now = null;
        if (mine == null) return;
        finder.due.off(mine.end);
        if (!mine.answer.isDone()) mine.answer.cancel(false);
        n = null;
    }

    private void word(Map<String, Object> word, Runnable stored) {
        if ("row".equals(word.get("w")) || other.texts && !"text".equals(word.get("w"))) { stored.run(); return; } // it is in the list already, or has no say in one
        finder.app.word(other.key, word, stored);
    }

    void close() {
        way.closed = door.closed = true;
        finder.due.off(next);
        giveBack();
        end();
        words.close();
    }
}
