// What this phone keeps of its person's other devices beside their list: the companies each one told, the companies each one gave away, and
// the taps "Add to this device" that are not at their end, as the desktop's runtime/person/companies/book.ts and loads.ts.
// - It belongs to one list and one key of this phone. With another one it begins empty.
// - A tap keeps its own key for the company, sealed. Without it a second try would be a second device to the PC that gives.
// - The file decides nothing: one that is gone or cannot be read costs rows until the devices are heard again.
// - Also the one wish for a new company on a PC (NewCompany), until that company is here.
// Owns: that file and the form of a row, a picture and a notice. Never: who is in the list, when to ask, the page.
package com.teydralab.autark.android.person;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;

final class LoadBook {
    static final String FILE = "companies";
    static final String NEXT = "companies.new";
    static final int MAX_ROWS = 60, MAX_LOADS = 50, MAX_TAPS = 20, MAX_BYTES = 64 * 1024;
    static final String KEY = "[A-Za-z0-9_-]{43}", SHORT = "[A-Za-z0-9_-]{22}";
    private static final long DAYS_90 = 90L * 86_400_000;

    /** A company on another device. `digest`: of its picture, or null. */
    static final class Row {
        final String key, name, digest;
        final boolean here, shifted;
        Row(String key, String name, String digest, boolean here, boolean shifted) { this.shifted = shifted; this.key = key; this.name = name; this.digest = digest; this.here = here; }

        static Row of(Object value) {
            if (!(value instanceof Map)) return null;
            Map<?, ?> row = (Map<?, ?>) value;
            Object key = row.get("key"), name = row.get("name"), digest = row.get("digest"), state = row.get("state");
            boolean fits = is(key, KEY) && label(name) && (digest == null || is(digest, "[a-f0-9]{64}")) && ("here".equals(state) || "loading".equals(state));
            boolean shifted = Boolean.TRUE.equals(row.get("shifted"));
            if (row.containsKey("shifted") && !shifted) return null;
            return fits ? new Row((String) key, ((String) name).trim(), (String) digest, "here".equals(state), shifted) : null;
        }

        Map<String, Object> map() {
            Map<String, Object> row = Json.map("key", key, "name", name, "state", here ? "here" : "loading");
            if (shifted) row.put("shifted", true);
            if (digest != null) row.put("digest", digest);
            return row;
        }
    }

    /** One press for one company. The key is the phone's own for that company; `holder` is whom it was told to, or null. */
    static final class Tap {
        final String company, name;
        byte[] seed;
        String ref, holder;
        /** The asks with this key that `holder` gave no answer to. The file keeps only whether there is one. */
        int unanswered;
        /** When it was pressed, and whether that press still runs. */
        long at;
        boolean open;
        Tap(String company, String name) { this.company = company; this.name = name; }
    }

    /** A company one of the person's PCs is to make. `id` stands for it there: asked again with it, no second one is made. */
    static final class Wish {
        final String id, name;
        /** Who was asked, and the company's key once it is made; else null. */
        String holder, key;
        long at;
        boolean open;
        Wish(String id, String name) { this.id = id; this.name = name; }
    }

    /** What another device said it has: its nonce for this line, its companies, what it gave, and the person (or null). Null: not in form, and all
     *  of it falls. */
    static final class Said {
        final String n;
        final List<Row> rows;
        final Object loads;
        final Profile profile;
        private Said(String n, List<Row> rows, Object loads, Profile profile) { this.n = n; this.rows = rows; this.loads = loads; this.profile = profile; }

        static Said of(Object value) {
            if (!(value instanceof Map)) return null;
            Map<?, ?> said = (Map<?, ?>) value;
            if (!is(said.get("n"), SHORT) || Json.write(value).getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) return null;
            List<Row> rows = rowsOf(said.get("rows"));
            return rows == null ? null : new Said((String) said.get("n"), rows, said.get("loads"), Profile.of(said.get("profile")));
        }
    }

    private final Disk disk;
    private final Seal seal;
    private String root = "", me = "";
    private boolean read;
    final Map<String, List<Row>> rows = new LinkedHashMap<>();
    final Map<String, List<Map<String, Object>>> given = new LinkedHashMap<>();
    final Map<String, Tap> taps = new LinkedHashMap<>();
    Wish wish;
    /** By digest. Only while the app runs: the devices tell them again. */
    final Map<String, String> pictures = new LinkedHashMap<>();

