// One tap on "Add to this device", from the press to the company on this phone, over every other device that has it (the desktop's
// runtime/person/companies/tap.ts and answers.ts).
// - One key of this phone per company goes to one device at a time. Another device gets another key, unless the one before clearly said no:
//   otherwise the company would hold this phone twice. The line to the one before is closed first, so it can give nothing any more.
//   A no answers its own ask alone: while one before it has no answer, that device may already have written this key's place.
// - A line that breaks ends the ask on it, not the tap: the same device is asked again, with the same key, on the next line.
// - A line can be dead without a word, above all after the phone slept. A device answers an ask at once with `wait`: without any word
//   within FIRST_MS its line is closed, once in a tap, and the same device is asked on the next line.
// - One press is enough: whoever is silent, offline, still starting ("late") or still adding it itself ("loading") is asked again until the
//   tap's time is over. Only "gone" and "rights" take a device out of the tap, and nobody in reach for GONE_MS ends it.
// - At the end of the time the ask stays out: a grant that still comes is stored.
// Owns: whom to ask and when, and the end of a tap. Never: a line, a row, the page's words.
package com.teydralab.autark.android.person;

import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.RemotePair;

final class LoadTap {
    static final long TAP_MS = 7 * 60_000, QUIET_MS = 45_000, REACH_MS = 20_000, AGAIN_MS = 5_000, FIRST_MS = 10_000, GONE_MS = 90_000, LEAST_MS = 60_000, TAKEN_MS = 300;
    private static final Set<String> NEXT = new HashSet<>(Arrays.asList("gone", "rights", "loading"));
    private static final Set<String> STOP = new HashSet<>(Arrays.asList("claim", "removed", "below", "accept"));

    /** A device that has the company. */
    static final class Holder {
        final String key, name;
        final boolean online;
        Holder(String key, String name, boolean online) { this.key = key; this.name = name; this.online = online; }
    }

    interface Around {
        /** False while this phone has no lines at all. */
        boolean speaks();
        List<Holder> holders(String company);
        /** The nonce of the line that stands to this device, once it said what it has on it; else null. */
        String theirs(String peer);
        boolean say(String peer, String kind, Object body);
        void close(String peer);
        /** The whole signed ask for this tap's key. */
        Map<String, Object> ask(LoadBook.Tap tap, String holder, String n, String id);
        void keep(LoadBook.Tap tap);
        /** Hears the company's id on this phone once it is stored, or null. */
        void store(Object grant, String company, byte[] seed, String ref, Consumer<String> stored);
        /** Once: {ok, id}, {reason, on, ...} or {failed}. */
        void over(LoadTap tap, Map<String, Object> result);
    }

    final LoadBook.Tap tap;
    private final Around around;
    private final Timers timers;
    private final LongSupplier clock;
    private final Set<String> tried = new HashSet<>();
    /** Of these, who said that it cannot give the company at all. */
    private final Set<String> refused = new HashSet<>();
    private Object timer;
    /** The ask that is out: whom, on which line, and when this phone last heard of it. */
    private String peer, line, id;
    private long heard;
    /** A word came to it; and a line without one was closed in this tap already. */
    private boolean word, hurried;
    /** When a device that may still give it was last in reach. */
    private long met;
    /** Every ask with this key on this line. A slow one may still bring the company after a newer one went out. */
    private final Set<String> asks = new HashSet<>();
    /** Since when this phone waits for a line to `awaited`. */
    private String awaited;
    private long since;
    private Map<String, Object> last;
    private boolean storing, stepping;
    /** The person has the result. */
    boolean over;

    LoadTap(LoadBook.Tap tap, Around around, Timers timers, LongSupplier clock) { this.tap = tap; this.around = around; this.timers = timers; this.clock = clock; }

    /** A key of its own for this company, that no device was told. */
    static void fresh(LoadBook.Tap tap) { tap.seed = Crypto.newSeed(); tap.ref = RemotePair.newDeviceId(); tap.holder = null; tap.unanswered = 0; }

