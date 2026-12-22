// Owns: the kept wishes "All my devices" (2.1.118), in the companies' prefs under a key of their own – never in the company
// list, so no switcher, notice, call or question for more companies sees one. A wish is on the disk before a PC is asked
// or anything is deleted: the row's id, the time of the wish and the bare pairing (relay, seed, device id, PCs, membership;
// never the company's private key). While the company still stands on the list, a wish says its deletion has to finish (the
// process may have ended); once it is off the list, the wish waits for a PC (LeaveJob tells one). It ends when a PC took it,
// when an online PC turned this phone away AWAY_TIMES times, each at least AWAY_GAP_MS after the one before, when the
// person pairs this phone with the same company again (Companies.add), or after KEEP_MS without any PC.
// Never: depends on Android, connects, or changes the company list. Every read is fresh: several lists live on the same prefs.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.LeaveHeard;
import com.teydralab.autark.android.relay.Membership;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;

final class LeaveWishes {
    static final String KEY = "leaving";
    static final int AWAY_TIMES = 3;
    static final long AWAY_GAP_MS = 3_600_000L;
    static final long KEEP_MS = 365L * 24 * 3_600_000;

    /** One wish: the company's row id on this phone, when the person wished it, whether a PC took it, and the way to a PC. */
    static final class Wish {
        final String id;
        final long at;
        final boolean told;
        final PhoneConnection.Paired paired;
        Wish(String id, long at, boolean told, PhoneConnection.Paired paired) { this.id = id; this.at = at; this.told = told; this.paired = paired; }
    }

    private static final Object LOCK = new Object(); // the screen, a try and the job each hold their own object on the same prefs
    private final Companies.Store store;

    LeaveWishes(Companies.Store store) { this.store = store; }

    /** The person wished it for company `id`; true once it is on the disk. A record without keys or PCs has nobody to tell: true, and nothing is kept. */
    boolean keep(String id, PhoneConnection.Paired paired, long at) {
        if (paired == null) return true;
        synchronized (LOCK) {
            List<Map<String, Object>> rows = rows();
            rows.removeIf(row -> id.equals(row.get("id")));
            Map<String, Object> row = Json.map("id", id, "at", at, "relay", paired.relay, "seed", paired.seed, "deviceId", paired.deviceId, "pcs", parse(paired.pcsJson()));
            if (paired.company != null) row.put("company", paired.company.json());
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
        for (Wish wish : all()) if (LeaveHeard.carried(left, wish.paired.pcs, Crypto.ed25519Public(Crypto.fromB64url(wish.paired.seed)))) told(wish.id);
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

    /** What is over goes: told and deleted here, or without any PC for KEEP_MS. */
    void tidy(long now) { drop(wish -> !listed(wish) && (wish.told || now - wish.at > KEEP_MS)); }

    void drop(String id) { drop(wish -> wish.id.equals(id)); }

    /** The person paired this phone with a company again: a wish for that company is withdrawn. */
    void withdraw(PhoneConnection.Paired joined) { drop(wish -> same(wish.paired, joined)); }

    /** True when a wish for the company of `offered` is kept: it never comes back by itself. */
    boolean leaves(PhoneConnection.Paired offered) {
        for (Wish wish : all()) if (same(wish.paired, offered)) return true;
        return false;
    }

    /** An online PC ended the handshake with this phone; the wish goes with the AWAY_TIMES-th time. */
    void turnedAway(String id, long now) {
        synchronized (LOCK) {
            List<Map<String, Object>> rows = rows();
            for (Map<String, Object> row : new ArrayList<>(rows)) {
                if (!id.equals(row.get("id")) || Math.abs(now - Json.num(row, "awayAt", 0)) < AWAY_GAP_MS) continue;
                long times = Json.num(row, "away", 0) + 1;
                row.put("away", times);
                row.put("awayAt", now);
                if (times >= AWAY_TIMES) rows.remove(row);
                save(rows);
            }
        }
    }

    List<Wish> all() {
        List<Wish> out = new ArrayList<>();
        synchronized (LOCK) {
            for (Map<String, Object> row : rows()) {
                List<PhoneConnection.Pc> pcs = PhoneConnection.Paired.pcsOf(row.get("pcs"));
                String id = Json.str(row, "id"), seed = Json.str(row, "seed"), relay = Json.str(row, "relay"), device = Json.str(row, "deviceId");
                if (id == null || seed == null || seed.isEmpty() || relay == null) continue;
                out.add(new Wish(id, Json.num(row, "at", 0), Boolean.TRUE.equals(row.get("told")),
                        new PhoneConnection.Paired(relay, seed, device == null ? "" : device, pcs, Membership.read(row.get("company"), null))));
            }
        }
        return out;
    }

    /** The same company: its key where both know it, else a PC both name (as Companies.add tells it). */
    private static boolean same(PhoneConnection.Paired a, PhoneConnection.Paired b) {
        if (a.company != null && b.company != null) return a.company.companyPub.equals(b.company.companyPub);
        for (PhoneConnection.Pc one : a.pcs) for (PhoneConnection.Pc other : b.pcs) if (one.fingerprint.equals(other.fingerprint)) return true;
        return false;
    }

    private boolean listed(Wish wish) {
        Object list = parse(store.get("list"));
        if (list instanceof List) for (Object row : (List<?>) list)
            if (row instanceof Map && wish.id.equals(((Map<?, ?>) row).get("id")) && wish.paired.seed.equals(((Map<?, ?>) row).get("seed"))) return true;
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
