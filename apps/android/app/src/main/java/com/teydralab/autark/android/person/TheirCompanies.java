// The companies on this person's other devices, and "Add to this device" on this phone (the desktop's runtime/person/companies: exchange.ts,
// start.ts, answers.ts). One of these for the service's whole life: a tap goes on when the lines begin anew.
// - Every line begins with a snapshot from both sides. This phone says that it has none to give: a company that lives on it is not handed over
//   from here yet. A PC that said nothing after OLDER_MS has an Autark that does not know this.
// - What a device says counts for itself alone: its rows, its pictures, what it gave away. The first nonce of a line holds for that line.
// - Rows stay while their device is offline, and go with the device.
// - Beside its companies a device says who the person is (Profile). Their picture is asked for like those of the companies, and first.
// - The press comes from this phone's own screen. A tap that a killed app left goes on at the next start while its time runs.
// Owns: those rows for the page, and the taps. Never: a line's rules (Line), whom to ask (LoadTap), the companies on this phone (Host).
package com.teydralab.autark.android.person;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;

final class TheirCompanies {
    static final long TELL_MS = 2_000, OLDER_MS = 8_000, PICTURES_MS = 15_000, GOING_MS = 20_000;
    static final int MAX_PICTURES = 8, KEPT_PICTURES = 120;
    private static final Set<String> ANSWERS = new HashSet<>(Arrays.asList("wait", "no", "loaded"));

    /** The lines of this phone while it speaks. */
    interface Lines {
        String root();
        String me();
        /** The other devices that are in the list. */
        Collection<String> others();
        /** What stands to it now, or null. A new line is another object. */
        Object line(String peer);
        boolean say(Object line, Map<String, Object> message);
        void close(String peer);
        /** As the devices are called, "" without a name. */
        String name(String peer);
        String sign(byte[] text);
    }

    /** The companies on this phone itself. */
    interface Here {
        Collection<String> held();
        String name();
        /** `stored` hears the company's id here, or null when the grant is not one for this key, or it could not be kept. */
        void store(Object grant, String company, byte[] seed, String ref, Consumer<String> stored);
        void changed();
        /** Who the person is, as another device says. `picture`: the one of its digest, or null. True: that picture is wanted. */
        default boolean person(Profile said, String picture) { return false; }
    }

    private static final class Talk {
        final Object line;
        final long since;
        boolean told;
        /** The nonce it said, and the pictures it was asked for on this line. */
        String theirs, pictures;
        final Set<String> asked = new HashSet<>();
        /** Whose picture is still wanted here. */
        Profile person;
        Talk(Object line, long since) { this.line = line; this.since = since; }
    }

    private static final class Wait {
        final MyIdService.Answer answer;
        Object timer;
        Wait(MyIdService.Answer answer) { this.answer = answer; }
    }

    private final LoadBook book;
    private final Here here;
    private final Timers timers;
    private final LongSupplier clock;
    private final Map<String, Talk> talks = new HashMap<>();
    /** "New company" on one of the person's PCs. */
    final NewCompany made;
    private final Map<String, LoadTap> taps = new HashMap<>();
    /** How a tap ended that nobody waited for in that moment: the page asks again. */
    private final Map<String, Map<String, Object>> ends = new LinkedHashMap<>();
    private final Map<String, List<Wait>> waits = new HashMap<>();
    private Lines lines;
    private boolean resumed;

    TheirCompanies(LoadBook book, Here here, Timers timers, LongSupplier clock) { this.book = book; this.here = here; this.timers = timers; this.clock = clock; made = new NewCompany(book, new Making(), timers, clock); }

    /** The phone speaks now, or it is silent (null). Its taps wait for the next lines. */
    void lines(Lines lines) {
        this.lines = lines;
        if (lines == null) talks.clear();
        look();
    }

    /** This phone is in no list any more. */
    void end() {
        lines = null;
        talks.clear();
        for (LoadTap tap : taps.values()) tap.stop();
        List<String> open = new ArrayList<>(waits.keySet());
        taps.clear();
        ends.clear();
        for (String company : open) answer(company, Json.map("failed", true));
        book.end();
        made.end();
    }