    /** A new press on the same company after an end. It asks anew; an ask that is still out may answer first. */
    void again() {
        over = false;
        last = null;
        tried.clear();
        refused.clear();
        hurried = false;
        met = 0;
        awaited = null;
        id = null;
        step();
    }

    void stop() { over = true; id = null; asks.clear(); if (timer != null) timers.clear(timer); timer = null; }

    /** Something may be different: a line, a row, the time. */
    void step() {
        if (stepping) return; // a line this step closes says so at once
        stepping = true;
        try { while (looks()) { /* another device is next */ } } finally { stepping = false; }
    }

    /** True: look once more, at the next device. */
    private boolean looks() {
        if (over || storing) return false;
        if (timer != null) timers.clear(timer);
        timer = null;
        long now = clock.getAsLong(), left = tap.at + TAP_MS - now;
        if (left <= 0 || left > TAP_MS) { end(last); return false; }
        if (met == 0 || reached()) met = now;
        if (!around.speaks()) { if (id != null) { id = null; await(peer, now); } in(AGAIN_MS); return false; }
        if (id != null) {
            if (line.equals(around.theirs(peer))) {
                boolean first = !word && !hurried && left >= LEAST_MS;
                long quiet = first ? FIRST_MS : QUIET_MS;
                if (now - heard < quiet) { in(quiet - (now - heard)); return false; }
                last = null;
                if (first) { hurried = true; redial(now); }
                else {
                    tried.add(peer);
                    if (next() == null) {
                        if (left < LEAST_MS) { end(null); return false; } // the ask stays out: what still comes is taken
                        tried.retainAll(refused);
                        tried.add(peer);
                    }
                    if (next() != null) move(); else { tried.remove(peer); redial(now); }
                }
            } else { id = null; await(peer, now); }
        }
        if (tap.holder != null && !tried.contains(tap.holder) && has(tap.holder)) {
            if (left < LEAST_MS && awaited == null) { end(last); return false; }
            if (ask(tap.holder, now)) return false;
            await(tap.holder, now);
            if (now - since < (peer == null ? REACH_MS : QUIET_MS)) { in(AGAIN_MS); return false; }
            tried.add(tap.holder);
        }
        if (left < LEAST_MS) { end(last); return false; }
        Holder holder = next();
        if (holder == null) {
            tried.retainAll(refused);
            if (next() == null || now - met >= GONE_MS) end(last); else in(AGAIN_MS);
            return false;
        }
        if (tap.holder != null && !tap.holder.equals(holder.key)) move();
        if (ask(holder.key, now)) return false;
        await(holder.key, now);
        if (now - since < REACH_MS) { in(AGAIN_MS); return false; }
        tried.add(holder.key);
        return true;
    }

    private void await(String peer, long now) { if (!peer.equals(awaited)) { awaited = peer; since = now; } }

    private void in(long ms) { timer = timers.set(() -> { timer = null; step(); }, ms); }

    private boolean has(String peer) { for (Holder one : around.holders(tap.company)) if (one.key.equals(peer)) return true; return false; }

    private boolean reached() { for (Holder one : around.holders(tap.company)) if (!refused.contains(one.key) && around.theirs(one.key) != null) return true; return false; }

    private Holder next() {
        Holder best = null;
        for (Holder one : around.holders(tap.company)) if (!tried.contains(one.key) && (best == null || one.online && !best.online)) best = one;
        return best;
    }

    /** Away from the device that was told this key and never clearly said no. */
    private void move() {
        if (tap.holder != null) around.close(tap.holder);
        id = null;
        asks.clear();
        fresh(tap);
        around.keep(tap);
    }

    /** The same device on a new line, with the same key: this one took the ask and brings nothing back. */
    private void redial(long now) {
        around.close(peer);
        id = null;
        asks.clear();
        await(peer, now);
    }

    private boolean ask(String holder, long now) {
        String n = around.theirs(holder);
        if (n == null) return false;
        String next = Crypto.b64url(Crypto.random(16));
        boolean kept = holder.equals(tap.holder) && tap.unanswered > 0;
        tap.holder = holder;
        tap.unanswered++;
        if (!kept) around.keep(tap); // written first: after a kill the same device gets the same key
        if (!around.say(holder, "load", around.ask(tap, holder, n, next))) { tap.unanswered--; return false; }
        if (!n.equals(line)) asks.clear();
        asks.add(next);
        peer = holder;
        line = n;
        id = next;
        heard = now;
        word = false;
        awaited = null;
        in(hurried ? QUIET_MS : FIRST_MS);
        return true;
    }

