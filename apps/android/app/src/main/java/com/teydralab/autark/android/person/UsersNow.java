// The users of this phone at one moment (24.12.2026), and whose each saved company is, held against what is saved now (HeldLinks). It never
// changes: a change is another one.
// What nobody said is nobody's: `owner` is null for a company that came without a word, was paired anew in its place, or cannot be told from
// another. It is shown as "not assigned" and never given to anyone by a name, a picture or its place in the list.
// Owns: those answers, and the text the file holds (LocalUsers). Never: a key, a company's name, a change to the saved companies.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.person.UsersError.Why;
import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

public final class UsersNow {
    private static final int VERSION = 1;
    /** So many pairings that never came are kept in mind; one more takes the place of the oldest. */
    static final int MOST_NOTES = 8;

    /** In the order they came; the first had this phone before there were others. */
    public final List<LocalUser> users;
    public final LocalUser selected;
    /** Whose each company is, by the user's id. */
    private final Map<HeldLink, String> owned;
    /** The row each user had in front last, by the user's id. */
    private final Map<String, String> front;
    /** Pairings that were begun and are not among the saved companies yet, the oldest first: the fingerprint of this phone's key in each, and its user's id. */
    private final Map<String, String> notes;

    private UsersNow(List<LocalUser> users, LocalUser selected, Map<HeldLink, String> owned, Map<String, String> front, Map<String, String> notes) {
        this.users = Collections.unmodifiableList(users);
        this.selected = selected;
        this.owned = owned;
        this.front = front;
        this.notes = notes;
    }

    static UsersNow begun(LocalUser first) {
        return new UsersNow(Collections.singletonList(first), first, Collections.emptyMap(), Collections.emptyMap(), Collections.emptyMap());
    }

    // ------------------------------------------------------------------ whose a company is

    /** Null: nobody said. */
    public LocalUser owner(HeldLink link) {
        for (Map.Entry<HeldLink, String> one : owned.entrySet()) if (one.getKey().isStill(link)) return user(one.getValue());
        return null;
    }

    /** The companies of `user` that are on this phone now. */
    public List<HeldLink> links(LocalUser user, HeldLinks held) {
        List<HeldLink> theirs = new ArrayList<>();
        for (HeldLink link : held.links) if (has(user, link)) theirs.add(link);
        return theirs;
    }

    /** Those nobody said are theirs. The rows in `held.unclear` are nobody's too, and are shown beside them. */
    public List<HeldLink> unassigned(HeldLinks held) {
        List<HeldLink> nobodys = new ArrayList<>();
        for (HeldLink link : held.links) if (owner(link) == null) nobodys.add(link);
        return nobodys;
    }

    /** The one `user` had in front last, while it is on this phone and theirs; else null. */
    public HeldLink last(LocalUser user, HeldLinks held) {
        for (HeldLink link : links(user, held)) if (link.row.equals(front.get(user.id))) return link;
        return null;
    }

    /** What the saved list would do with a pairing made for a user. */
    public static final class Fit {
        /**
         * NEW: it comes beside the saved ones. AGAIN: it takes the place of `place`, the user's own. BLOCKED: it would take the place of one that
         * is not theirs or cannot be told apart, or its company is another user's.
         */
        public enum Is { NEW, AGAIN, BLOCKED }
        public final Is is;
        /** Only with AGAIN. */
        public final HeldLink place;
        private Fit(Is is, HeldLink place) { this.is = is; this.place = place; }
        @Override public String toString() { return is.name(); }
    }

    /** Says it before anything is saved, and changes nothing. `company`: the pairing's company key, null when it has none; `answered`: the fingerprint of the PC that answered, null when none did. */
    public Fit fit(String company, String answered, LocalUser user, HeldLinks held) {
        Fit blocked = new Fit(Fit.Is.BLOCKED, null);
        if (user(user.id) == null) return blocked;
        String print = company == null ? null : HeldLink.print(company);
        for (HeldLink link : held.links) if (print != null && print.equals(link.company) && isAnothers(link, user)) return blocked;
        String row = held.place(company, answered);
        if (row == null) return new Fit(Fit.Is.NEW, null);
        HeldLink place = held.link(row);
        return place != null && has(user, place) ? new Fit(Fit.Is.AGAIN, place) : blocked;
    }

    boolean has(LocalUser user, HeldLink link) {
        LocalUser owner = owner(link);
        return owner != null && owner.id.equals(user.id);
    }

    boolean has(LocalUser user, List<HeldLink> all) {
        for (HeldLink link : all) if (!has(user, link)) return false;
        return true;
    }

    private boolean isAnothers(HeldLink link, LocalUser user) { return owner(link) != null && !has(user, link); }

