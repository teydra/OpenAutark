// One request of a new device (My ID, joining), as the desktop's runtime/person/join/request.ts: the same two digits asked of every device
// that answers for the number, by the server and on the own network together, until exactly one of them has proved that the person typed
// them there.
// - The first wrong proof ends it for all of them. It is counted on the storage before the proof is looked at (Tries).
// - Two right proofs: neither is taken.
// - Two My IDs behind one number: no digits, nobody is taken. A scanned code names its device, so there this cannot happen.
// - For a typed number the digits show only once the server has answered for every device, and only while each device that refused and
//   goes on taking digits for others holds this request by another way; if it turns out later, they end. Such a refusal is one the device
//   hears nothing of (JoinWords.UNHEARD), and `full` on the own network.
// - After a scan the digits show only once that device itself said, sealed, that it holds the request (`here`).
// - Before the one that proved it is taken, all others are asked whether it was removed.
// - A no of the person on one device ends it for all of them, and only as that device's sealed word. An end code alone ends it for that one
//   device, and the others are asked on.
// Owns: whom it asks, the digits, what ends it. Never: how a device is found (JoinSearch), the list, what comes after the proof (JoinRun).
// On My ID's one thread.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.DigitProof;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.find.Qr;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.LongSupplier;

final class JoinRequest {
    /** How many devices it asks. The server names eight at most in one search; the own network and later searches add others. */
    private static final int MOST = 16;
    /** A wrong proof sooner than this is said as such (`soon`): nobody types two digits this fast. */
    private static final long SOON_MS = 3_000;

    enum By { SERVER, NEAR }

    /** The first word to a device, sealed, and the key it is sealed with. */
    static final class First {
        final String e;
        final String c;
        final boolean scanned;
        First(String e, String c, boolean scanned) { this.e = e; this.c = c; this.scanned = scanned; }
    }
    /** What became of one ask; one of the two comes, once. */
    interface Reply {
        void talk(JoinTalk talk);
        /** `code` null: nobody said anything. `wait`: seconds until it can be asked again; 0: nobody said. */
        void no(String code, long wait);
    }
    /** The way to ask one device of those that were found together. */
    interface Ask { void ask(String fp, First first, Reply then); }

    /** `at`: when it proved the digits. `told`: what the others answered about it, for the list (Speaker.joined). */
    static final class Right {
        final String root;
        final String by;
        final long at;
        final DigitProof.Proven proven;
        final SealedTalk talk;
        final List<Object> told;
        Right(String root, String by, long at, DigitProof.Proven proven, SealedTalk talk, List<Object> told) {
            this.root = root; this.by = by; this.at = at; this.proven = proven; this.talk = talk; this.told = told;
        }
    }
    /** One of the two comes, once. By a `right` everybody but that one has been told that it is over. */
    interface Outcome { void right(Right right); void stopped(JoinStop stop); }

    /** Whom this device joins: a typed number, or the device a scanned code names. A code of the new kind (`qr`) names no number and is
        asked the new way alone (JoinLanes). */
    static final class To {
        final String number;
        /** Null: the number was typed. */
        final ScanCode code;
        final Qr qr;
        private To(String number, ScanCode code, Qr qr) { this.number = number; this.code = code; this.qr = qr; }
        boolean typed() { return code == null && qr == null; }
        static To number(String number) { return new To(number, null, null); }
        static To code(ScanCode code) { return new To(code.number, code, null); }
        static To qr(Qr qr) { return new To(null, null, qr); }
    }

    private static final class One {
        final Found.Device device;
        final By by;
        final DigitProof.Asked asked;
        final SealedTalk talk;
        DigitProof.Proven proven;
        boolean told;
        One(Found.Device device, By by, DigitProof.Asked asked, SealedTalk talk) { this.device = device; this.by = by; this.asked = asked; this.talk = talk; }
    }
    /** All live and pending ways to one device share one request. A way that handed it over stays quiet until the last one goes. */
    private static final class Session {
        final DigitProof.Asked asked;
        int active;
        final Set<By> moved = EnumSet.noneOf(By.class);
        Session(DigitProof.Asked asked) { this.asked = asked; }
    }

    private final To to;
    private final String key;
    private final Tries tries;
    private final LongSupplier clock;
    private final Timers timers;
    private final Runnable changed;
    private final Outcome outcome;
    private final String digits;
    /** The same request the new way; null: it is asked this way alone. */
    private final String ask2;