    private boolean mine(String from, Map<?, ?> body) { return !storing && asks.contains(body.get("id")) && from.equals(peer) && line.equals(around.theirs(from)); }

    /** `wait`, `no` or `loaded` of a device. True: it was for this tap. */
    boolean hears(String from, String kind, Map<?, ?> body) {
        if (!mine(from, body)) return false;
        if ("wait".equals(kind)) { word = true; heard = clock.getAsLong(); if (!over) step(); }
        else if ("no".equals(kind)) { if (body.get("id").equals(id)) no(body); }
        else loaded(body);
        return true;
    }

    private void no(Map<?, ?> body) {
        Object reason = body.get("reason"), code = body.get("code"), at = body.get("at"), above = body.get("above");
        if ("busy".equals(reason)) { // it still ends an earlier ask of this phone, or adds another company to it
            id = null;
            last = refusal("busy", null, null, null);
            answered();
            around.keep(tap);
            if (over) return;
            for (Holder one : around.holders(tap.company)) if (one.online && !one.key.equals(peer) && !tried.contains(one.key)) { tried.add(peer); free(); step(); return; }
            if (tap.at + TAP_MS - clock.getAsLong() < LEAST_MS) end(last); else in(AGAIN_MS);
            return;
        }
        if (!NEXT.contains(reason) && !STOP.contains(reason) && !"late".equals(reason)) return;
        id = null;
        last = refusal((String) reason, code, at, above);
        answered();
        if ("removed".equals(reason)) fresh(tap); // that key is out for good
        else if (NEXT.contains(reason)) free();
        around.keep(tap);
        if (over) return;
        if (STOP.contains(reason)) { end(last); return; }
        tried.add(peer);
        if ("gone".equals(reason) || "rights".equals(reason)) refused.add(peer);
        step();
    }

    private void answered() { if (tap.unanswered > 0) tap.unanswered--; }

    /** The next device may get this key too: the one that was told it said no to every ask. Else it stays the holder, and `move` leaves it. */
    private void free() { if (tap.unanswered == 0) tap.holder = null; }

    private Map<String, Object> refusal(String reason, Object code, Object at, Object above) {
        String name = "";
        for (Holder one : around.holders(tap.company)) if (one.key.equals(peer)) name = one.name;
        Map<String, Object> no = Json.map("reason", reason, "on", name.isEmpty() ? "Another device" : name);
        if (tap.company.equals(code)) no.put("code", code);
        if (at instanceof Number) no.put("at", ((Number) at).longValue());
        if (above instanceof String && !((String) above).isEmpty() && ((String) above).length() <= 60) no.put("above", above);
        return no;
    }

    private void loaded(Map<?, ?> body) {
        String from = peer, asked = (String) body.get("id"), on = line;
        id = null;
        asks.clear();
        storing = true;
        around.store(body.get("grant"), tap.company, tap.seed, tap.ref, stored -> {
            storing = false;
            if (stored == null) { end(null); return; }
            taken(from, on, asked, 4);
            end(Json.map("ok", true, "id", stored));
        });
    }

    /** Without this word the device that gave tells nobody who added the company. The line may be at its pace for a moment. */
    private void taken(String to, String on, String asked, int tries) {
        if (tries == 0 || !on.equals(around.theirs(to)) || around.say(to, "load.taken", Json.map("id", asked))) return;
        timers.set(() -> taken(to, on, asked, tries - 1), TAKEN_MS);
    }

    private void end(Map<String, Object> result) {
        if (timer != null) timers.clear(timer);
        timer = null;
        boolean known = over;
        over = true;
        Map<String, Object> said = result == null ? Json.map("failed", true) : result;
        if (!known || said.containsKey("ok")) around.over(this, said);
    }
}