    /** A line came or went, or the list is another one. */
    void look() {
        if (lines == null) return;
        book.of(lines.root(), lines.me());
        Collection<String> others = lines.others();
        boolean gone = book.only(others);
        talks.keySet().retainAll(others);
        for (String peer : others) {
            Object line = lines.line(peer);
            Talk talk = talks.get(peer);
            if (line == null) { talks.remove(peer); continue; }
            if (talk != null && talk.line == line) continue;
            Talk next = new Talk(line, clock.getAsLong());
            talks.put(peer, next);
            timers.set(() -> tell(peer, next), TELL_MS);
            timers.set(() -> { if (talks.get(peer) == next && next.theirs == null) here.changed(); }, OLDER_MS + 100);
        }
        if (!resumed) { resumed = true; resume(); made.resume(); }
        for (LoadTap tap : new ArrayList<>(taps.values())) tap.step();
        made.step();
        if (gone) here.changed();
    }

    private void resume() {
        long now = clock.getAsLong();
        for (LoadBook.Tap tap : new ArrayList<>(book.taps.values())) {
            if (!tap.open) continue;
            if (tap.at > now || now - tap.at >= LoadTap.TAP_MS || here.held().contains(tap.company)) { tap.open = false; continue; }
            taps.put(tap.company, new LoadTap(tap, new Round(), timers, clock));
        }
    }

    private void tell(String peer, Talk talk) {
        if (lines == null || talks.get(peer) != talk || talk.told) return;
        talk.told = say(peer, "companies", Json.map("n", Crypto.b64url(Crypto.random(16)), "rows", new ArrayList<>(), "loads", new ArrayList<>()));
    }

    private boolean say(String peer, String kind, Object body) {
        Talk talk = talks.get(peer);
        try { return lines != null && talk != null && lines.line(peer) == talk.line && lines.say(talk.line, Json.map("t", kind, "v", 1, "b", body)); }
        catch (RuntimeException notNow) { return false; } // the record cannot be read at the moment
    }

    /** Something else than the list came on a line to a device that is trusted now. */
    void hears(String peer, Object line, Map<?, ?> said) {
        if (lines == null) return;
        if (talks.get(peer) == null || talks.get(peer).line != line) look();
        Talk talk = talks.get(peer);
        if (talk == null || talk.line != line) return;
        Object kind = said.get("t"), id = said.get("id"), body = said.get("b");
        if ("answer".equals(kind)) { if (id != null && id.equals(talk.pictures)) pictures(peer, talk, body); else made.hears(peer, id, said); return; }
        if (id instanceof String) { // a question. This phone has no answer to any yet
            if (((String) id).length() <= 64) lines.say(line, Json.map("t", "answer", "v", 1, "id", id, "no", "unknown"));
            return;
        }
        if ("companies".equals(kind)) companies(peer, talk, body);
        else if (ANSWERS.contains(kind) && body instanceof Map && ((Map<?, ?>) body).get("id") instanceof String)
            for (LoadTap tap : new ArrayList<>(taps.values())) if (tap.hears(peer, (String) kind, (Map<?, ?>) body)) return;
    }

    private void companies(String peer, Talk talk, Object body) {
        LoadBook.Said said = LoadBook.Said.of(body);
        if (said == null || talk.theirs != null && !talk.theirs.equals(said.n)) return;
        talk.theirs = said.n;
        book.rows.put(peer, said.rows);
        List<Map<String, Object>> given = LoadBook.givenBy(peer, said.loads, clock.getAsLong());
        if (given.isEmpty()) book.given.remove(peer); else book.given.put(peer, given);
        book.write();
        talk.asked.clear();
        talk.person = said.profile != null && here.person(said.profile, book.pictures.get(said.profile.digest)) ? said.profile : null;
        ask(peer, talk);
        for (LoadTap tap : new ArrayList<>(taps.values())) tap.step();
        made.step();
        here.changed();
    }

    /** The pictures this phone does not have, MAX_PICTURES at a time, each one once per snapshot. */
    private void ask(String peer, Talk talk) {
        if (talk.pictures != null) return;
        List<Object> digests = new ArrayList<>();
        if (talk.person != null && talk.asked.add(talk.person.digest)) digests.add(talk.person.digest);
        for (LoadBook.Row row : book.rows.getOrDefault(peer, Collections.emptyList()))
            if (row.digest != null && digests.size() < MAX_PICTURES && !book.pictures.containsKey(row.digest) && talk.asked.add(row.digest)) digests.add(row.digest);
        if (digests.isEmpty()) return;
        String id = Crypto.b64url(Crypto.random(16));
        if (lines == null || !lines.say(talk.line, Json.map("t", "pictures", "v", 1, "id", id, "b", Json.map("digests", digests)))) return;
        talk.pictures = id;
        timers.set(() -> { if (id.equals(talk.pictures)) { talk.pictures = null; if (talks.get(peer) == talk) ask(peer, talk); } }, PICTURES_MS);
    }

