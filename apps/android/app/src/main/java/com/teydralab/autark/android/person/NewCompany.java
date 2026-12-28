// "New company" on a phone that hosts none itself: one of this person's own PCs makes it (the desktop's runtime/remote/asked-company.ts),
// then "Add to this device" brings it here.
// - One wish at a time, kept before anybody hears of it. Its id is the company's: the same ask again, also after a killed app or a broken
//   line, finds the company that was made and makes no second one. So a PC that was asked stays the one that is asked, while it is in the list.
// - Any device of the list is asked in turn; one that cannot make a company (a phone, an older Autark) says so, and the next one is asked.
// Owns: that wish, whom it is told to and when. Never: which devices are the person's (the list), how a company comes over (LoadTap).
package com.teydralab.autark.android.person;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.LongSupplier;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;

final class NewCompany {
    /** An ask without an answer; the pause before the next; how long a device that is away is waited for; the longest a press runs. */
    static final long ASK_MS = 15_000, AGAIN_MS = 2_000, REACH_MS = 20_000, QUIET_MS = 60_000, MAKE_MS = 7 * 60_000;
    static final String NOBODY = "Your PC cannot be reached. Turn it on, open Autark there and try again.";
    static final String OLDER = "No PC of yours that can create it answered. Turn on your PC, update Autark there and try again.";

    interface Around {
        /** The other devices in the list, and those a line stands to now. */
        Collection<String> others();
        List<String> online();
        String name(String peer);
        boolean ask(String peer, String id, Map<String, Object> body);
        /** Whether another device says it has this company, and whether it is on this phone. */
        boolean offered(String key);
        boolean held(String key);
        void load(String key, MyIdService.Answer answer);
        void loading(String key, MyIdService.Answer answer);
    }

    private static final class Wait {
        final MyIdService.Answer answer;
        Object timer;
        Wait(MyIdService.Answer answer) { this.answer = answer; }
    }

    private final LoadBook book;
    private final Around around;
    private final Timers timers;
    private final LongSupplier clock;
    /** Who said that it makes none, since the press. */
    private final Set<String> cannot = new HashSet<>();
    private final List<Wait> waits = new ArrayList<>();
    /** The wish that runs; the book's own while it does. */
    private LoadBook.Wish now;
    private boolean loading;
    private String asked, askedOf;
    private long heard;
    private Object timer;
    /** An end nobody waited for in that moment. */
    private Object end;

    NewCompany(LoadBook book, Around around, Timers timers, LongSupplier clock) { this.book = book; this.around = around; this.timers = timers; this.clock = clock; }

    /** The person pressed "Create". The same name again joins what runs, or goes on with what did not come to its end. */
    void make(String called, MyIdService.Answer answer) {
        String name = called.trim();
        if (!LoadBook.label(name)) { answer.no(new PersonError("unavailable", "Enter a company name.")); return; }
        if (now != null) {
            if (now.name.equals(name)) wait(answer);
            else answer.no(new PersonError("unavailable", now.name + " is still being created. Wait for it, then create the next one."));
            return;
        }
        LoadBook.Wish wish = book.wish;
        if (wish == null || !wish.name.equals(name) || wish.key != null && around.held(wish.key)) wish = new LoadBook.Wish(fresh(), name);
        wish.at = clock.getAsLong();
        wish.open = true;
        book.wish(wish);
        end = null;
        wait(answer);
        run(wish);
    }

    /** What became of the press, at once: {going, name} while it runs, its end when nobody heard it, {idle} without one. */
    void making(MyIdService.Answer answer) {
        if (now != null) answer.is(Json.map("going", true, "name", now.name));
        else if (end != null) { Object was = end; end = null; say(answer, was); }
        else answer.is(Json.map("idle", true));
    }

    /** After a killed app: a press goes on while its time runs. */
    void resume() {
        LoadBook.Wish wish = book.wish;
        long at = clock.getAsLong();
        if (now != null || wish == null || !wish.open) return;
        if (wish.at > at || at - wish.at >= MAKE_MS) { wish.open = false; return; }
        run(wish);
    }

    private void run(LoadBook.Wish wish) {
        now = wish;
        heard = clock.getAsLong();
        cannot.clear();
        loading = false;
        asked = null;
        step();
    }

