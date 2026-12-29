// Owns: what the word `row` may bring in at a first meeting over public relays (29.12.2026), as the PC's shared/link/find/row.ts and
// never more than its admitByRow and mayPlace: which entry of the chain counts, who may add a device for whom, the reader's own My ID
// list, and a friend's note with their chain. All or nothing: one entry that fails, and nothing is taken.
// Vectors: apps/desktop/test/link-vectors/row-v1.json.
// Never: storing anything, or the messages (Messages).
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.person.DeviceList;
import com.teydralab.autark.android.person.Entry;
import com.teydralab.autark.android.person.Keys;
import com.teydralab.autark.android.person.Signatures;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

public final class Rows {
    static final int MOST = 20;
    private static final long LARGEST = 9007199254740991L;
    private static final Pattern REF = Pattern.compile("dev_[0-9a-z]{10,40}"), TOKEN = Pattern.compile("[0-9a-f]{64}");

    private Rows() {}

    /** The one word why nothing is taken, or what is: the rows, the joined list, or the friend's person key. */
    public static final class Verdict {
        public final String no;
        public final List<Map<String, Object>> rows;
        public final DeviceList list;
        public final String friend;
        private Verdict(String no, List<Map<String, Object>> rows, DeviceList list, String friend) { this.no = no; this.rows = rows; this.list = list; this.friend = friend; }
        private static Verdict no(String why) { return new Verdict(why, null, null, null); }
    }

    static boolean signed(Object key, String text, Object sig) {
        return Keys.isKey(key) && Keys.isSig(sig) && Keys.signedBy(Signatures::fits, (String) key, text, (String) sig);
    }

    // ------------------------------------------------------------------ rows of a company

    /** A company's list as the reader holds it. `out`: the keys taken out, for good. */
    public static final class Company {
        private static final class User {
            final long n;
            final Object ref, kind, role, status;
            User(long n, Object ref, Object kind, Object role, Object status) { this.n = n; this.ref = ref; this.kind = kind; this.role = role; this.status = status; }
            boolean leads() { return "ceo".equals(role) && !"removed".equals(status); }
        }

        private static final class Device {
            final Object key, ref;
            final long user;
            final boolean removed;
            Device(Object key, Object ref, long user, boolean removed) { this.key = key; this.ref = ref; this.user = user; this.removed = removed; }
        }

        private final long me;
        private final List<User> users = new ArrayList<>();
        private final List<Device> devices = new ArrayList<>();
        private final Set<Object> out = new HashSet<>();

        /** `me`: the reader's own user number. */
        public Company(long me) { this.me = me; }

        public Company user(long n, String ref, String kind, String role, String status) { users.add(new User(n, ref, kind, role, status)); return this; }
        public Company device(String key, String ref, long user, boolean removed) { devices.add(new Device(key, ref, user, removed)); return this; }
        public Company out(String key) { out.add(key); return this; }

        private Company copy() {
            Company copy = new Company(me);
            copy.users.addAll(users);
            copy.devices.addAll(devices);
            copy.out.addAll(out);
            return copy;
        }

        private Device live(Object key) {
            for (Device device : devices) if (device.key.equals(key) && !device.removed && !out.contains(key)) return device;
            return null;
        }

        private User user(long n) {
            for (User user : users) if (user.n == n) return user;
            return null;
        }

        private boolean knows(Object key, Object ref) {
            for (Device device : devices) if (device.key.equals(key) || device.ref != null && device.ref.equals(ref)) return true;
            return false;
        }

        /** Whom the row is about: the person whose record it brings, by its id and not by the number; one unknown here gets the next number. */
        private User about(Map<String, Object> user, long n) {
            if (user == null) return user(n);
            long last = 0;
            for (User one : users) {
                if (one.ref != null && one.ref.equals(user.get("ref"))) return one;
                last = Math.max(last, one.n);
            }
            return new User(last + 1, user.get("ref"), user.get("kind"), user.get("role"), "active");
        }