    private void pictures(String peer, Talk talk, Object body) {
        talk.pictures = null;
        boolean news = false;
        if (body instanceof Map) for (Map.Entry<?, ?> one : ((Map<?, ?>) body).entrySet()) {
            if (!talk.asked.contains(one.getKey()) || !LoadBook.picture((String) one.getKey(), one.getValue())) continue;
            if (book.pictures.size() >= KEPT_PICTURES) book.pictures.remove(book.pictures.keySet().iterator().next());
            book.pictures.put((String) one.getKey(), (String) one.getValue());
            news = true;
        }
        String face = talk.person == null ? null : book.pictures.get(talk.person.digest);
        if (face != null) { here.person(talk.person, face); talk.person = null; }
        ask(peer, talk);
        if (news) here.changed();
    }

    // what the page asks

    private String name(String peer) { String name = lines.name(peer); return name == null || name.trim().isEmpty() ? "Another device" : name; }

    private List<LoadTap.Holder> holders(String company) {
        List<LoadTap.Holder> all = new ArrayList<>(), off = new ArrayList<>();
        if (lines == null) return all;
        for (String peer : lines.others()) for (LoadBook.Row row : book.rows.getOrDefault(peer, Collections.emptyList())) {
            if (!row.here || !row.key.equals(company)) continue;
            boolean online = talks.containsKey(peer);
            (online ? all : off).add(new LoadTap.Holder(peer, name(peer), online));
        }
        all.addAll(off);
        return all;
    }

    /** {rows, older, loads}: what is on the other devices and not on this phone, online ones first. */
    Map<String, Object> companies() {
        List<Object> rows = new ArrayList<>(), older = new ArrayList<>(), loads = new ArrayList<>();
        if (lines != null) {
            Set<String> companies = new LinkedHashSet<>(), held = new HashSet<>(here.held());
            Collection<String> others = lines.others();
            for (boolean online : new boolean[] { true, false }) for (String peer : others) if (talks.containsKey(peer) == online)
                for (LoadBook.Row row : book.rows.getOrDefault(peer, Collections.emptyList())) if (row.here && !held.contains(row.key)) companies.add(row.key);
            for (String company : companies) rows.add(row(company));
            long now = clock.getAsLong();
            for (String peer : others) {
                Talk talk = talks.get(peer);
                if (talk != null && talk.theirs == null && now - talk.since >= OLDER_MS) older.add(name(peer));
                loads.addAll(book.given.getOrDefault(peer, Collections.emptyList()));
            }
        }
        return Json.map("rows", rows, "older", older, "loads", loads);
    }

    private Map<String, Object> row(String company) {
        List<LoadTap.Holder> holders = holders(company);
        LoadTap.Holder first = holders.get(0);
        String called = null, icon = null;
        boolean shifted = false;
        for (LoadTap.Holder holder : holders) for (LoadBook.Row row : book.rows.get(holder.key)) if (row.key.equals(company)) {
            shifted |= row.shifted;
            if (called == null) called = row.name;
            if (icon == null && row.digest != null) icon = book.pictures.get(row.digest);
        }
        Map<String, Object> out = Json.map("key", company, "name", called, "on", first.name);
        if (shifted) out.put("shifted", true);
        if (icon != null) out.put("icon", icon);
        if (!first.online) out.put("off", true);
        List<Object> also = new ArrayList<>();
        for (LoadTap.Holder holder : holders.subList(1, holders.size())) also.add(holder.name);
        if (!also.isEmpty()) out.put("also", also);
        LoadTap tap = taps.get(company);
        if (tap != null && !tap.over) out.put("adding", Math.max(0, clock.getAsLong() - tap.tap.at));
        return out;
    }