    LoadBook(Disk disk, Seal seal) { this.disk = disk; this.seal = seal; }

    static boolean is(Object value, String form) { return value instanceof String && ((String) value).matches(form); }
    static boolean label(Object value) { return value instanceof String && ((String) value).length() <= 80 && !((String) value).trim().isEmpty(); }

    static boolean picture(String digest, Object value) {
        return value instanceof String && ((String) value).length() <= 48_000 && ((String) value).matches("data:image/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+") &&
            Crypto.hex(Crypto.sha256(Crypto.utf8((String) value))).equals(digest);
    }

    private static List<Row> rowsOf(Object value) {
        if (!(value instanceof List) || ((List<?>) value).size() > MAX_ROWS) return null;
        List<Row> rows = new ArrayList<>();
        Set<String> keys = new HashSet<>();
        for (Object one : (List<?>) value) {
            Row row = Row.of(one);
            if (row == null || !keys.add(row.key)) return null;
            rows.add(row);
        }
        return rows;
    }

    /** What `from` gave to a device, only what it says about itself. `now` 0: as it stands in the file. */
    static List<Map<String, Object>> givenBy(String from, Object value, long now) {
        List<Map<String, Object>> loads = new ArrayList<>();
        if (!(value instanceof List)) return loads;
        for (Object one : (List<?>) value) {
            if (loads.size() == MAX_LOADS) break;
            if (!(one instanceof Map)) continue;
            Map<?, ?> load = (Map<?, ?>) one;
            Object at = load.get("at"), silent = load.get("silent"), agent = load.get("agent"), person = load.get("person");
            if (!from.equals(load.get("holder")) || !is(load.get("id"), SHORT) || !is(load.get("key"), SHORT) || !is(person, KEY) || from.equals(person)) continue;
            if (!(at instanceof Number) || ((Number) at).longValue() < now - DAYS_90 || !(silent instanceof List) || ((List<?>) silent).size() > MAX_ROWS) continue;
            boolean fits = label(load.get("company")) && label(load.get("name")) && label(load.get("on")) && (agent == null || label(agent));
            for (Object name : (List<?>) silent) fits &= label(name);
            if (!fits) continue;
            Map<String, Object> row = Json.map("id", load.get("id"), "holder", from, "person", person, "at", now == 0 ? at : Math.min(((Number) at).longValue(), now), "key", load.get("key"),
                "company", load.get("company"), "name", load.get("name"), "on", load.get("on"), "silent", new ArrayList<>((List<?>) silent));
            if (agent != null) row.put("agent", agent);
            if (Boolean.TRUE.equals(load.get("unconfirmed"))) row.put("unconfirmed", true);
            loads.add(row);
        }
        return loads;
    }

    /** The book of this list and this phone's key; everything of another one goes. */
    void of(String root, String me) {
        if (!read) { read(); read = true; }
        if (this.root.equals(root) && this.me.equals(me)) return;
        boolean kept = !(rows.isEmpty() && given.isEmpty() && taps.isEmpty() && wish == null);
        clear();
        this.root = root;
        this.me = me;
        if (kept) write();
    }

    /** This phone is in no list any more. */
    void end() {
        if (!read) { read(); read = true; }
        if (this.root.isEmpty() && rows.isEmpty() && given.isEmpty() && taps.isEmpty() && wish == null) return;
        clear();
        root = me = "";
        try { disk.delete(FILE); } catch (Exception later) { write(); }
    }

    private void clear() { rows.clear(); given.clear(); taps.clear(); pictures.clear(); wish = null; }

    /** Only devices that are in the list stay. True: something went. */
    boolean only(Collection<String> devices) {
        boolean gone = rows.keySet().retainAll(devices) | given.keySet().retainAll(devices);
        if (gone) write();
        return gone;
    }

    void put(Tap tap) {
        taps.remove(tap.company);
        taps.put(tap.company, tap);
        for (String oldest : new ArrayList<>(taps.keySet())) if (taps.size() > MAX_TAPS && !taps.get(oldest).open) taps.remove(oldest);
        write();
    }