        private boolean mayAdd(User by, User about) {
            if (by.n == about.n) return true;
            if (by.leads()) return !(about.leads() && about.n == me);
            if (!"human".equals(about.kind) || !"active".equals(about.status) || about.leads()) return false;
            for (Device device : devices) if (device.user == about.n) return false;
            return true;
        }

        /** Takes one row into this list, or says why not. */
        private String take(Map<String, Object> row) {
            Map<String, Object> device = Strict.object(row.get("device")), user = Strict.object(row.get("user"));
            Object key = device.get("key");
            if (row.get("by").equals(key)) return "self";
            Device signer = live(row.get("by"));
            User by = signer == null ? null : user(signer.user);
            if (by == null) return "signer";
            if (!device.get("kind").equals("pc") && !device.get("kind").equals("phone")) return "kind";
            if (out.contains(key)) return "out";
            if (knows(key, device.get("ref"))) return "known";
            if (user != null && user.get("role").equals("ceo") && !by.leads()) return "role";
            User about = about(user, (Long) device.get("user"));
            if (about == null || !mayAdd(by, about)) return "person";
            if (user(about.n) == null) users.add(about);
            devices.add(new Device(key, device.get("ref"), about.n, false));
            return null;
        }
    }

    /** `key`: the device that knocked, whose row must be the last. The rows count from the last one that a live device of `held` signed. */
    public static Verdict company(Company held, String key, List<Object> given) {
        if (given.isEmpty() || given.size() > MOST) return Verdict.no("rows");
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Object value : given) {
            Map<String, Object> row = Strict.object(value);
            if (!isRow(row)) return Verdict.no("rows");
            rows.add(row);
        }
        int from = rows.size() - 1;
        while (from >= 0 && held.live(rows.get(from).get("by")) == null) from--;
        if (from < 0) return Verdict.no("signer");
        Company after = held.copy();
        List<Map<String, Object>> taken = rows.subList(from, rows.size());
        for (Map<String, Object> row : taken) {
            String no = after.take(row);
            if (no != null) return Verdict.no(no);
        }
        return key.equals(Strict.object(rows.get(rows.size() - 1).get("device")).get("key")) ? new Verdict(null, taken, null, null) : Verdict.no("key");
    }

    /** A well-formed row that `by` signed. The signed text is built from the fields we know, so any other field there breaks the signature. */
    static boolean isRow(Map<String, Object> row) {
        if (row == null) return false;
        Map<String, Object> given = Strict.object(row.get("device")), person = Strict.object(row.get("user"));
        if (given == null || row.get("user") != null && person == null) return false;
        Map<String, Object> device = device(given), user = person == null ? null : user(person);
        if (device == null || person != null && (user == null || !user.get("n").equals(device.get("user")))) return false;
        Map<String, Object> body = Strict.map("device", device);
        body.put("user", user);
        return signed(row.get("by"), "wf-row-v1|" + Strict.stable(body) + "|" + row.get("by"), row.get("sig"));
    }

    private static Map<String, Object> device(Map<String, Object> d) {
        Object kind = d.get("kind"), token = d.get("token");
        if (!isNumber(d.get("n")) || !isNumber(d.get("user")) || !("pc".equals(kind) || "phone".equals(kind) || "web".equals(kind)) || !isText(d.get("name"), 60)) return null;
        if (!Keys.isKey(d.get("key")) || !isText(d.get("ref"), 44) || !REF.matcher((String) d.get("ref")).matches() || !isTime(d.get("addedAt"))) return null;
        if (d.containsKey("addedBy") && !isNumber(d.get("addedBy")) || d.containsKey("token") && !(isText(token, 64) && TOKEN.matcher((String) token).matches())) return null;
        return Strict.map("n", d.get("n"), "user", d.get("user"), "kind", kind, "name", d.get("name"), "key", d.get("key"), "ref", d.get("ref"), "addedAt", d.get("addedAt"),
            "addedBy", d.get("addedBy"), "commOnly", Boolean.TRUE.equals(d.get("commOnly")) ? true : null, "token", token);
    }

    private static Map<String, Object> user(Map<String, Object> u) {
        Object kind = u.get("kind"), role = u.get("role"), title = u.get("title");
        if (!isNumber(u.get("n")) || !("human".equals(kind) || "ai".equals(kind)) || !isText(u.get("name"), 80) || !("ceo".equals(role) || "member".equals(role)) || !isText(u.get("ref"), 128)) return null;
        if (u.containsKey("manager") && !isNumber(u.get("manager")) || u.containsKey("title") && !(title instanceof String)) return null;
        String shown = title == null || ((String) title).isEmpty() ? null : ((String) title).substring(0, Math.min(80, ((String) title).length()));
        return Strict.map("n", u.get("n"), "kind", kind, "name", u.get("name"), "role", role, "ref", u.get("ref"), "manager", u.get("manager"), "title", shown, "addedAt", isTime(u.get("addedAt")) ? u.get("addedAt") : null);
    }

    private static boolean isNumber(Object value) { return Strict.whole(value, 1, 999_999_999); }
    private static boolean isTime(Object value) { return Strict.whole(value, 0, LARGEST); }
    private static boolean isText(Object value, int most) { return value instanceof String && !((String) value).isEmpty() && ((String) value).length() <= most; }

    // ------------------------------------------------------------------ the reader's own My ID list, and a friend

    public static Verdict own(DeviceList held, String key, List<Object> given) {
        if (given.isEmpty() || given.size() > MOST) return Verdict.no("rows");
        List<Entry> entries = new ArrayList<>();
        for (Object value : given) {
            Entry entry = Entry.ok(value, Signatures::fits);
            if (entry == null || entry.kind != Entry.Kind.ADD) return Verdict.no("rows");
            entries.add(entry);
        }
        DeviceList.Standing standing = held.standing();
        if (standing.ever.contains(key)) return Verdict.no("known");
        for (Entry entry : entries) if (!entry.root.equals(standing.root)) return Verdict.no("list");
        DeviceList after = held.joined(entries);
        if (after == null || after.standing().finished != null || !after.standing().in.contains(key)) return Verdict.no("list");
        return new Verdict(null, null, after, null);
    }

    static String noteText(Object me, Object them, Object by) { return "wf-friend-v1|" + me + "|" + them + "|" + by; }

    /** The first entry is the note a device of the reader's side signed, the rest leads from the friend's person key to `key`. */
    public static Verdict friend(DeviceList held, String key, List<Object> given) {
        Map<String, Object> note = given.size() < 2 || given.size() > MOST ? null : Strict.object(given.get(0));
        if (note == null || Strict.object(given.get(1)) == null) return Verdict.no("rows");
        Object me = note.get("me"), them = note.get("them"), by = note.get("by");
        DeviceList.Standing mine = held.standing();
        if (mine.finished != null || !mine.root.equals(me) || !Keys.isKey(them) || !mine.in.contains(by) || !signed(by, noteText(me, them, by), note.get("signed"))) return Verdict.no("note");
        return leads(given.subList(1, given.size()), them, key) ? new Verdict(null, null, null, (String) them) : Verdict.no("list");
    }

    /** True when the entries lead from the person `id` to the device `key`, each signed by the device before it. */
    private static boolean leads(List<Object> chain, Object id, String key) {
        String last = null;
        for (Object value : chain) {
            Entry entry = Entry.ok(value, Signatures::fits);
            if (entry == null || !entry.root.equals(id) || entry.kind != (last == null ? Entry.Kind.OPEN : Entry.Kind.ADD) || last != null && !entry.by.equals(last)) return false;
            last = entry.key;
        }
        return key.equals(last);
    }
}