    private final Set<One> ones = new LinkedHashSet<>();
    /** A lost session can be replaced, but its device still counts against the limit of this run. */
    private final Set<String> devices = new HashSet<>();
    private final Map<String, Session> asked = new HashMap<>();
    /** Whom it asked by which way. A later search asks only those that are new there, or whose request was lost with a connection. */
    private final Map<By, Set<String>> ways = new EnumMap<>(By.class);
    private final List<Object> told = new ArrayList<>();
    private String root;
    private DigitProof.Request request;
    private int asking;
    /** How many of them the server has not answered yet. */
    private int atServer;
    /** A local timeout or disconnect is not the server's reply. A later ask can still get one, until the server no longer names the device. */
    private final Set<String> unanswered = new HashSet<>();
    /** The devices that refused it and take digits for others all the same. */
    private final Set<String> passing = new HashSet<>();
    private boolean complete;
    private boolean showing;
    private long shown;
    /** A typed search must still be fresh, even if its timer has not run yet. */
    private Runnable expire;
    private long until;
    /** The scanned device was reached and has not said yet that it holds the request. */
    private boolean waits;
    private boolean counted;
    private boolean wrong;
    private One right;
    private long rightAt;
    private final Set<String> refusals = new HashSet<>();
    private long wait;
    private Object timer;
    private boolean over;

    /** `key`: the one this device joins with. `changed`: what the screen shows is another. `digits`: two, drawn for this request alone. */
    JoinRequest(To to, String key, Tries tries, LongSupplier clock, Timers timers, Runnable changed, Outcome outcome, String digits, String ask2) {
        this.to = to;
        this.key = key;
        this.tries = tries;
        this.clock = clock;
        this.timers = timers;
        this.changed = changed;
        this.outcome = outcome;
        this.digits = digits;
        this.ask2 = ask2;
        for (By by : By.values()) ways.put(by, new HashSet<>());
        timer = timers.set(() -> end(JoinStop.of(JoinStop.Why.LATE), JoinWords.TIMEOUT), JoinWords.OPEN_MS);
    }

    // ------------------------------------------------------------------ what the screen and the search see

    /** The two digits while they show, else null. */
    String digits() { return !showing || over || (expire != null && clock.getAsLong() >= until) ? null : digits; }
    /** Until when they show. */
    long shownUntil() { return shown + JoinWords.OPEN_MS; }
    boolean answered() { return atServer == 0 && unanswered.isEmpty(); }
    boolean proved() { return right != null; }
    boolean over() { return over; }

    void limitSearch(long time, Runnable work) { until = time; expire = work; }

    /** For work only, never a look of the screen: ends an overdue search before its digits are acted on. */
    boolean inTime() { return inTime(clock.getAsLong()); }

    boolean inTime(long now) {
        if (over) return false;
        // After a proof the wait for the other devices has its own timer.
        if (right != null || expire == null || now < until) return true;
        expire.run();
        return false;
    }

    // ------------------------------------------------------------------ whom it asks

    /** Somebody answered for the number; `later`: in a search after the first. `then` runs once every device asked now has answered. */
    void add(Found found, By by, Ask way, boolean later, Runnable then) {
        List<Found.Device> named = right != null || !inTime() ? new ArrayList<>() : namedIn(found);
        if (named.isEmpty()) { then.run(); return; }
        if (root != null && !root.equals(found.root)) {
            if (to.code == null) end(JoinStop.of(JoinStop.Why.TWO_IDS), JoinWords.CANCELLED);
            then.run();
            return;
        }
        root = found.root;
        if (request == null) request = new DigitProof.Request(digits, root, key, to.code == null ? null : to.code.value());
        boolean fewer = by == By.SERVER && found.whole && unanswered.removeIf(pub -> !names(named, pub));
        List<Found.Device> now = new ArrayList<>();
        for (Found.Device device : named) {
            if (device.pub.equals(key) || (later && ways.get(by).contains(device.pub))) continue;
            if (!devices.contains(device.pub) && devices.size() >= MOST) continue;
            devices.add(device.pub);
            ways.get(by).add(device.pub);
            now.add(device);
        }
        // All of them count before the first can answer: digits wait for every one.
        asking += now.size();
        if (by == By.SERVER) atServer += now.size();
        int[] left = { now.size() };
        for (Found.Device device : now) ask(device, by, way, () -> { if (--left[0] == 0) then.run(); });
        if (fewer) look(); // perhaps nobody is asked now who would look afterwards
        if (now.isEmpty()) then.run();
    }

    private List<Found.Device> namedIn(Found found) {
        if (to.code == null) return found.devices;
        List<Found.Device> named = new ArrayList<>();
        for (Found.Device device : found.devices) if (device.fp.equals(to.code.device)) named.add(device);
        return named;
    }

    private static boolean names(List<Found.Device> named, String pub) {
        for (Found.Device device : named) if (device.pub.equals(pub)) return true;
        return false;
    }

    /** Nobody else will be added: when none is left, it is over. */
    void complete() { complete = true; look(); }

    void cancel(String code) { end(JoinStop.of(JoinStop.Why.LATE), code); }

