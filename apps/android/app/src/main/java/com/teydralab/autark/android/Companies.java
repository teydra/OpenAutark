// Owns: the companies this phone is paired with (B-084) – one record per company {id, name, avatar, person, logo, port, relay, seed,
// companyKey?, deviceId, pcs, company?} in the prefs 'companies' plus the current one; identity-sync P5: `company`
// is what the grant or a re-enrolment gave (relay/Membership: certificate, row, company key's public half, name, Company
// ID) and `companyKey` the company's private key, kept next to the device seed and exactly like it (app-private prefs,
// backups off); the one-time move of 0.3.x's single 'pairing' record into c1 on port 47920 (its origin and web storage
// stay); one fixed local port per company (47920, 47921, …, never reused) so each company has its own origin; a new
// pairing of the same company (its key; for a record from before the keys, the PC that answered) replaces that company's record – its
// name and logo stay, the person's name and picture do not: another person may have paired it (24.12.2026); the list the
// page shows ({id, name, avatar?, person?, logo?, current, pc?} – the company's own name when the page gave none; never a key).
// 2.1.118: a pairing withdraws the kept wish to leave that company (LeaveWishes); while one is kept, the company never comes along with another.
// 23.12.2026: on a screen an agent works on (AgentScreen) only the company this screen is for is here – current, listed, to
// switch to –, or none when this phone does not know it; what the person chose last (`current`) stays as it is.
// Never: depends on Android (the activity hands it two string stores), connects, or deletes web storage.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.LeaveHeard;
import com.teydralab.autark.android.relay.Membership;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class Companies {
    /** A string store (SharedPreferences in the app, a map in host tests); put(key, null) removes the key. */
    interface Store {
        String get(String key);
        void put(String key, String value);
        /** Writes all of `values` in one step and at once (SharedPreferences.commit) with one real change of its own
         *  (DiskCommit), so the whole memory state is written also after a commit that failed; true once on the disk.
         *  A map in host tests writes at once. */
        default boolean putNow(Map<String, String> values) {
            for (Map.Entry<String, String> entry : values.entrySet()) put(entry.getKey(), entry.getValue());
            return true;
        }
    }

    static final int FIRST_PORT = 47920;
    static final int AVATAR_LIMIT = 16 * 1024;
    private static final String[] OLD_KEYS = { "relay", "seed", "deviceId", "token", "pcs", "pcFingerprint", "pcPublicKey", "pcName" };
    private final Store store;
    private final List<Map<String, Object>> list = new ArrayList<>();
    private String current;
    /** The sign of the company the screen the app is on is for ("" when it names none); null: the person's own screen. Never stored. */
    private String screen;
    private int next;
    /** Keys of companies forgotten on this phone: none comes back by itself (addLater), only by a pairing. */
    private final List<String> forgotten = new ArrayList<>();
    private static final int FORGOTTEN_MAX = 50;

    /** Loads the list; on the first start after 0.3.x it moves the old 'pairing' record (gate and askedNotifications stay there). */
    Companies(Store store, Store pairing) {
        this.store = store;
        Object saved = parse(store.get("list"));
        if (saved instanceof List) for (Object row : (List<?>) saved) if (row instanceof Map) list.add(row(row));
        current = store.get("current");
        next = (int) num(store.get("next"), list.size() + 1);
        Object gone = parse(store.get("forgotten"));
        if (gone instanceof List) for (Object pub : (List<?>) gone) if (pub instanceof String) forgotten.add((String) pub);
        if (store.get("list") == null) migrate(pairing);
        // A saved empty choice means the user removed their last company. Older installs had no such marker.
        if ("".equals(current)) current = null;
        else if (byId(current) == null) current = list.isEmpty() ? null : (String) list.get(0).get("id");
    }

    private void migrate(Store pairing) {
        String seed = pairing.get("seed");
        if (seed != null && !seed.isEmpty()) {
            List<PhoneConnection.Pc> pcs = PhoneConnection.Paired.pcsOf(parse(or(pairing.get("pcs"), "[]")));
            String oldFp = or(pairing.get("pcFingerprint"), ""); // 0.3.x before B-078: one PC
            if (pcs.isEmpty() && !oldFp.isEmpty()) pcs.add(new PhoneConnection.Pc(oldFp, or(pairing.get("pcPublicKey"), ""), or(pairing.get("pcName"), "PC"), ""));
            if (!pcs.isEmpty()) {
                next = 2;
                list.add(record("c1", FIRST_PORT, new PhoneConnection.Paired(or(pairing.get("relay"), ConnectionAddress.DEFAULT_RELAY), seed,
                        or(pairing.get("deviceId"), ""), pcs)));
                current = "c1";
            }
        }
        save();
        for (String key : OLD_KEYS) pairing.put(key, null);
    }

    /** Stored in the same write as the pairing. Legacy rows stay with this installation's original My ID. */
    int owner(String id) { return owner(byId(id)); }
    private static int owner(Map<String, Object> row) { return row == null ? 0 : (int) num(row.get("owner"), 0); }
    boolean accepts(PhoneConnection.Paired paired, int user) {
        Map<String, Object> same = stored(paired);
        return same == null || owner(same) == user;
    }

    String currentId() { return screen == null ? current : bySign(screen); }

    /** Every company this phone can link to, the one on screen first – also on an agent's screen, which moves only what is shown. */
    List<String> linkable() {
        List<String> out = new ArrayList<>();
        for (Map<String, Object> row : list) if (paired(row) != null) out.add((String) row.get("id"));
        if (out.remove(currentId())) out.add(0, currentId());
        return out;
    }

    /** The kept pairing of one company, or null. */
    PhoneConnection.Paired pairedOf(String id) { return paired(byId(id)); }

    /** The current company's pairing, or null when the phone is paired with none. */
    PhoneConnection.Paired current() { return paired(byId(currentId())); }

    String screen() { return screen; }
    void screen(String sign) { screen = sign; }

    /** Company `id` may be shown and changed on the screen the app is on: every one on the person's, else only that screen's. */
    boolean shows(String id) { return screen == null || id != null && id.equals(currentId()); }

    /** A company's sign in the name of its agents' screens, as the PC makes it (phone/second-screen.ts companySign). */
    static String signOf(String companyPub) { return Crypto.hex(Crypto.sha256(Crypto.utf8("autark-second-screen|" + companyPub))).substring(0, 16); }

    /** The sign in the name of a display that is not the phone's own: "" for an agents' screen that names no company, null for any other display. */
    static String signIn(String display) {
        return display == null || !display.equals("Autark") && !display.startsWith("Autark ") ? null : display.substring("Autark".length()).trim();
    }

    private String bySign(String sign) {
        for (Map<String, Object> row : list) {
            PhoneConnection.Paired kept = paired(row);
            if (kept != null && kept.company != null && signOf(kept.company.companyPub).equals(sign)) return (String) row.get("id");
        }
        return null;
    }

    /** The current company's local port (its own origin). */
    int port() { Map<String, Object> row = byId(currentId()); return row == null ? FIRST_PORT : (int) num(row.get("port"), FIRST_PORT); }

    /** One company's local port (its own origin), or -1 when the phone is not paired with it. */
    int portOf(String id) { Map<String, Object> row = byId(id); return row == null ? -1 : (int) num(row.get("port"), FIRST_PORT); }

    /** The local ports of every company still paired (task_7h78g0xj: their origins' storage is never wiped). */
    List<Integer> ports() {
        List<Integer> out = new ArrayList<>();
        for (Map<String, Object> row : list) out.add((int) num(row.get("port"), FIRST_PORT));
        return out;
    }

    int size() { return list.size(); }

    int countFor(int slot) {
        int n = 0;
        for (Map<String, Object> row : list) if (owner(row) == slot) n++;
        return n;
    }

    /** The public keys of the companies of `slot`; null: one was paired before this phone was told its key. */
    List<String> keysFor(int slot) {
        List<String> out = new ArrayList<>();
        for (Map<String, Object> row : list) {
            if (owner(row) != slot) continue;
            PhoneConnection.Paired kept = paired(row);
            if (kept == null || kept.company == null) return null;
            out.add(kept.company.companyPub);
        }
        return out;
    }

    /** Native user picker only. The company's page can switch only within the current user. */
    String firstFor(int slot) {
        String id = currentId();
        if (id != null && owner(id) == slot) return id;
        if (screen == null) for (Map<String, Object> row : list) if (owner(row) == slot) return (String) row.get("id");
        return null;
    }

    boolean belongsTo(String id, int user) {
        return shows(id) && byId(id) != null && owner(id) == user;
    }

    boolean onPage(String id) {
        return currentId() != null && belongsTo(id, owner(currentId()));
    }

    /** The name the company list shows for company `id` (Stanislaus 21.12.2026: what a Delete… says), or null: no such company. */
    String nameOf(String id) {
        Map<String, Object> row = byId(id);
        return row == null ? null : shownName(row);
    }

    /** A pairing keeps its own port and owner for its lifetime (add/accepts); a new one gets a new port. */
    String nameAt(String origin) {
        for (Map<String, Object> row : list)
            if (com.teydralab.autark.android.relay.Entrance.originOf((int) num(row.get("port"), FIRST_PORT)).equals(origin)) return shownName(row);
        return null;
    }

    /** A row's name as the page shows it: the card's, else the company's own, else its first PC's. */
    private String shownName(Map<String, Object> row) {
        String name = (String) row.get("name");
        if (name != null && !name.isEmpty()) return name;
        List<PhoneConnection.Pc> pcs = pcs(row);
        Object company = row.get("company");
        String own = company instanceof Map ? Json.str(cast(company), "name") : null;
        return own != null && !own.isEmpty() ? own : pcs.isEmpty() ? "Company" : pcs.get(0).name;
    }

    /** The device id this phone has in company `id` (its bubble target is keyed by it), or null: no such company or none. */
    String deviceIdOf(String id) {
        Map<String, Object> row = byId(id);
        String device = row == null ? null : Json.str(row, "deviceId");
        return device == null || device.isEmpty() ? null : device;
    }

    /** The companies behind the one on screen, each with its pairing (LeaveLook). */
    Map<String, PhoneConnection.Paired> behind() {
        Map<String, PhoneConnection.Paired> out = new java.util.LinkedHashMap<>();
        for (Map<String, Object> row : list) if (!row.get("id").equals(currentId()) && paired(row) != null) out.put((String) row.get("id"), paired(row));
        return out;
    }

    /** A leave a PC carries for the company it names (relay/LeaveHeard.others): that company's id here when the leave proves
     *  itself for it, "" when the company is not here (any more), null when it is – or may be: a pairing from before companies
     *  had names of their own – and the leave does not. */
    String leftBy(Map<String, Object> left) {
        boolean unsure = false;
        for (Map<String, Object> row : list) {
            PhoneConnection.Paired kept = paired(row);
            if (kept == null || (kept.company != null && !kept.company.companyPub.equals(left.get("company")))) continue;
            byte[] own = Crypto.ed25519Public(Crypto.fromB64url(kept.seed));
            if (LeaveHeard.carried(left, kept.pcs, own)) return (String) row.get("id");
            unsure |= kept.company != null || (left.get("keys") instanceof List && ((List<?>) left.get("keys")).contains(Crypto.b64url(own)));
        }
        return unsure ? null : "";
    }
    /** The device ids of every company except `id` (what stays paired while `id` is forgotten). */
    List<String> deviceIdsExcept(String id) {
        List<String> out = new ArrayList<>();
        for (Map<String, Object> row : list) {
            String device = Json.str(row, "deviceId");
            if (!row.get("id").equals(id) && device != null && !device.isEmpty()) out.add(device);
        }
        return out;
    }

    /** The accounts on this phone: each person's name in the companies it is in, once. */
    List<String> users() { return users(owner(currentId())); }

    List<String> users(int slot) {
        List<String> names = new ArrayList<>();
        for (Map<String, Object> row : list) {
            if (owner(row) != slot) continue;
            PhoneConnection.Paired kept = paired(row);
            Object user = kept == null || kept.company == null ? null : kept.company.row.get("user");
            // The card follows a rename; the pairing's own record keeps the name of that day ("CEO").
            String card = Json.str(row, "person");
            String name = card != null && !card.trim().isEmpty() ? card : user instanceof Map ? Json.str(cast(user), "name") : null;
            if (name != null && !name.trim().isEmpty() && !names.contains(name)) names.add(name);
        }
        return names;
    }

    /** A finished pairing: the same company (stored()) gets the new keys (same id, port, name and logo; the person's name and
     *  picture come from the new page), else a new one. Becomes current; returns its id. */
    String add(PhoneConnection.Paired paired) { return add(paired, false); }

    String add(PhoneConnection.Paired paired, boolean extra) { return add(paired, extra, owner(currentId())); }

    String add(PhoneConnection.Paired paired, boolean extra, int user) {
        if (!accepts(paired, user)) return null;
        Map<String, Object> same = stored(paired);
        LeaveWishes wishes = new LeaveWishes(store);
        // An extra grant must never take over an existing origin, stand beside a record without a key that may be its company, or bring back a company the person is leaving.
        if (extra && (same != null || mayBeHere(paired) || wishes.leaves(paired))) return null;
        if (!extra) wishes.withdraw(paired);
        if (same != null) {
            Map<String, Object> updated = record((String) same.get("id"), (int) num(same.get("port"), FIRST_PORT), paired);
            updated.put("name", same.get("name"));
            updated.put("logo", same.get("logo"));
            list.set(list.indexOf(same), updated);
            current = (String) same.get("id");
        } else {
            int n = Math.max(next, 1);
            next = n + 1;
            current = "c" + n;
            list.add(record(current, FIRST_PORT + n - 1, paired));
        }
        if (user != 0) byId(current).put("owner", user);
        if (paired.company != null) forgotten.remove(paired.company.companyPub);
        if (!extra) save();
        return current;
    }

    /** The record of the company `paired` is with: the one with its company key. A record from before the companies had keys is
     *  it when the PC that answered this pairing (Paired.answered, a key proven there) stands in it; the other PCs of a grant
     *  are only named by it and decide nothing. */
    private Map<String, Object> stored(PhoneConnection.Paired paired) {
        if (paired.company != null) for (Map<String, Object> row : list) if (paired.company.companyPub.equals(keyOf(row))) return row;
        if (paired.answered != null) for (Map<String, Object> row : list) if (keyOf(row) == null && names(row, paired.answered)) return row;
        return null;
    }

    /** True when a record without a company key names a PC of `paired`: the same company, or not – nobody proved it here. */
    private boolean mayBeHere(PhoneConnection.Paired paired) {
        for (Map<String, Object> row : list) if (keyOf(row) == null) for (PhoneConnection.Pc pc : paired.pcs) if (names(row, pc.fingerprint)) return true;
        return false;
    }

    private static String keyOf(Map<String, Object> row) { Object company = row.get("company"); return company instanceof Map ? Json.str(cast(company), "pub") : null; }

    private boolean names(Map<String, Object> row, String fingerprint) {
        for (PhoneConnection.Pc pc : pcs(row)) if (pc.fingerprint.equals(fingerprint)) return true;
        return false;
    }

    /** A company of the same account a PC let this phone into later (relay/MoreCompanies): added behind the one on screen. False: it is here already or was forgotten here. */
    boolean addLater(PhoneConnection.Paired paired) {
        if (paired.company == null || forgotten.contains(paired.company.companyPub)) return false;
        String shown = current;
        if (add(paired, true) == null) return false;
        if (shown != null) current = shown;
        save();
        return true;
    }

    /** The companies (their keys) the question for later ones names: those here and those forgotten here. Null: no question –
     *  the current company was accepted alone, or a record does not know its company yet. */
    List<String> known() {
        PhoneConnection.Paired shown = current();
        if (shown == null || shown.company == null || shown.company.alone) return null;
        List<String> out = new ArrayList<>();
        for (Map<String, Object> row : list) {
            PhoneConnection.Paired kept = paired(row);
            if (kept == null || kept.company == null) return null;
            out.add(kept.company.companyPub);
        }
        out.addAll(forgotten);
        return out;
    }

    /** The row leaves the list for good. */
    private void drop(Map<String, Object> row) {
        if (row == null) return;
        list.remove(row);
        PhoneConnection.Paired kept = paired(row);
        if (kept == null || kept.company == null) return;
        forgotten.remove(kept.company.companyPub);
        forgotten.add(kept.company.companyPub);
        if (forgotten.size() > FORGOTTEN_MAX) forgotten.remove(0);
    }

    boolean setCurrent(String id) {
        if (byId(id) == null || !shows(id)) return false;
        if (screen == null) choose(id);
        return true;
    }

    /** The company the person chose last, whatever screen the app is on. */
    String chosen() { return current; }
    void choose(String id) {
        if (byId(id) == null) return;
        current = id;
        save();
    }

    /** The PC list grew or changed (phoneUse.attach); id is the company whose connection reported it. */
    void setPcs(String id, List<PhoneConnection.Pc> pcs) {
        Map<String, Object> row = byId(id);
        if (row == null || pcs.isEmpty()) return;
        row.put("pcs", parse(paired(row).withPcs(pcs).pcsJson()));
        save();
    }

    /** A re-enrolment gave the company `id` its certificate, row and company, and its PCs as pins (relay/Enrol). */
    void setCompany(String id, PhoneConnection.Paired paired) {
        Map<String, Object> row = byId(id);
        if (row == null || paired.company == null || !paired.seed.equals(row.get("seed"))) return;
        put(row, paired);
        if (!paired.pcs.isEmpty()) row.put("pcs", parse(paired.pcsJson()));
        save();
    }

    private static String label(String value) {
        String clean = value == null ? "" : value.trim();
        return clean.length() > 80 ? clean.substring(0, 80) : clean;
    }

    private static String picture(String value) {
        return value != null && value.startsWith("data:image/") && value.length() <= AVATAR_LIMIT ? value : null;
    }

    /** The current page supplies its company and person, each with a small local picture. */
    void setCard(String name, String avatar, String person, String logo) {
        Map<String, Object> row = byId(currentId());
        if (row == null) return;
        row.put("name", label(name));
        row.put("person", label(person));
        row.put("avatar", picture(avatar));
        row.put("logo", picture(logo));
        save();
    }

    /** Keep the choice inside the departing company’s user, or go back to the picker.
     *  Use the saved choice, not an agent screen's temporary company. */
    private void removeRow(String id) {
        Map<String, Object> row = byId(id);
        if (row == null) return;
        drop(row);
        if (!id.equals(current)) return;
        current = null;
        for (Map<String, Object> other : list) if (owner(other) == owner(row)) {
            current = (String) other.get("id");
            break;
        }
    }

    String remove(String id) {
        removeRow(id);
        save();
        return current;
    }

    /** The Forget journal stays open if this write fails. */
    boolean removeNow(String id) {
        removeRow(id);
        return store.putNow(saved());
    }

    /** What the page shows: [{id, name, avatar?, person?, logo?, current, pc?}] – pc (the PC tunnelled to) only on the current one. */
    String listJson(String pcName) {
        List<Object> out = new ArrayList<>();
        String shown = currentId();
        for (Map<String, Object> row : list) {
            String id = (String) row.get("id");
            if (!onPage(id)) continue;
            Map<String, Object> item = Json.map("id", id, "name", shownName(row));
            for (String field : new String[] {"avatar", "person", "logo"}) {
                if (row.get(field) instanceof String) item.put(field, row.get(field));
            }
            item.put("current", id.equals(shown));
            if (id.equals(shown) && pcName != null && !pcName.isEmpty()) item.put("pc", pcName);
            out.add(item);
        }
        return Json.write(out);
    }

    private Map<String, Object> record(String id, int port, PhoneConnection.Paired paired) {
        Map<String, Object> row = Json.map("id", id, "name", "", "avatar", null, "port", port, "relay", paired.relay, "seed", paired.seed,
                "deviceId", paired.deviceId, "pcs", parse(paired.pcsJson()));
        put(row, paired);
        return row;
    }

    /** P5: what the phone keeps of its company – the private key next to the seed, the rest (no key) under "company". */
    private static void put(Map<String, Object> row, PhoneConnection.Paired paired) {
        if (paired.company == null) return;
        row.put("company", parse(Json.write(paired.company.json())));
        row.put("companyKey", paired.company.privateKey);
    }

    private static PhoneConnection.Paired paired(Map<String, Object> row) {
        if (row == null) return null;
        List<PhoneConnection.Pc> pcs = pcs(row);
        String seed = Json.str(row, "seed");
        if (seed == null || seed.isEmpty() || pcs.isEmpty()) return null;
        return new PhoneConnection.Paired(or(Json.str(row, "relay"), ConnectionAddress.DEFAULT_RELAY), seed, or(Json.str(row, "deviceId"), ""), pcs,
                Membership.read(row.get("company"), Json.str(row, "companyKey")));
    }

    private static List<PhoneConnection.Pc> pcs(Map<String, Object> row) {
        Object raw = row.get("pcs");
        List<PhoneConnection.Pc> valid = PhoneConnection.Paired.pcsOf(raw);
        if (!valid.isEmpty() || !(raw instanceof List)) return valid;
        // The 0.3.x single-PC record has no public key yet; keep its fingerprint so it still connects and dedupes.
        List<PhoneConnection.Pc> out = new ArrayList<>();
        for (Object item : (List<?>) raw) if (item instanceof Map) {
            @SuppressWarnings("unchecked") Map<String, Object> pc = (Map<String, Object>) item;
            String fp = Json.str(pc, "fingerprint");
            if (fp != null && fp.matches("[0-9a-f]{64}")) out.add(new PhoneConnection.Pc(fp, or(Json.str(pc, "publicKey"), ""), Json.str(pc, "name"), Json.str(pc, "deviceId")));
        }
        return out;
    }

    private Map<String, Object> byId(String id) {
        if (id == null) return null;
        for (Map<String, Object> row : list) if (id.equals(row.get("id"))) return row;
        return null;
    }

    private void save() {
        for (Map.Entry<String, String> entry : saved().entrySet()) store.put(entry.getKey(), entry.getValue());
    }

    private Map<String, String> saved() {
        Map<String, String> out = new LinkedHashMap<>();
        out.put("list", Json.write(list));
        out.put("current", current == null && !list.isEmpty() ? "" : current);
        out.put("next", String.valueOf(next));
        out.put("forgotten", forgotten.isEmpty() ? null : Json.write(forgotten));
        return out;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> row(Object value) {
        Map<String, Object> row = new LinkedHashMap<>((Map<String, Object>) value);
        row.remove("token"); // identity-sync P8: a phone has no token – the link names it; an old record's goes at the next save
        return row;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }

    private static Object parse(String text) {
        if (text == null) return null;
        try { return Json.parse(text); } catch (IllegalArgumentException error) { return null; }
    }

    private static long num(Object value, long fallback) {
        if (value instanceof Number) return ((Number) value).longValue();
        if (value instanceof String) try { return Long.parseLong((String) value); } catch (NumberFormatException error) { return fallback; }
        return fallback;
    }

    private static String or(String value, String fallback) { return value == null ? fallback : value; }
}