    /** As the list has them; null: not on this phone. */
    LocalUser user(String id) {
        for (LocalUser user : users) if (user.id.equals(id)) return user;
        return null;
    }

    // ------------------------------------------------------------------ after a change

    /** One more, without a company; who is selected stays so. */
    UsersNow and(LocalUser user) {
        List<LocalUser> all = new ArrayList<>(users);
        all.add(user);
        return new UsersNow(all, selected, owned, front, notes);
    }

    UsersNow select(LocalUser user) { return new UsersNow(users, user, owned, front, notes); }

    /** The same person under another name or picture: their place, their companies and who is selected stay, as all of them go by the id. */
    UsersNow renamed(LocalUser user) {
        List<LocalUser> all = new ArrayList<>(users);
        all.replaceAll(one -> one.id.equals(user.id) ? user : one);
        return new UsersNow(all, selected.id.equals(user.id) ? user : selected, owned, front, notes);
    }

    /** `links` are from now on the companies of `user`, each as `held` has it. One that is another user's never moves. */
    UsersNow give(List<HeldLink> links, LocalUser user, HeldLinks held) {
        Map<HeldLink, String> next = new LinkedHashMap<>(owned);
        for (HeldLink link : links) {
            if (!held.links.contains(link)) throw new UsersError(Why.CHANGED);
            if (isAnothers(link, user)) throw new UsersError(Why.ANOTHERS);
            if (has(user, link)) continue; // it stays as it was written, also when its company became known since
            next.keySet().removeIf(link::meets);
            next.put(link, user.id);
        }
        return owning(next);
    }

    UsersNow without(String row) {
        Map<HeldLink, String> next = new LinkedHashMap<>(owned);
        next.keySet().removeIf(link -> link.row.equals(row));
        return owning(next);
    }

    UsersNow inFront(HeldLink link, LocalUser user) {
        Map<String, String> next = new HashMap<>(front);
        next.put(user.id, link.row);
        return new UsersNow(users, selected, owned, next, notes);
    }

    /** The pairing with this key of the phone, by its fingerprint, is for `user`. */
    UsersNow expecting(String own, LocalUser user) {
        boolean anothers = !notes.getOrDefault(own, user.id).equals(user.id);
        for (Map.Entry<HeldLink, String> one : owned.entrySet()) anothers |= one.getKey().own.equals(own) && !one.getValue().equals(user.id);
        if (anothers) throw new UsersError(Why.ANOTHERS);
        Map<String, String> next = new LinkedHashMap<>(notes);
        next.put(own, user.id);
        while (next.size() > MOST_NOTES) next.remove(next.keySet().iterator().next());
        return new UsersNow(users, selected, owned, front, next);
    }

    /** Every company that came with a key in the notes is its user's, and that note ends. A note whose key is not here waits. */
    UsersNow settled(HeldLinks held) {
        UsersNow now = this;
        for (Map.Entry<String, String> note : notes.entrySet()) {
            List<HeldLink> came = new ArrayList<>();
            for (HeldLink link : held.links) if (link.own.equals(note.getKey())) came.add(link);
            if (came.isEmpty()) continue;
            came.removeIf(link -> owner(link) != null); // the person said so meanwhile
            now = now.give(came, user(note.getValue()), held).met(note.getKey());
        }
        return now;
    }

    private UsersNow met(String own) {
        Map<String, String> next = new LinkedHashMap<>(notes);
        next.remove(own);
        return new UsersNow(users, selected, owned, front, next);
    }

    private UsersNow owning(Map<HeldLink, String> next) {
        Map<String, String> still = new HashMap<>(front);
        still.entrySet().removeIf(one -> !isOwned(next, one.getKey(), one.getValue()));
        return new UsersNow(users, selected, next, still, notes);
    }

    private static boolean isOwned(Map<HeldLink, String> owned, String user, String row) {
        for (Map.Entry<HeldLink, String> one : owned.entrySet()) if (one.getValue().equals(user) && one.getKey().row.equals(row)) return true;
        return false;
    }

    // ------------------------------------------------------------------ the file

    byte[] text() {
        List<Object> people = new ArrayList<>(), links = new ArrayList<>(), expected = new ArrayList<>();
        for (LocalUser user : users) {
            Map<String, Object> row = Json.map("id", user.id, "name", user.name);
            if (user.picture != null) row.put("picture", user.picture);
            if (front.containsKey(user.id)) row.put("last", front.get(user.id));
            people.add(row);
        }
        for (Map.Entry<HeldLink, String> one : owned.entrySet()) {
            HeldLink link = one.getKey();
            Map<String, Object> row = Json.map("row", link.row, "port", link.port, "device", link.device, "own", link.own, "user", one.getValue());
            if (link.company != null) row.put("company", link.company);
            links.add(row);
        }
        for (Map.Entry<String, String> one : notes.entrySet()) expected.add(Json.map("own", one.getKey(), "user", one.getValue()));
        return Json.write(Json.map("v", VERSION, "users", people, "selected", selected.id, "links", links, "notes", expected)).getBytes(StandardCharsets.UTF_8);
    }