    private void ask(Found.Device device, By by, Ask way, Runnable then) {
        Session mine = asked.get(device.pub);
        JoinSeal.Opened keys;
        First first;
        try {
            if (mine == null) asked.put(device.pub, mine = new Session(request.to(device.pub)));
            mine.active++;
            keys = JoinSeal.open(device.box);
            Map<String, Object> word = Json.map("v", JoinWords.VERSION, "kind", JoinWords.KIND, "ask", mine.asked.ask);
            if (ask2 != null) word.put("ask2", ask2);
            String c = SealedTalk.sealed(keys.cipher, word);
            first = new First(keys.e, c, to.code != null);
        } catch (RuntimeException broken) { // nothing can be sealed to a box key that does not work: there is no reply to wait for
            refused(device, by, null, 0, false);
            answered(by, then);
            return;
        }
        if (!inTime()) { answered(by, then); return; }
        DigitProof.Asked sent = mine.asked;
        way.ask(device.fp, first, new Reply() {
            private boolean came;
            @Override public void talk(JoinTalk talk) {
                if (came) { talk.end(JoinWords.CANCELLED); return; }
                came = true;
                if (by == By.SERVER) unanswered.remove(device.pub);
                if (right != null || !inTime()) talk.end(JoinWords.CANCELLED);
                else begun(new One(device, by, sent, new SealedTalk(talk, keys.cipher)));
                answered(by, then);
            }
            @Override public void no(String code, long wait) {
                if (came) return;
                came = true;
                refused(device, by, code, wait, true);
                answered(by, then);
            }
        });
    }

    private void begun(One one) {
        ones.add(one);
        listen(one);
        if (!ones.contains(one) || to.code == null || showing || waits) return;
        waits = true;
        time(JoinStop.of(JoinStop.Why.SCAN), JoinWords.HERE_MS);
    }

    private void answered(By by, Runnable then) {
        asking--;
        if (by == By.SERVER) atServer--;
        look();
        then.run();
    }

    private void refused(Found.Device device, By by, String code, long seconds, boolean usable) {
        refusals.add(code == null ? JoinWords.UNAVAILABLE : code);
        if (by == By.SERVER) {
            if (code != null || !usable) unanswered.remove(device.pub);
            else unanswered.add(device.pub);
        }
        if (JoinWords.UNHEARD.contains(code)) passing.add(device.pub);
        lost(device.pub, by, code);
        wait = Math.max(wait, seconds);
    }

    // ------------------------------------------------------------------ the digits and the proof

    /** The digits, from now on for five minutes. */
    private void show() {
        long now = clock.getAsLong();
        if (showing || right != null || !inTime(now)) return;
        showing = true;
        shown = now;
        time(JoinStop.of(JoinStop.Why.LATE), JoinWords.OPEN_MS);
        changed.run();
    }

    private void time(JoinStop stop, long ms) {
        timers.clear(timer);
        timer = timers.set(() -> end(stop, JoinWords.TIMEOUT), ms);
    }

    private void listen(One one) {
        one.talk.hear(new SealedTalk.Ear() {
            @Override public void word(Map<String, Object> word) { heard(one, word); }
            @Override public void end(String code) { gone(one, code); }
        });
    }

    private void heard(One one, Map<String, Object> word) {
        Object t = word.get("t");
        if ("here".equals(t)) { if (to.code != null) show(); } // only a scan waits for this word
        else if ("answer".equals(t)) check(one, word.get("answer"));
        else if ("declined".equals(t)) { if (right == null || right == one) end(JoinStop.of(JoinStop.Why.DECLINED), JoinWords.DECLINED); } // the others stop asking too
        else if ("gone".equals(t) && right != null && right != one && !one.told) {
            one.told = true;
            if (word.get("list") instanceof List && !((List<?>) word.get("list")).isEmpty()) told.add(word.get("list"));
            others();
        }
    }

    private void check(One one, Object answer) {
        if (one.proven != null || !inTime()) return;
        if (!counted && to.code == null) {
            counted = true;
            if (!tries.wrong(to.number)) { end(JoinStop.of(JoinStop.Why.LATE), JoinWords.UNAVAILABLE); return; }
        }
        DigitProof.Checked checked;
        try { checked = one.asked.check(answerIn(answer)); }
        catch (DigitProof.NoMatch wrongOne) {
            wrong = true;
            end(JoinStop.noMatch(!showing || clock.getAsLong() - shown < SOON_MS), JoinWords.NO_MATCH);
            return;
        }
        one.proven = checked.proven;
        if (right != null) { wrong = true; end(JoinStop.noMatch(false), JoinWords.NO_MATCH); return; }
        one.talk.say(Json.map("t", "end", "end", checked.end));
        one.talk.next(JoinSeal.proven(checked.proven));
        right = one;
        rightAt = clock.getAsLong();
        timers.clear(timer);
        timer = timers.set(this::take, JoinWords.OTHERS_MS);
        if (to.code == null) for (One other : new ArrayList<>(ones)) {
            if (other == one) continue;
            other.talk.expect(JoinWords.TOLD);
            other.talk.say(Json.map("t", "gone", "key", one.device.pub));
        }
        changed.run();
        others();
    }

