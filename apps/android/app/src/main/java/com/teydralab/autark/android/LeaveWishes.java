// Owns: the kept wishes to leave a company, in the companies' prefs under a key of their own – never in the company list, so
// no switcher, notice, call or question for more companies sees one. Two kinds: "Remove … from …" for all the person's
// devices (2.1.118) and, `alone`, "Delete from this phone" (23.12.2026). A wish is on the disk before a PC is asked or
// anything is deleted: the row's id, the time of the wish and the bare pairing (relay, seed, device id, PCs, membership;
// never the company's private key). While the company still stands on the list, a wish says its deletion has to finish (the
// process may have ended); once it is off the list, the wish waits for a PC (LeaveJob tells one). It ends when a PC took it,
// when every PC it knows turned this phone away AWAY_TIMES times, each at least AWAY_GAP_MS after the one before, or after
// KEEP_MS without any PC. Pairing with the same company again (Companies.add) withdraws a wish for all devices; one for this
// phone alone names only the old entry and is still told, so none stays behind. Once told, that one is how the company is
// offered here again (again()), until it is back or KEEP_MS is over.
// Never: depends on Android, connects, or changes the company list. Every read is fresh: several lists live on the same prefs.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.LeaveHeard;
import com.teydralab.autark.android.relay.Membership;
import com.teydralab.autark.android.relay.PhoneConnection;
import com.teydralab.autark.android.relay.Proofs;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;

final class LeaveWishes {
    static final String KEY = "leaving";
    static final int AWAY_TIMES = 3;
    static final long AWAY_GAP_MS = 3_600_000L;
    static final long KEEP_MS = 365L * 24 * 3_600_000;

    /** One wish: the company's row id on this phone, when the person wished it, whether a PC took it, and the way to a PC;
     *  alone: for this phone only, with the name and picture the company had here and the person's name in it (null when unknown). */
    static final class Wish {
        final String id;
        final long at;
        final boolean told, alone;
        final int owner;
        final String name, icon, person;
        final PhoneConnection.Paired paired;
        Wish(Map<String, Object> row, PhoneConnection.Paired paired) {
            this.id = Json.str(row, "id"); this.at = Json.num(row, "at", 0); this.told = Boolean.TRUE.equals(row.get("told"));
            this.owner = (int) Json.num(row, "owner", 0); // before local users, every wish belonged to slot zero
            this.alone = Boolean.TRUE.equals(row.get("alone")); this.name = Json.str(row, "name"); this.icon = Json.str(row, "icon"); this.person = Json.str(row, "person"); this.paired = paired;
        }
    }

    private static final Object LOCK = new Object(); // the screen, a try and the job each hold their own object on the same prefs
    private final Companies.Store store;

    LeaveWishes(Companies.Store store) { this.store = store; }

    /** The person wished it for company `id` and all their devices; true once it is on the disk. A record without keys or PCs has nobody to tell: true, and nothing is kept. */
    boolean keep(String id, PhoneConnection.Paired paired, long at) { return keep(id, paired, at, Json.map()); }

    /** "Delete from this phone": as keep, for this phone alone; `name`, `icon` (data URL) and `person` are what the company is offered with again. */
    boolean keepAlone(String id, PhoneConnection.Paired paired, long at, String name, String icon, String person, int owner) {
        Map<String, Object> kind = Json.map("alone", true);
        if (owner != 0) kind.put("owner", owner);
        if (name != null) kind.put("name", name);
        if (icon != null) kind.put("icon", icon);
        if (person != null) kind.put("person", person);
        return keep(id, paired, at, kind);
    }

    /** True while "Delete from this phone" is kept for `id`: nothing is left for the person to remove elsewhere. */
    boolean alone(String id) { Wish wish = find(id); return wish != null && wish.alone; }

    /** The signed goodbye a PC of company `id` is told with phone.forget; null when it is not this phone alone that goes. */
    Map<String, Object> gone(String id) {
        Wish wish = find(id);
        return wish == null || !wish.alone || wish.paired.company == null || wish.paired.deviceId.isEmpty() ? null : Proofs.gone(wish.paired, wish.at);
    }

