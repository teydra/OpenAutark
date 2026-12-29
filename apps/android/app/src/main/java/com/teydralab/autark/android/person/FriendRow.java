// Owns: one friend as this person's devices know them (29.12.2026), the shape FriendRow of the desktop's shared/model/friends.ts: whose
// My ID it is, their name, the two notes, and their device list as far as it is known here. How two rows of one friend become one:
// the higher `n` holds and the lists are always joined, never replaced. At the same `n` every device has to come to the same row, else two
// of them pass theirs back and forth for ever: a removal holds, of two notes the greater `signed`, name and time from the later one.
// (rowsJoined of the desktop's runtime/person/friends/store.ts says the same.)
// Never: who may send a row (Friends), the file (FriendBook).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.ProofV2;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class FriendRow {
    static final int MAX_FRIENDS = 200;
    private static final long MOST = 1_000_000_000L;

    /** The root key of their My ID. */
    final String id;
    final long n;
    final String name;
    final long at;
    final boolean gone;
    /** The note one of their devices signed for this person; null until it came back. */
    final Map<String, Object> theirs;
    /** The note a device of this person signed for them; null: not known on this device. */
    final Map<String, Object> mine;
    final DeviceList list;

    FriendRow(String id, long n, String name, long at, boolean gone, Map<String, Object> theirs, Map<String, Object> mine, DeviceList list) {
        this.id = id;
        this.n = n;
        this.name = name;
        this.at = at;
        this.gone = gone;
        this.theirs = theirs;
        this.mine = mine;
        this.list = list;
    }

    /** The row in this value when all of it holds for the person `me`; else null. `verify` null: it is this device's own file. */
    static FriendRow of(Object value, String me, Verify verify) {
        if (!(value instanceof Map)) return null;
        Map<?, ?> from = (Map<?, ?>) value;
        Object id = from.get("id");
        if (!Keys.isKey(id) || id.equals(me)) return null;
        long n = whole(from.get("n"));
        long at = whole(from.get("at"));
        String name = Notes.plain(from.get("name"));
        DeviceList list = listOf(id, from.get("list"), verify);
        if (n < 1 || n > MOST || at < 0 || name == null || name.isEmpty() || list == null) return null;
        // A note that does not hold is as good as none; the friend stays one without it.
        Map<String, Object> theirs = note(from.get("theirs"), (String) id, me);
        Map<String, Object> mine = note(from.get("mine"), me, (String) id);
        return new FriendRow((String) id, n, name, at, Boolean.TRUE.equals(from.get("gone")), theirs, mine, list);
    }

    Map<String, Object> map() {
        Map<String, Object> to = Json.map("id", id, "n", n, "name", name, "at", at);
        if (gone) to.put("gone", true);
        if (theirs != null) to.put("theirs", theirs);
        if (mine != null) to.put("mine", mine);
        to.put("list", Line.maps(list.entries));
        return to;
    }

    /** A note `from` signed for `to`, with its four fields and no other; null: it does not hold. */
    static Map<String, Object> note(Object value, String from, String to) {
        if (!(value instanceof Map)) return null;
        Map<?, ?> is = (Map<?, ?>) value;
        if (!(is.get("by") instanceof String) || !ProofV2.noteHolds(is, from, to, (String) is.get("by"))) return null;
        Map<String, Object> note = new LinkedHashMap<>();
        for (String field : new String[] { "me", "them", "by", "signed" }) note.put(field, is.get(field));
        return note;
    }

    /** The device list of the person `id` in this value; null: it is none of theirs, or an entry does not hold. */
    static DeviceList listOf(Object id, Object value, Verify verify) {
        if (!(value instanceof List)) return null;
        List<?> given = (List<?>) value;
        if (given.isEmpty() || given.size() > 1 + Entry.MAX_ADDS + DeviceList.MAX_REMOVALS_ALL) return null;
        List<Entry> entries = new ArrayList<>();
        for (Object one : given) {
            Entry entry = verify == null ? Entry.in(one) : Entry.ok(one, verify);
            if (entry == null || !entry.root.equals(id)) return null;
            entries.add(entry);
        }
        return DeviceList.restored(entries);
    }

    /** The devices that may speak for this friend now; none once they are removed here or their list is finished. */
    Set<String> devices() {
        if (gone) return Collections.emptySet();
        DeviceList.Standing standing = list.standing();
        return standing.finished != null ? Collections.emptySet() : standing.in;
    }

    /** This row and `other` as one, the same from whichever side it is seen; this same object when nothing changes. */
    FriendRow joined(FriendRow other) {
        DeviceList both = list.joined(other.list.entries);
        if (other.n > n) return other.with(both);
        if (other.n < n) return both == list ? this : with(both);
        FriendRow later = other.at > at || other.at == at && other.name.compareTo(name) > 0 ? other : this;
        Map<String, Object> theirNote = one(theirs, other.theirs), myNote = one(mine, other.mine);
        boolean out = gone || other.gone;
        if (later == this && both == list && theirNote == theirs && myNote == mine && out == gone) return this;
        return new FriendRow(id, n, later.name, later.at, out, theirNote, myNote, both);
    }

    /** Of two notes that both hold always the same one; `held` when they are alike. */
    private static Map<String, Object> one(Map<String, Object> held, Map<String, Object> given) {
        if (held == null || given == null) return held == null ? given : held;
        return String.valueOf(given.get("signed")).compareTo(String.valueOf(held.get("signed"))) > 0 ? given : held;
    }
    /** This row with another list, note or word on whether they are gone. */
    FriendRow with(DeviceList list) { return new FriendRow(id, n, name, at, gone, theirs, mine, list); }
    FriendRow withTheirs(Map<String, Object> theirs) { return new FriendRow(id, n, name, at, gone, theirs, mine, list); }
    FriendRow removed(long at) { return new FriendRow(id, n + 1, name, at, true, theirs, mine, list); }

    /** The keys of `one` that are not in `other`. */
    static Set<String> less(Set<String> one, Set<String> other) {
        Set<String> rest = new HashSet<>(one);
        rest.removeAll(other);
        return rest;
    }

    /** The whole number in this value; -1: it is none, or below 0. */
    static long whole(Object value) {
        if (!(value instanceof Number)) return -1;
        double number = ((Number) value).doubleValue();
        return number >= 0 && number <= 9007199254740991d && number == Math.rint(number) ? (long) number : -1;
    }
}