    /** What is no answer at all is a wrong one. */
    @SuppressWarnings("unchecked")
    private static Map<String, Object> answerIn(Object answer) { return answer instanceof Map ? (Map<String, Object>) answer : new HashMap<>(); }

    /** All others have answered or are gone. */
    private void others() {
        if (over) return;
        for (One one : ones) if (one != right && !one.told) return;
        take();
    }

    private void take() {
        One one = right;
        if (one == null || over) return;
        for (Object answer : told) {
            if (!JoinTold.saysOut(answer, root, one.device.pub, Signatures::fits)) continue;
            end(JoinStop.of(JoinStop.Why.REMOVED), JoinWords.CANCELLED);
            return;
        }
        ones.remove(one); // it goes on; the rest hears that it is over
        if (finish(JoinWords.DONE)) outcome.right(new Right(root, one.device.pub, rightAt, one.proven, one.talk, told));
    }

    // ------------------------------------------------------------------ who is left

    private void gone(One one, String code) {
        ones.remove(one);
        if (over) return;
        if (one == right) {
            JoinStop.Why why = JoinWords.NO_MATCH.equals(code) ? JoinStop.Why.NO_MATCH : JoinWords.FINISHED.equals(code) ? JoinStop.Why.FINISHED : JoinStop.Why.LATE;
            end(JoinStop.of(why), JoinWords.CANCELLED);
        } else if (right != null) others();
        else {
            if (!JoinWords.TAKEN.equals(code)) refusals.add(code == null ? JoinWords.UNAVAILABLE : code);
            if (one.by == By.NEAR && JoinWords.FULL.equals(code)) passing.add(one.device.pub);
            lost(one.device.pub, one.by, code);
            look();
        }
    }

    /** A request that ended with its connection, not by a word about it: a later search may ask that device anew. */
    private void lost(String pub, By by, String code) {
        if (code == null || code.equals(JoinWords.UNAVAILABLE)) ways.get(by).remove(pub);
        Session session = asked.get(pub);
        if (session == null) return;
        if (JoinWords.TAKEN.equals(code)) session.moved.add(by);
        if (--session.active > 0) return; // still held by another way, or waiting to hear from it
        // A handover is no refusal. Once neither way carries this request, either may find the same device again.
        for (By previous : session.moved) ways.get(previous).remove(pub);
        asked.remove(pub); // a new session, because that device takes no request twice
    }

    /** A typed number: whether the digits show by now, or may not stand any more. */
    private void typed() {
        if (to.code != null || over || right != null || (!showing && atServer > 0)) return;
        Set<String> held = new HashSet<>();
        for (One one : ones) held.add(one.device.pub);
        if (held.containsAll(passing)) { if (!held.isEmpty() && answered()) show(); }
        else if (showing || (complete && asking == 0)) end(why(), JoinWords.CANCELLED);
    }

    /** Whether somebody is left who could prove anything. */
    private void look() {
        if (!inTime()) return;
        typed();
        if (over || right != null || !complete || asking > 0 || !ones.isEmpty()) return;
        end(why(), JoinWords.CANCELLED);
    }

    private JoinStop why() {
        if (said(JoinWords.BLOCKED, JoinWords.RATE_LIMITED)) return JoinStop.until(JoinStop.Why.BUSY, clock.getAsLong() + (wait > 0 ? wait : 60) * 1_000);
        return JoinStop.of(said(JoinWords.FULL, JoinWords.SAME_ADDRESS) ? JoinStop.Why.FULL
            : said(JoinWords.OLD_APP, JoinWords.UPDATE_REQUIRED) ? JoinStop.Why.OLD_APP
            : said(JoinWords.TIMEOUT, JoinWords.NO_MATCH) ? JoinStop.Why.LATE
            : to.code != null && !refusals.isEmpty() ? JoinStop.Why.SCAN : JoinStop.Why.NOBODY);
    }

    private boolean said(String... codes) {
        for (String code : codes) if (refusals.contains(code)) return true;
        return false;
    }

    // ------------------------------------------------------------------ the end

    void end(JoinStop stop, String code) { if (finish(code)) outcome.stopped(stop); }

    /** False: it was over before. */
    private boolean finish(String code) {
        if (over) return false;
        over = true;
        timers.clear(timer);
        if (request != null) request.close();
        // One right proof and none wrong: the count is taken back, whatever became of it.
        if (counted && right != null && !wrong && to.code == null) tries.right(to.number);
        List<One> all = new ArrayList<>(ones);
        ones.clear();
        for (One one : all) one.talk.end(code);
        return true;
    }
}