    private boolean keep(String id, PhoneConnection.Paired paired, long at, Map<String, Object> kind) {
        if (paired == null) return true;
        String company = paired.company == null || kind.containsKey("alone") ? null : paired.company.companyPub;
        synchronized (LOCK) {
            List<Map<String, Object>> rows = rows();
            // Left on all devices: an earlier delete from this phone neither has to be told any more nor offers the company again.
            rows.removeIf(row -> id.equals(row.get("id")) || company != null && Boolean.TRUE.equals(row.get("alone")) && company.equals(map(row.get("company")).get("pub")));
            Map<String, Object> row = Json.map("id", id, "at", at, "relay", paired.relay, "seed", paired.seed, "deviceId", paired.deviceId, "pcs", parse(paired.pcsJson()));
            if (paired.company != null) row.put("company", paired.company.json());
            row.putAll(kind);
            rows.add(row);
            if (save(rows)) return true;
            rows.remove(row); // the commit changed memory before it failed
            save(rows);
            return false;
        }
    }

    /** A PC has the leave (its yes, or its {t:'left'}): a wish kept for `id` owes only the deletion on this phone from here. */
    void told(String id) {
        synchronized (LOCK) {
            List<Map<String, Object>> rows = rows();
            for (Map<String, Object> row : rows) if (id.equals(row.get("id")) && !isTold(id)) { row.put("told", true); save(rows); return; }
        }
    }

    /** A PC carries a leave of that person and company already (Companies.leftBy): the wish for it is over. */
    void carried(Map<String, Object> left) {
        for (Wish wish : all()) if (!wish.alone && LeaveHeard.carried(left, wish.paired.pcs, Crypto.ed25519Public(Crypto.fromB64url(wish.paired.seed)))) told(wish.id);
        tidy(System.currentTimeMillis());
    }

    boolean isTold(String id) { Wish wish = find(id); return wish != null && wish.told; }

    /** True while the very wish of `at` is open: a try that runs ends once it is told, withdrawn or replaced. */
    boolean open(String id, long at) { Wish wish = find(id); return wish != null && !wish.told && wish.at == at; }

    private Wish find(String id) {
        for (Wish wish : all()) if (wish.id.equals(id)) return wish;
        return null;
    }

    /** The wishes that wait for a PC: their company is off this phone's list. */
    List<Wish> due() {
        List<Wish> out = new ArrayList<>();
        for (Wish wish : all()) if (!wish.told && !listed(wish)) out.add(wish);
        return out;
    }

    /** The wishes whose company still stands on the list with the same key: the process ended before the deletion did. */
    List<Wish> unfinished() {
        List<Wish> out = new ArrayList<>();
        for (Wish wish : all()) if (listed(wish)) out.add(wish);
        return out;
    }

    /** The PCs of the wishes told through the meeting-server link of `live`: one device key registers there once. */
    List<PhoneConnection.Pc> guests(PhoneConnection.Paired live) {
        List<PhoneConnection.Pc> out = new ArrayList<>();
        for (Wish wish : all()) if (!wish.told && oneKey(wish.paired, live)) out.addAll(wish.paired.pcs);
        return out;
    }

    static boolean oneKey(PhoneConnection.Paired a, PhoneConnection.Paired b) { return a.seed.equals(b.seed) && a.relay.equals(b.relay); }

    /** The companies "Delete from this phone" took away and that can take it in again, the newest first, each once; not one that is back. */
    List<Wish> again(int slot) {
        List<Wish> out = new ArrayList<>();
        for (Wish wish : all()) {
            if (wish.owner != slot || !returns(wish) || listed(wish) || back(wish)) continue;
            out.removeIf(older -> older.paired.company.companyPub.equals(wish.paired.company.companyPub));
            out.add(0, wish);
        }
        return out;
    }

    /** Whether a deleted company is offered here again: a PC can let this phone back in, and the company's key is known. */
    private static boolean returns(Wish wish) { return wish.alone && wish.paired.company != null && !wish.paired.pcs.isEmpty(); }

    /** What is over goes: told and deleted here (one that is offered again: once it is back), or without any PC for KEEP_MS. */
    void tidy(long now) { drop(wish -> !listed(wish) && (now - wish.at > KEEP_MS || wish.told && (!returns(wish) || back(wish)))); }

    void drop(String id) { drop(wish -> wish.id.equals(id)); }

    /** The person paired this phone with a company again: a wish of all devices for that company is withdrawn. */
    void withdraw(PhoneConnection.Paired joined) { drop(wish -> back(wish.paired, joined) && (!wish.alone || wish.told)); }

    /** True when a wish of all devices for the company of `offered` is kept: it never comes back by itself. */
    boolean leaves(PhoneConnection.Paired offered) {
        for (Wish wish : all()) if (!wish.alone && maybe(wish.paired, offered)) return true;
        return false;
    }

