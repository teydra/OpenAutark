// My ID as the page sees it, as the desktop's runtime/person/view.ts: the signed list with the names that stand beside it, in the shape of
// the desktop's shared/model/my-id.ts, field for field. A device whose name was never heard has none; the page says "PC" or "Phone" for it.
// What a phone answers differently: it never begins by itself, so without a record it always asks, or says which PC its My ID comes from; and no other window speaks for its key.
// Owns: the answer to myId.get and to myId.falls. Never: a decision, a change, a file.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;

public final class View {
    private static final int MAX_NEWS = 20;
    /** Why there is no number yet. */
    public static final String OFFLINE = "offline";
    public static final String SOON = "soon";

    private final Look look;
    private final Notes.Kept kept;
    private final Notes.Card card;

    /** `card`: this phone's own. */
    public View(Look look, Notes.Kept kept, Notes.Card card) { this.look = look; this.kept = kept; this.card = card; }

    /** What the person's runtime knows beside the record. */
    public static final class Now {
        /** Companies on this phone. */
        public int companies;
        /** PersonStore.Silent.SEALED or COPIED while the key does not open; null: it does, or nobody tried yet. */
        public PersonStore.Silent silent;
        /** Its key was looked at once since the start. */
        public boolean opened;
        /** OFFLINE, SOON or null. */
        public String waits;
        public Predicate<String> online = key -> false;
        /** New devices that ask to come in; null: none. */
        Desk.State asking;
        /** Too many requests came to nothing: new ones do not ring. */
        boolean quiet;
        /** Its nine digits; null: they do not count yet. */
        String number;
        /** The entry that digits typed now belong to, and the one that still waits; null: none. */
        String group, waiting;
        /** Digits are being tried. */
        boolean checking;
        /** Its request to join; null: there is none. */
        JoinRun.State joining;
        /** Where the My ID of a phone without one comes from, and the PC that has another one; null: neither (Linked). */
        Map<String, Object> from;
        String twin;
        /** The page asks that shows the digits, and where the person types those of a new device. */
        boolean digits;
    }

    /** The answer to myId.get. */
    public Map<String, Object> of(Now now) {
        Map<String, Object> answer = page(now);
        if (now.asking != null) answer.put("asking", asking(now));
        if (now.quiet) answer.put("quiet", true);
        if (now.joining != null) answer.put("joining", joining(now.joining, now.digits));
        return answer;
    }

    /** Everybody sees that somebody asks; only the page where the person types hears which entry it is. */
    private static Map<String, Object> asking(Now now) {
        Desk.State state = now.asking;
        Map<String, Object> answer = Json.map("count", state.count, "kind", state.kind, "until", state.until);
        if (now.digits && now.group != null) {
            Map<String, Object> entry = Json.map("group", now.group);
            if (now.waiting != null) entry.put("waiting", now.waiting);
            if (now.checking) entry.put("checking", true);
            answer.put("entry", entry);
        }
        if (state.digits == 4) {
            answer.put("digits", 4);
            answer.put("left", state.left);
        }
        if (state.tap != null && now.digits) { // a yes counts from the person's own screen alone
            Map<String, Object> tap = Json.map("id", state.tap);
            if (state.name != null) tap.put("name", state.name);
            answer.put("tap", tap);
        }
        if (state.scanned) answer.put("scanned", true);
        if (state.full) answer.put("full", true);
        return answer;
    }

    /** The digits go to the page that shows them alone; everybody else sees that this phone asks. */
    private static Map<String, Object> joining(JoinRun.State state, boolean digits) {
        Map<String, Object> answer = Json.map();
        if (state.scanned) answer.put("scanned", true);
        if (state.stop != null) {
            answer.put("stop", state.stop.why.word);
            if (state.stop.soon) answer.put("soon", true);
            if (state.stop.again != 0) answer.put("again", state.stop.again);
        } else if (state.proved) answer.put("proved", true);
        else if (state.digits != null) {
            if (digits) answer.put("digits", state.digits);
            answer.put("until", state.until);
            if (state.older) answer.put("older", true);
        }
        return answer;
    }

    private Map<String, Object> page(Now now) {
        String is = wordOf(now);
        if (is == null) { // its key opens in this moment
            Map<String, Object> answer = Json.map("is", "in", "waits", now.waits == null ? SOON : now.waits);
            answer.put("devices", Collections.singletonList(here("")));
            answer.put("news", Collections.emptyList());
            answer.put("companies", now.companies);
            return answer;
        }
        Map<String, Object> answer = Json.map("is", is, "companies", now.companies);
        boolean in = is.equals("in");
        boolean known = in || is.equals("left") || is.equals("out") || is.equals("finished");
        answer.put("devices", in ? devices(now.online) : Collections.emptyList());
        answer.put("news", known ? news() : Collections.emptyList());
        if (in) {
            if (now.number != null) answer.put("number", now.number);
            else if (look.root.equals(kept.number)) answer.put("number", PersonProof.numberOf(PersonProof.longOf(look.root))); // the server said yes to it, twice
            else answer.put("waits", now.waits == null ? SOON : now.waits);
            if (now.twin != null) answer.put("twin", now.twin);
        }
        if (is.equals("ask") && now.from != null) answer.put("from", now.from);
        if (is.equals("out")) {
            Taking.Notice notice = Taking.noticeFor(look.list, look.me);
            Notes.Card by = notice == null ? null : kept.cards.get(notice.removal.by);
            if (by != null) answer.put("outBy", by.name);
        }
        return answer;
    }