    /** The person pressed "Add to this device". A second press joins the first. */
    void load(String company, MyIdService.Answer answer) {
        LoadTap running = taps.get(company);
        if (running != null && !running.over) { wait(company, answer); return; }
        List<LoadTap.Holder> holders = holders(company);
        if (holders.isEmpty() || here.held().contains(company)) { answer.no(new PersonError("unavailable", "This company could not be added now. Try again in a moment.")); return; }
        ends.remove(company);
        LoadBook.Tap tap = running != null ? running.tap : book.taps.get(company);
        if (tap == null) LoadTap.fresh(tap = new LoadBook.Tap(company, Objects.requireNonNull((String) row(company).get("name"))));
        tap.at = clock.getAsLong();
        tap.open = true;
        book.put(tap);
        wait(company, answer);
        if (running == null) taps.put(company, running = new LoadTap(tap, new Round(), timers, clock));
        running.again();
        here.changed();
    }

    /** The end of a tap that `load` answered {going}. */
    void loading(String company, MyIdService.Answer answer) {
        Map<String, Object> end = ends.remove(company);
        LoadTap tap = taps.get(company);
        if (end != null) say(answer, end);
        else if (tap == null || tap.over) say(answer, Json.map("failed", true));
        else wait(company, answer);
    }

    private void wait(String company, MyIdService.Answer answer) {
        Wait one = new Wait(answer);
        waits.computeIfAbsent(company, key -> new ArrayList<>()).add(one);
        one.timer = timers.set(() -> {
            List<Wait> all = waits.get(company);
            if (all != null && all.remove(one)) { if (all.isEmpty()) waits.remove(company); one.answer.is(Json.map("going", true)); }
        }, GOING_MS);
    }

    private void answer(String company, Map<String, Object> result) {
        List<Wait> all = waits.remove(company);
        if (all == null) { ends.put(company, result); return; }
        for (Wait one : all) { timers.clear(one.timer); say(one.answer, result); }
    }

    private static void say(MyIdService.Answer answer, Map<String, Object> result) {
        if (result.containsKey("failed")) answer.no(new PersonError("unavailable", "This company could not be added now. Try again in a moment.")); else answer.is(result);
    }

    private final class Making implements NewCompany.Around {
        @Override public Collection<String> others() { return lines == null ? Collections.emptyList() : lines.others(); }
        @Override public List<String> online() { List<String> all = new ArrayList<>(others()); all.retainAll(talks.keySet()); return all; }
        @Override public String name(String peer) { return lines == null ? "Your PC" : TheirCompanies.this.name(peer); }
        @Override public boolean ask(String peer, String id, Map<String, Object> body) {
            Talk talk = talks.get(peer);
            try { return lines != null && talk != null && lines.line(peer) == talk.line && lines.say(talk.line, Json.map("t", "create", "v", 1, "id", id, "b", body)); }
            catch (RuntimeException notNow) { return false; } // the record cannot be read at the moment
        }
        @Override public boolean offered(String key) { return !holders(key).isEmpty(); }
        @Override public boolean held(String key) { return here.held().contains(key); }
        @Override public void load(String key, MyIdService.Answer answer) { TheirCompanies.this.load(key, answer); }
        @Override public void loading(String key, MyIdService.Answer answer) { TheirCompanies.this.loading(key, answer); }
    }

    private final class Round implements LoadTap.Around {
        @Override public boolean speaks() { return lines != null; }
        @Override public List<LoadTap.Holder> holders(String company) { return TheirCompanies.this.holders(company); }
        @Override public String theirs(String peer) {
            Talk talk = talks.get(peer);
            return lines == null || talk == null || lines.line(peer) != talk.line ? null : talk.theirs;
        }
        @Override public boolean say(String peer, String kind, Object body) { return TheirCompanies.this.say(peer, kind, body); }
        @Override public void close(String peer) { talks.remove(peer); if (lines != null) lines.close(peer); }
        @Override public Map<String, Object> ask(LoadBook.Tap tap, String holder, String n, String id) {
            return Load.ask(tap.company, holder, lines.me(), tap.seed, tap.ref, n, id, Load.name(here.name()), lines::sign);
        }
        @Override public void keep(LoadBook.Tap tap) { book.put(tap); }
        @Override public void store(Object grant, String company, byte[] seed, String ref, Consumer<String> stored) { here.store(grant, company, seed, ref, stored); }
        @Override public void over(LoadTap tap, Map<String, Object> result) {
            tap.tap.open = false;
            if (result.containsKey("ok")) { taps.remove(tap.tap.company); book.taps.remove(tap.tap.company); }
            book.write();
            answer(tap.tap.company, result);
            here.changed();
        }
    }
}
