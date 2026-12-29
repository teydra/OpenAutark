// Owns: what the word `row` may bring in, written a second time from the design's text ("Autark without our server" 2.4, "What a row may
// do", PR 0, 29.12.2026) for FindVectorsTest; vectors: apps/desktop/test/link-vectors/row-v1.json. The shape and the signed text of a
// company row are the desktop's (shared/company/proofs.ts), who may add for whom is runtime/company/rules.ts mayPlace.
// Never: storing anything, or the word itself (FindBytes). Test code.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.person.DeviceList;
import com.teydralab.autark.android.person.Entry;
import com.teydralab.autark.android.person.Keys;
import com.teydralab.autark.android.person.Signatures;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

final class FindRows {
    private static final int MOST_ROWS = 20;

    private FindRows() {}

    /** One way in: the keys it brings, or the one word that refuses it. */
    static final class Verdict {
        final String no;
        final List<Object> keys;
        private Verdict(String no, List<Object> keys) { this.no = no; this.keys = keys; }
        static Verdict no(String why) { return new Verdict(why, null); }
        static Verdict yes(List<?> keys) { return new Verdict(null, new ArrayList<>(keys)); }
    }

    // ------------------------------------------------------------------ rows of a company

    private static final class User {
        final long n;
        final String ref, kind, role, status;
        User(long n, Object ref, Object kind, Object role, Object status) {
            this.n = n;
            this.ref = (String) ref;
            this.kind = (String) kind;
            this.role = (String) role;
            this.status = (String) status;
        }
        boolean leads() { return role.equals("ceo"); }
    }

    private static final class Device {
        final User user;
        final Object key, ref;
        final boolean removed;
        Device(User user, Object key, Object ref, boolean removed) { this.user = user; this.key = key; this.ref = ref; this.removed = removed; }
    }

    private static final class Company {
        final List<User> users = new ArrayList<>();
        final List<Device> devices = new ArrayList<>();
        final Set<Object> out;
        final long me;

        Company(Map<String, Object> list) {
            me = (Long) list.get("me");
            out = new HashSet<>(FindJson.list(list.get("out")));
            for (Object value : FindJson.list(list.get("users"))) {
                Map<String, Object> user = FindJson.object(value);
                users.add(new User((Long) user.get("n"), user.get("ref"), user.get("kind"), user.get("role"), user.get("status")));
            }
            for (Object value : FindJson.list(list.get("devices"))) {
                Map<String, Object> device = FindJson.object(value);
                devices.add(new Device(byNumber((Long) device.get("user")), device.get("key"), device.get("ref"), Boolean.TRUE.equals(device.get("removed"))));
            }
        }

        User byNumber(long n) { return users.stream().filter(user -> user.n == n && n != 0).findFirst().orElse(null); }

        /** The device of the list with this key that is neither removed nor taken out. */
        Device live(Object key) {
            return devices.stream().filter(device -> device.key.equals(key) && !device.removed && !out.contains(key)).findFirst().orElse(null);
        }

        /** Whom the row is about: by the person's record in it, else by the number. A person nobody here knows has no number yet. */
        User about(Map<String, Object> row) {
            Map<String, Object> user = FindJson.object(row.get("user"));
            if (user == null) return byNumber((Long) FindJson.object(row.get("device")).get("user"));
            return users.stream().filter(one -> one.ref.equals(user.get("ref"))).findFirst()
                .orElseGet(() -> new User(0, user.get("ref"), user.get("kind"), user.get("role"), "active"));
        }

        boolean mayAdd(User by, User about) {
            if (about == by) return true;
            if (by.leads()) return !(about.leads() && about.n == me);
            return about.kind.equals("human") && about.status.equals("active") && !about.leads() && devices.stream().noneMatch(device -> device.user == about);
        }
    }

    static Verdict company(Map<String, Object> list, Object key, List<Object> rows) {
        if (rows.isEmpty() || rows.size() > MOST_ROWS) return Verdict.no("rows");
        for (Object row : rows) if (!isRow(FindJson.object(row))) return Verdict.no("rows");
        Company here = new Company(list);
        int from = rows.size() - 1;
        while (from >= 0 && here.live(FindJson.object(rows.get(from)).get("by")) == null) from--;
        if (from < 0) return Verdict.no("signer");
        List<Object> takes = new ArrayList<>();
        for (Object value : rows.subList(from, rows.size())) {
            Map<String, Object> row = FindJson.object(value), device = FindJson.object(row.get("device")), user = FindJson.object(row.get("user"));
            Object its = device.get("key");
            if (row.get("by").equals(its)) return Verdict.no("self");
            Device signer = here.live(row.get("by"));
            if (signer == null) return Verdict.no("signer");
            if (device.get("kind").equals("web")) return Verdict.no("kind");
            if (here.out.contains(its)) return Verdict.no("out");
            if (here.devices.stream().anyMatch(one -> one.key.equals(its) || one.ref.equals(device.get("ref")))) return Verdict.no("known");
            if (user != null && user.get("role").equals("ceo") && !signer.user.leads()) return Verdict.no("role");
            User about = here.about(row);
            if (about == null || !here.mayAdd(signer.user, about)) return Verdict.no("person");
            if (!here.users.contains(about)) here.users.add(about);
            here.devices.add(new Device(about, its, device.get("ref"), false));
            takes.add(its);
        }
        return takes.get(takes.size() - 1).equals(key) ? Verdict.yes(takes) : Verdict.no("key");
    }