    /** Null: in a moment. */
    private String wordOf(Now now) {
        if (look.is == Look.Is.LOST || look.is == Look.Is.DAMAGED) return "lost";
        if (now.silent == PersonStore.Silent.SEALED) return "sealed";
        if (now.silent == PersonStore.Silent.COPIED) return "copied";
        switch (look.is) {
            case IN: return now.opened ? "in" : null;
            case LEFT: return "left";
            case OUT: return "out";
            case FINISHED: return "finished";
            case NEWER: return "newer";
            default: return "ask";
        }
    }

    private List<Object> devices(Predicate<String> online) {
        DeviceList.Standing standing = look.list.standing();
        List<List<String>> removals = new ArrayList<>();
        List<Object> gone = new ArrayList<>();
        for (Entry entry : look.list.entries) {
            if (entry.kind == Entry.Kind.REMOVE && entry.by.equals(look.me)) removals.add(kept.knows.getOrDefault(Line.entryId(entry), Collections.emptyList()));
            if (entry.kind != Entry.Kind.LEAVE || !standing.ever.contains(entry.by) || standing.in.contains(entry.by) || Whom.isTakenOut(look.list, entry.by)) continue;
            Snapshot.Seen day = look.days.get(entry.id());
            Map<String, Object> row = named(entry.by);
            row.put("left", day == null ? 0L : day.seen);
            gone.add(row);
        }
        List<Object> all = new ArrayList<>();
        all.add(here(look.me));
        for (String key : standing.in) {
            if (key.equals(look.me)) continue;
            Map<String, Object> row = named(key);
            if (online.test(key)) row.put("online", true);
            if (kept.heard.containsKey(key)) row.put("lastSeen", kept.heard.get(key));
            for (List<String> knows : removals) if (!knows.contains(key)) row.put("behind", true);
            all.add(row);
        }
        all.addAll(gone);
        return all;
    }

    private Map<String, Object> here(String key) { return Json.map("key", key, "name", card.name, "kind", card.kind, "here", true); }

    private Map<String, Object> named(String key) {
        Notes.Card other = kept.cards.get(key);
        return other == null ? Json.map("key", key) : Json.map("key", key, "name", other.name, "kind", other.kind);
    }

    private String nameOf(String key) {
        if (key.equals(look.me)) return card.name;
        Notes.Card other = kept.cards.get(key);
        return other == null ? null : other.name;
    }

    /** What happened to the list since this phone is in it, the newest first. */
    private List<Object> news() {
        List<Map<String, Object>> all = new ArrayList<>();
        for (Entry entry : look.list.entries) {
            Snapshot.Seen day = look.days.get(entry.id());
            if (day == null || day.before || entry.kind == Entry.Kind.OPEN || entry.kind == Entry.Kind.ADD && entry.key.equals(look.me)) continue;
            boolean left = entry.kind == Entry.Kind.LEAVE;
            List<String> devices = entry.kind == Entry.Kind.REMOVE ? entry.out : Collections.singletonList(left ? entry.by : entry.key);
            for (int i = 0; i < devices.size(); i++) {
                String device = nameOf(devices.get(i));
                Map<String, Object> row = Json.map("id", Line.entryId(entry) + (i == 0 ? "" : i), "at", day.seen, "what", left ? "left" : entry.kind == Entry.Kind.ADD ? "added" : "removed", "device", device == null ? "" : device);
                String by = left ? null : nameOf(entry.by);
                if (by != null) row.put("by", by);
                String agent = kept.agents.get(Line.entryId(entry));
                if (agent != null) row.put("agent", agent);
                all.add(row);
            }
        }
        all.sort((a, b) -> Long.compare((Long) b.get("at"), (Long) a.get("at"))); // those of one moment stay in the list's order
        return new ArrayList<>(all.subList(0, Math.min(all.size(), MAX_NEWS)));
    }

    /** What else goes when `key` is removed: the rows of the answer to myId.falls. */
    public List<Object> falls(String key) {
        List<Object> rows = new ArrayList<>();
        if (look.list == null) return rows;
        for (Taking.Falls fall : Taking.fallsWith(look.list, look.me, key)) {
            Map<String, Object> row = named(fall.key);
            Notes.Card by = kept.cards.get(fall.by);
            if (by != null) row.put("by", by.name);
            for (Entry entry : look.list.entries) {
                if (entry.kind != Entry.Kind.ADD || !entry.key.equals(fall.key) || !entry.by.equals(fall.by)) continue;
                Snapshot.Seen day = look.days.get(entry.id());
                if (day != null && !day.before) row.put("seen", day.seen);
                break;
            }
            rows.add(row);
        }
        return rows;
    }
}