    void wish(Wish wish) { this.wish = wish; write(); }

    /** A disk that takes nothing costs the rows after the next start, nothing now. */
    void write() {
        try {
            Map<String, Object> told = new LinkedHashMap<>(), all = Json.map("v", 1, "root", root, "me", me);
            for (Map.Entry<String, List<Row>> one : rows.entrySet()) {
                List<Object> list = new ArrayList<>();
                for (Row row : one.getValue()) list.add(row.map());
                told.put(one.getKey(), list);
            }
            List<Object> open = new ArrayList<>();
            for (Tap tap : taps.values()) {
                Map<String, Object> row = Json.map("company", tap.company, "name", tap.name, "ref", tap.ref, "at", tap.at, "open", tap.open, "unanswered", tap.unanswered > 0, "seed", Crypto.b64url(seal.seal(tap.seed)));
                if (tap.holder != null) row.put("holder", tap.holder);
                open.add(row);
            }
            all.put("rows", told);
            all.put("given", given);
            all.put("taps", open);
            if (wish != null) all.put("wish", Json.map("id", wish.id, "name", wish.name, "holder", wish.holder, "key", wish.key, "at", wish.at, "open", wish.open));
            disk.write(NEXT, Crypto.utf8(Json.write(all)));
            disk.move(NEXT, FILE);
        } catch (Exception notNow) { /* the next change writes it all again */ }
    }

    private void read() {
        Map<String, Object> all;
        try {
            byte[] bytes = disk.read(FILE);
            if (bytes == null) return;
            all = Json.object(new String(bytes, StandardCharsets.UTF_8));
        } catch (Exception unread) { return; }
        if (!(all.get("root") instanceof String) || !(all.get("me") instanceof String)) return;
        root = (String) all.get("root");
        me = (String) all.get("me");
        if (all.get("rows") instanceof Map) for (Map.Entry<?, ?> one : ((Map<?, ?>) all.get("rows")).entrySet()) {
            List<Row> list = rowsOf(one.getValue());
            if (list != null && is(one.getKey(), KEY)) rows.put((String) one.getKey(), list);
        }
        if (all.get("given") instanceof Map) for (Map.Entry<?, ?> one : ((Map<?, ?>) all.get("given")).entrySet())
            if (is(one.getKey(), KEY)) given.put((String) one.getKey(), givenBy((String) one.getKey(), one.getValue(), 0));
        Map<?, ?> made = all.get("wish") instanceof Map ? (Map<?, ?>) all.get("wish") : Collections.emptyMap();
        if (is(made.get("id"), SHORT) && label(made.get("name")) && made.get("at") instanceof Number) {
            wish = new Wish((String) made.get("id"), (String) made.get("name"));
            wish.holder = is(made.get("holder"), KEY) ? (String) made.get("holder") : null;
            wish.key = is(made.get("key"), KEY) ? (String) made.get("key") : null;
            wish.at = ((Number) made.get("at")).longValue();
            wish.open = Boolean.TRUE.equals(made.get("open"));
        }
        for (Object one : all.get("taps") instanceof List ? (List<?>) all.get("taps") : Collections.emptyList()) {
            Map<?, ?> row = one instanceof Map ? (Map<?, ?>) one : Collections.emptyMap();
            if (!is(row.get("company"), KEY) || !label(row.get("name")) || !(row.get("ref") instanceof String) || !(row.get("at") instanceof Number) || !(row.get("seed") instanceof String)) continue;
            Tap tap = new Tap((String) row.get("company"), (String) row.get("name"));
            try { tap.seed = seal.open(Crypto.fromB64url((String) row.get("seed"))); } catch (Exception shut) { continue; } // without its key it is a new tap
            tap.ref = (String) row.get("ref");
            tap.holder = is(row.get("holder"), KEY) ? (String) row.get("holder") : null;
            tap.unanswered = tap.holder != null && !Boolean.FALSE.equals(row.get("unanswered")) ? 1 : 0; // a file from before this word does not know
            tap.at = ((Number) row.get("at")).longValue();
            tap.open = Boolean.TRUE.equals(row.get("open"));
            taps.put(tap.company, tap);
        }
    }
}