    /** A well-formed row that `by` signed. What is not among these fields changes the signed text, so it is refused. */
    static boolean isRow(Map<String, Object> row) {
        if (row == null || !Keys.isKey(row.get("by")) || !Keys.isSig(row.get("sig"))) return false;
        Map<String, Object> d = FindJson.object(row.get("device")), u = FindJson.object(row.get("user"));
        if (d == null || (row.get("user") != null && u == null)) return false;
        if (!isN(d.get("n")) || !isN(d.get("user")) || !isOneOf(d.get("kind"), "pc|phone|web") || !isText(d.get("name"), 60) || !Keys.isKey(d.get("key"))) return false;
        if (!isOneOf(d.get("ref"), "dev_[0-9a-z]{10,40}") || !isTime(d.get("addedAt")) || (d.containsKey("addedBy") && !isN(d.get("addedBy")))) return false;
        if (d.containsKey("token") && !isOneOf(d.get("token"), "[0-9a-f]{64}")) return false;
        Map<String, Object> device = FindJson.map("n", d.get("n"), "user", d.get("user"), "kind", d.get("kind"), "name", d.get("name"), "key", d.get("key"), "ref", d.get("ref"),
            "addedAt", d.get("addedAt"), "addedBy", d.get("addedBy"), "commOnly", Boolean.TRUE.equals(d.get("commOnly")) ? true : null, "token", d.get("token"));
        Map<String, Object> user = null;
        if (u != null) {
            if (!isN(u.get("n")) || !u.get("n").equals(d.get("user")) || !isOneOf(u.get("kind"), "human|ai") || !isText(u.get("name"), 80)
                || !isOneOf(u.get("role"), "ceo|member") || !isText(u.get("ref"), 128) || (u.containsKey("manager") && !isN(u.get("manager")))) return false;
            if (u.containsKey("title") && !(u.get("title") instanceof String)) return false;
            String title = (String) u.get("title");
            user = FindJson.map("n", u.get("n"), "kind", u.get("kind"), "name", u.get("name"), "role", u.get("role"), "ref", u.get("ref"), "manager", u.get("manager"),
                "title", title == null || title.isEmpty() ? null : title.substring(0, Math.min(80, title.length())), "addedAt", isTime(u.get("addedAt")) ? u.get("addedAt") : null);
        }
        Map<String, Object> body = FindJson.map("device", device);
        body.put("user", user);
        return FindPair.signed(row.get("by"), "wf-row-v1|" + FindJson.stable(body) + "|" + row.get("by"), row.get("sig"));
    }

    private static boolean isN(Object value) { return FindJson.whole(value, 1, 999_999_999); }

    private static boolean isTime(Object value) { return FindJson.whole(value, 0, 9007199254740991L); }

    private static boolean isText(Object value, int most) { return value instanceof String && !((String) value).isEmpty() && ((String) value).length() <= most; }

    private static boolean isOneOf(Object value, String form) { return value instanceof String && ((String) value).matches(form); }

    // ------------------------------------------------------------------ entries of the reader's own My ID list

    /** A yes brings every key that is in the list afterwards. */
    static Verdict own(List<Object> held, String key, List<Object> rows) {
        List<Entry> entries = new ArrayList<>();
        for (Object row : rows) entries.add(Entry.ok(row, Signatures::fits));
        if (rows.isEmpty() || rows.size() > MOST_ROWS || entries.stream().anyMatch(entry -> entry == null || entry.kind != Entry.Kind.ADD)) return Verdict.no("rows");
        DeviceList before = FindPair.listOf(held);
        if (before.standing().ever.contains(key)) return Verdict.no("known");
        DeviceList after = before.joined(entries);
        if (after == null || !after.standing().in.contains(key)) return Verdict.no("list");
        return Verdict.yes(new ArrayList<>(new TreeSet<>(after.standing().in)));
    }

    // ------------------------------------------------------------------ a friend's device

    /** A yes brings the friend's person key. */
    static Verdict friend(List<Object> held, String key, List<Object> rows) {
        Map<String, Object> note = rows.isEmpty() ? null : FindJson.object(rows.get(0));
        if (note == null || rows.size() < 2 || rows.size() > MOST_ROWS) return Verdict.no("rows");
        Object me = note.get("me"), them = note.get("them"), by = note.get("by");
        DeviceList.Standing mine = FindPair.listOf(held).standing();
        if (!mine.root.equals(me) || !Keys.isKey(them) || !mine.in.contains(by) || !FindPair.signed(by, FindPair.noteText(me, them, by), note.get("signed"))) return Verdict.no("note");
        return FindPair.leads(rows.subList(1, rows.size()), them, key) ? Verdict.yes(Collections.singletonList(them)) : Verdict.no("list");
    }
}