    /** A line, a list or what another device has is new. */
    void step() {
        if (now == null) return;
        if (book.wish != now) { over("This phone is in another My ID now."); return; }
        long at = clock.getAsLong();
        if (loading || asked != null) return;
        if (at - now.at >= MAKE_MS) {
            now.key = null; // asked again it says the same one, or that it was removed since
            over(now.holder == null ? NOBODY : around.name(now.holder) + " has not finished it yet. Try again in a moment.");
            return;
        }
        if (now.key != null) {
            if (around.held(now.key)) { over(now.name + " is on this phone now."); return; }
            if (!around.offered(now.key)) {
                if (around.online().contains(now.holder)) heard = at;
                if (at - heard >= QUIET_MS) over(around.name(now.holder) + " cannot be reached. Turn it on and try again.");
                else again(AGAIN_MS);
                return;
            }
            loading = true;
            LoadBook.Wish wish = now;
            around.load(wish.key, new Loaded(wish));
            return;
        }
        if (now.holder != null && !around.others().contains(now.holder)) now.holder = null; // the person took it out: it is not asked again
        List<String> online = around.online();
        String peer = now.holder;
        if (peer == null) for (String one : online) if (!cannot.contains(one)) { peer = one; break; }
        if (peer == null || !online.contains(peer)) {
            if (at - heard < REACH_MS) again(AGAIN_MS);
            else over(peer != null ? around.name(peer) + " cannot be reached. Turn it on and try again." : cannot.isEmpty() ? NOBODY : OLDER);
            return;
        }
        if (at - heard >= QUIET_MS) { over(around.name(peer) + " did not answer. Try again."); return; }
        boolean first = now.holder == null;
        now.holder = peer;
        book.wish(now); // before it hears of it: without this a killed app could ask another PC for a second one
        String id = Crypto.b64url(Crypto.random(16));
        asked = id;
        askedOf = peer;
        set(() -> { asked = null; step(); }, ASK_MS);
        if (!around.ask(peer, id, Json.map("id", now.id, "name", now.name))) {
            asked = null;
            if (first) { now.holder = null; book.wish(now); }
            again(AGAIN_MS);
        }
    }

    /** The answer to a question of this phone; false: it was not one of these. */
    boolean hears(String peer, Object id, Map<?, ?> said) {
        if (now == null || asked == null || !asked.equals(id) || !peer.equals(askedOf)) return false;
        asked = null;
        heard = clock.getAsLong();
        Map<?, ?> body = said.get("b") instanceof Map ? (Map<?, ?>) said.get("b") : Collections.emptyMap();
        Object no = said.get("no") != null ? said.get("no") : body.get("no");
        if (LoadBook.is(body.get("key"), LoadBook.KEY)) now.key = (String) body.get("key");
        else if ("unknown".equals(no) || "refused".equals(no)) { cannot.add(peer); now.holder = null; }
        else if ("gone".equals(no)) { // it was made and removed again since: this press is for a new one
            LoadBook.Wish next = new LoadBook.Wish(fresh(), now.name);
            next.at = now.at;
            next.open = true;
            now = next;
        } else if (body.get("no") != null) { over(around.name(peer) + " could not create it. Try again."); return true; }
        else { again(AGAIN_MS); return true; } // it makes it, or cannot say at the moment
        book.wish(now);
        step();
        return true;
    }

    /** This phone is in no list any more. */
    void end() { if (now != null) over("This phone is not in your My ID any more."); end = null; }

    private final class Loaded implements MyIdService.Answer {
        final LoadBook.Wish wish;
        Loaded(LoadBook.Wish wish) { this.wish = wish; }
        @Override public void is(Map<String, Object> answer) {
            if (now != wish) return;
            if (answer.containsKey("going")) { around.loading(wish.key, this); return; }
            if (answer.containsKey("ok")) book.wish(null);
            over(answer);
        }
        @Override public void no(PersonError why) { if (now == wish) over(why); }
    }

    private void over(Object result) {
        LoadBook.Wish was = now;
        now = null;
        loading = false;
        asked = null;
        if (timer != null) timers.clear(timer);
        timer = null;
        if (book.wish == was && was != null) { was.open = false; book.wish(was); }
        List<Wait> all = new ArrayList<>(waits);
        waits.clear();
        if (all.isEmpty()) end = result;
        for (Wait one : all) { timers.clear(one.timer); say(one.answer, result); }
    }

    @SuppressWarnings("unchecked")
    private static void say(MyIdService.Answer answer, Object result) {
        if (result instanceof Map) answer.is((Map<String, Object>) result);
        else answer.no(result instanceof PersonError ? (PersonError) result : new PersonError("unavailable", (String) result));
    }

    private void wait(MyIdService.Answer answer) {
        Wait one = new Wait(answer);
        waits.add(one);
        one.timer = timers.set(() -> { if (waits.remove(one)) one.answer.is(Json.map("going", true, "name", now.name)); }, TheirCompanies.GOING_MS);
    }

    private void again(long ms) { set(this::step, ms); }
    private void set(Runnable work, long ms) { if (timer != null) timers.clear(timer); timer = timers.set(work, ms); }
    private static String fresh() { return Crypto.b64url(Crypto.random(16)); }
}