    /** These online PCs (fingerprints) ended the handshake with this phone. Once every PC of the wish did AWAY_TIMES times,
     *  the phone is out of that company already; one PC alone may just not know it yet. */
    void turnedAway(String id, Collection<String> pcs, long now) {
        boolean out = false;
        synchronized (LOCK) {
            List<Map<String, Object>> rows = rows();
            for (Map<String, Object> row : rows) {
                if (!id.equals(row.get("id"))) continue;
                Map<String, Object> away = map(row.get("away")); // a number there: from before each PC was counted by itself
                for (String pc : pcs) {
                    Map<String, Object> one = map(away.get(pc));
                    if (Math.abs(now - Json.num(one, "at", 0)) >= AWAY_GAP_MS) away.put(pc, Json.map("n", Json.num(one, "n", 0) + 1.0, "at", now)); // a double, as Json.num reads it below
                }
                row.put("away", away);
                save(rows);
                out = true;
                for (PhoneConnection.Pc pc : PhoneConnection.Paired.pcsOf(row.get("pcs"))) out &= Json.num(map(away.get(pc.fingerprint)), "n", 0) >= AWAY_TIMES;
            }
        }
        if (!out) return;
        told(id);
        tidy(now);
    }

    List<Wish> all() {
        List<Wish> out = new ArrayList<>();
        synchronized (LOCK) {
            for (Map<String, Object> row : rows()) {
                List<PhoneConnection.Pc> pcs = PhoneConnection.Paired.pcsOf(row.get("pcs"));
                String seed = Json.str(row, "seed"), relay = Json.str(row, "relay"), device = Json.str(row, "deviceId");
                if (Json.str(row, "id") == null || seed == null || seed.isEmpty() || relay == null) continue;
                out.add(new Wish(row, new PhoneConnection.Paired(relay, seed, device == null ? "" : device, pcs, Membership.read(row.get("company"), null))));
            }
        }
        return out;
    }

    /** The pairing joined is with the company of wished, as Companies.add tells it: the company key; without one in the wish the PC that answered. */
    private static boolean back(PhoneConnection.Paired wished, PhoneConnection.Paired joined) {
        if (wished.company != null) return joined.company != null && wished.company.companyPub.equals(joined.company.companyPub);
        for (PhoneConnection.Pc pc : wished.pcs) if (pc.fingerprint.equals(joined.answered)) return true;
        return false;
    }

    /** offered may be the company of wished: its key where both know it, else a PC both name. Enough to leave it away. */
    private static boolean maybe(PhoneConnection.Paired wished, PhoneConnection.Paired offered) {
        if (wished.company != null && offered.company != null) return wished.company.companyPub.equals(offered.company.companyPub);
        for (PhoneConnection.Pc one : wished.pcs) for (PhoneConnection.Pc other : offered.pcs) if (one.fingerprint.equals(other.fingerprint)) return true;
        return false;
    }

    private boolean listed(Wish wish) {
        Object list = parse(store.get("list"));
        if (list instanceof List) for (Object row : (List<?>) list)
            if (row instanceof Map && wish.id.equals(((Map<?, ?>) row).get("id")) && wish.paired.seed.equals(((Map<?, ?>) row).get("seed"))) return true;
        return false;
    }

    /** The deleted company is on this phone again (as another row: ids are never used twice). */
    private boolean back(Wish wish) {
        Object list = parse(store.get("list"));
        if (list instanceof List && wish.paired.company != null) for (Object row : (List<?>) list)
            if (row instanceof Map && wish.paired.company.companyPub.equals(map(((Map<?, ?>) row).get("company")).get("pub"))) return true;
        return false;
    }

    private void drop(Predicate<Wish> over) {
        synchronized (LOCK) {
            List<String> gone = new ArrayList<>();
            for (Wish wish : all()) if (over.test(wish)) gone.add(wish.id);
            if (gone.isEmpty()) return;
            List<Map<String, Object>> rows = rows();
            rows.removeIf(row -> gone.contains(String.valueOf(row.get("id"))));
            save(rows);
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) { return value instanceof Map ? (Map<String, Object>) value : Json.map(); }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> rows() {
        List<Map<String, Object>> out = new ArrayList<>();
        Object saved = parse(store.get(KEY));
        if (saved instanceof List) for (Object row : (List<?>) saved) if (row instanceof Map) out.add((Map<String, Object>) row);
        return out;
    }

    private boolean save(List<Map<String, Object>> rows) { return store.putNow(Collections.singletonMap(KEY, rows.isEmpty() ? null : Json.write(rows))); }

    private static Object parse(String text) {
        if (text == null) return null;
        try { return Json.parse(text); } catch (IllegalArgumentException error) { return null; }
    }
}