    /** Throws DAMAGED when anything in it is not as this phone writes it, NEWER when a later version did. */
    static UsersNow read(byte[] file) {
        String text = new String(file, StandardCharsets.UTF_8);
        if (!Arrays.equals(text.getBytes(StandardCharsets.UTF_8), file)) throw new UsersError(Why.DAMAGED);
        Map<String, Object> all;
        try { all = Json.object(text); } catch (IllegalArgumentException noJson) { throw new UsersError(Why.DAMAGED); }
        Object version = all.get("v");
        if (version instanceof Double && (Double) version > VERSION) throw new UsersError(Why.NEWER);
        boolean lists = all.get("users") instanceof List && all.get("links") instanceof List && all.get("notes") instanceof List;
        UsersNow found = Double.valueOf(VERSION).equals(version) && lists ? whole(all) : null;
        if (found == null) throw new UsersError(Why.DAMAGED);
        return found;
    }

    /** Null: something in it does not read. */
    private static UsersNow whole(Map<String, Object> all) {
        Map<String, LocalUser> users = new LinkedHashMap<>();
        Map<String, String> front = new HashMap<>(), notes = new LinkedHashMap<>();
        Map<HeldLink, String> owned = new LinkedHashMap<>();
        for (Object one : (List<?>) all.get("users")) {
            Map<?, ?> row = one instanceof Map ? (Map<?, ?>) one : Collections.emptyMap();
            Object id = row.get("id"), name = row.get("name"), picture = row.get("picture"), last = row.get("last");
            if (!isId(id) || users.containsKey(id) || !(name instanceof String) || ((String) name).isEmpty()) return null;
            if (picture != null && !isPicture(picture) || last != null && !(last instanceof String)) return null;
            users.put((String) id, new LocalUser((String) id, (String) name, (String) picture));
            if (last != null) front.put((String) id, (String) last);
        }
        for (Object one : (List<?>) all.get("links")) {
            Map<?, ?> row = one instanceof Map ? (Map<?, ?>) one : Collections.emptyMap();
            HeldLink link = linkIn(row);
            if (link == null || !users.containsKey(row.get("user"))) return null;
            for (HeldLink before : owned.keySet()) if (before.meets(link)) return null;
            owned.put(link, (String) row.get("user"));
        }
        for (Object one : (List<?>) all.get("notes")) {
            Map<?, ?> row = one instanceof Map ? (Map<?, ?>) one : Collections.emptyMap();
            if (!isPrint(row.get("own")) || !users.containsKey(row.get("user"))) return null;
            if (notes.put((String) row.get("own"), (String) row.get("user")) != null) return null;
        }
        for (Map.Entry<String, String> last : front.entrySet()) if (!isOwned(owned, last.getKey(), last.getValue())) return null;
        LocalUser selected = users.get(all.get("selected"));
        return selected == null ? null : new UsersNow(new ArrayList<>(users.values()), selected, owned, front, notes);
    }

    private static HeldLink linkIn(Map<?, ?> row) {
        Object id = row.get("row"), port = row.get("port"), device = row.get("device"), own = row.get("own"), company = row.get("company");
        if (!(id instanceof String) || ((String) id).isEmpty() || !(device instanceof String) || !isPrint(own) || company != null && !isPrint(company)) return null;
        if (!(port instanceof Double) || (Double) port < 1 || ((Double) port).intValue() != (Double) port) return null;
        return new HeldLink((String) id, ((Double) port).intValue(), (String) device, (String) own, (String) company);
    }

    private static boolean isId(Object value) {
        try { return value instanceof String && UUID.fromString((String) value).toString().equals(value); } catch (IllegalArgumentException none) { return false; }
    }

    /** A plain word: neither a path, nor an address, nor the picture itself. */
    static boolean isPicture(Object value) { return Keys.isLetters(value, 1, 64); }

    private static boolean isPrint(Object value) {
        if (!(value instanceof String) || ((String) value).length() != 64) return false;
        for (char c : ((String) value).toCharArray()) if ((c < '0' || c > '9') && (c < 'a' || c > 'f')) return false;
        return true;
    }

    @Override public boolean equals(Object value) {
        if (!(value instanceof UsersNow)) return false;
        UsersNow other = (UsersNow) value;
        return users.equals(other.users) && selected.equals(other.selected) && owned.equals(other.owned) && front.equals(other.front) && notes.equals(other.notes);
    }

    @Override public int hashCode() { return Objects.hash(users, owned); }
    @Override public String toString() { return "the users of this phone"; }
}
