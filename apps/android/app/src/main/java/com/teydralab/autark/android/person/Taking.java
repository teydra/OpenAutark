// Owns: what a device takes from another one, what it says to one that is out, and what the person is asked before a removal ("My ID",
// 23.12.2026), as the desktop's apps/desktop/src/shared/person/taking.ts, where the why of every rule stands (vectors:
// test/person/PersonVectorsTest). Entries are taken only from a device that is in by the taker's own list, and only while the taker is
// in itself. A device that is out hears one thing: the removal that put it out, with the way from the first device to its signer.
// In every call `me` is this device and comes before the other one. Null is always the answer that changes nothing.
// Never: who is on the other end (the connection proves the key), signing, storage.
package com.teydralab.autark.android.person;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

public final class Taking {
    /** The longest list a device can hold: one `open`, a `leave` for every device. More is refused before anything is checked. */
    public static final int MAX_ENTRIES = 1 + Entry.MAX_ADDS + DeviceList.MAX_REMOVALS_ALL + Entry.MAX_DEVICES;

    private Taking() {}

    /** Whether `one` and `other` are both in, by a list that is not finished: the only ones who may exchange anything. */
    private static boolean together(DeviceList held, String one, String other) {
        DeviceList.Standing standing = held.standing();
        return standing.finished == null && !one.equals(other) && standing.in.contains(one) && standing.in.contains(other);
    }

    private static boolean isList(Object given, int most) { return given instanceof List && ((List<?>) given).size() <= most; }

    /** The entries of a given list that hold. `newer`: it has a kind this version does not know. */
    private static final class Read {
        final List<Entry> entries = new ArrayList<>();
        int refused;
        boolean newer;

        /** Those already in `known` are left out without checking them again. */
        Read(Object given, Verify verify, Set<String> known) {
            for (Object value : (List<?>) given) {
                Entry entry = Entry.in(value);
                if (entry != null && known.contains(entry.id())) continue;
                if (entry != null && entry.isSigned(verify)) { entries.add(entry); continue; }
                refused++;
                Object kind = value instanceof Map ? ((Map<?, ?>) value).get("t") : null;
                if (kind instanceof String && Entry.Kind.of(kind) == null) newer = true;
            }
        }
    }

    /** `list` is the list from now on (the same object: nothing new). */
    public static final class Taken {
        public final DeviceList list;
        public final int refused;
        public final boolean newer;
        Taken(DeviceList list, Read read) { this.list = list; refused = read.refused; newer = read.newer; }
    }

    /** What device `me` makes of the list `given` by device `from`; null: it takes nothing from that one. */
    public static Taken take(DeviceList held, String me, String from, Object given, Verify verify) {
        if (!isList(given, MAX_ENTRIES) || !together(held, me, from)) return null;
        Read read = new Read(given, verify, held.ids());
        return new Taken(held.joined(read.entries), read);
    }

    // ------------------------------------------------------------------ coming in

    /**
     * The first list of device `me`, given by `by`, the device that let it in: of the person `root`, whole, not finished, and both of them
     * in. Else null, and the device joins nobody.
     */
    public static DeviceList firstList(Object given, String root, String me, String by, Verify verify) {
        if (!isList(given, MAX_ENTRIES)) return null;
        Read read = new Read(given, verify, Collections.emptySet());
        Entry open = null;
        for (Entry entry : read.entries) {
            if (entry.kind != Entry.Kind.OPEN || !entry.root.equals(root)) continue;
            if (open != null) return null;
            open = entry;
        }
        if (open == null) return null;
        DeviceList list = DeviceList.begun(open).joined(read.entries);
        if (!together(list, me, by)) return null;
        for (Entry add : list.letIn().getOrDefault(by, Collections.emptyList())) if (add.key.equals(me)) return list;
        return null;
    }

    /** Why a device does not join: it or the one that lets it in is out, or this My ID is finished. */
    public enum NoJoin { REMOVED, FINISHED }

    /** Either the list of the device that joined or why it did not; the other one is null. */
    public static final class Joining {
        public final DeviceList list;
        public final NoJoin why;
        private Joining(DeviceList list, NoJoin why) { this.list = list; this.why = why; }
    }

    /**
     * The list of device `me` once `firstList` has read what `by` gave it. `held`: what this device still has of the same person from before
     * (null: nothing); it belongs to its list again. `told`: what other devices answered when it asked for removals, each a list of
     * entries. Those only decide whether it joins and are not kept: anybody may answer, so a device that was kicked out can spoil a join
     * this way, no more.
     */
    public static Joining joinList(DeviceList list, String me, String by, DeviceList held, List<?> told, Verify verify) {
        DeviceList all = held == null ? list : held.joined(list.entries);
        if (all.finish() != null) return new Joining(null, NoJoin.FINISHED);
        if (!together(all, me, by)) return new Joining(null, NoJoin.REMOVED);
        Set<String> known = all.ids();
        for (Object answer : told) {
            if (isList(answer, MAX_ENTRIES) && !together(all.joined(new Read(answer, verify, known).entries), me, by)) return new Joining(null, NoJoin.REMOVED);
        }
        return new Joining(all, null);
    }

    /**
     * Why a device that still holds `held` of a person cannot join through `by`, as far as it knows by itself; null: nothing speaks against
     * it. Asked before the new key gives its word, or `by` would let in a key that nobody will ever use.
     */
    public static NoJoin cannotJoin(DeviceList held, String by) {
        DeviceList.Standing standing = held.standing();
        if (standing.finished != null) return NoJoin.FINISHED;
        return standing.ever.contains(by) && !standing.in.contains(by) ? NoJoin.REMOVED : null;
    }

    // ------------------------------------------------------------------ a device that is out

    /** `chain`: `open`, then every `add` down to the signer of `removal`. */
    public static final class Notice {
        public final List<Entry> chain;
        public final Entry removal;
        private Notice(List<Entry> chain, Entry removal) { this.chain = chain; this.removal = removal; }
    }

    /** What the device `key` is told when it is out; null: it is not, it went itself, or nobody here ever knew it. */
    public static Notice noticeFor(DeviceList held, String key) {
        DeviceList.Standing standing = held.standing();
        if (!standing.ever.contains(key)) return null; // and no removal reaches one that is in
        Map<String, List<Entry>> lets = held.letIn();
        // The one that explains most: by a device that is still there, and one that names this key.
        Entry best = null;
        int most = -1;
        for (Entry entry : held.entries) {
            if (entry.kind != Entry.Kind.REMOVE || !DeviceList.effectOf(entry, lets).contains(key)) continue;
            int says = !standing.in.contains(entry.by) ? 0 : entry.out.contains(key) ? 2 : 1;
            if (says > most) { best = entry; most = says; }
        }
        return best == null ? null : new Notice(held.chainOf(best.by), best);
    }

    /** Either the entries for the other device or what one that is out is told; the other one is null. */
    public static final class Given {
        public final List<Entry> list;
        public final Notice notice;
        private Given(List<Entry> list, Notice notice) { this.list = list; this.notice = notice; }
    }

    /**
     * What device `me` gives the device `to` when they meet: its whole list when both are in, the notice when `to` is out, and when it left
     * itself, that word and nothing else: nobody would ever hear of it otherwise. Null: nothing, because `me` was put out, its list is
     * finished, or it does not know `to`.
     */
    public static Given give(DeviceList held, String me, String to) {
        DeviceList.Standing standing = held.standing();
        if (standing.finished != null || me.equals(to)) return null;
        if (!standing.in.contains(me)) {
            if (!standing.in.contains(to)) return null;
            for (Entry entry : held.entries) if (entry.kind == Entry.Kind.LEAVE && entry.by.equals(me)) return new Given(Collections.singletonList(entry), null);
            return null;
        }
        if (standing.in.contains(to)) return new Given(held.entries, null);
        Notice notice = noticeFor(held, to);
        return notice == null ? null : new Given(null, notice);
    }

    /** The list of device `me` after `from` told it in `notice` ({ chain, removal }) that it is out; null: that does not hold, and nothing changes. */
    public static DeviceList hear(DeviceList held, String me, String from, Object notice, Verify verify) {
        if (!(notice instanceof Map)) return null;
        Object chain = ((Map<?, ?>) notice).get("chain");
        if (!isList(chain, Entry.MAX_DEVICES)) return null;
        Entry removal = Entry.ok(((Map<?, ?>) notice).get("removal"), verify);
        if (removal == null) return null; // an entry of another kind puts nobody out: `effectOf` below
        Read way = new Read(chain, verify, held.ids());
        if (way.refused > 0) return null;
        for (Entry entry : way.entries) if (entry.kind != Entry.Kind.ADD) return null; // another `open` is another person
        DeviceList wider = held.joined(way.entries);
        if (!together(wider, me, from)) return null;
        DeviceList next = wider.joined(Collections.singletonList(removal));
        return next != wider && DeviceList.effectOf(removal, next.letIn()).contains(me) ? next : null;
    }

    // ------------------------------------------------------------------ what the person presses

    /** Why device `me` cannot let `key` in. KNOWN: a key comes in once and never again, so the device makes a new one. */
    public enum NoRoom { OUT, KNOWN, FULL, DEEP }

    /**
     * Whether `me` may sign an `add` for `key`; null: yes. FULL: it would finish this My ID. DEEP: the chain would be longer than the
     * meeting server takes, so another device has to let it in.
     */
    public static NoRoom cannotLetIn(DeviceList held, String me, String key) {
        DeviceList.Standing standing = held.standing();
        if (standing.finished != null || !standing.in.contains(me)) return NoRoom.OUT;
        if (key.equals(standing.root) || standing.ever.contains(key)) return NoRoom.KNOWN;
        if (held.room() < 1) return NoRoom.FULL;
        return held.chainOf(me).size() >= PersonProof.MAX_LINKS ? NoRoom.DEEP : null;
    }

    /** A device that a removal would take along, and which device let it in. */
    public static final class Falls {
        public final String key;
        public final String by;
        private Falls(String key, String by) { this.key = key; this.by = by; }
    }

    /** For the question before device `me` removes `target`: what that one had let in, and what those let in, as far as it is in. */
    public static List<Falls> fallsWith(DeviceList held, String me, String target) {
        Set<String> now = held.standing().in;
        Map<String, List<Entry>> lets = held.letIn();
        Set<String> gone = DeviceList.effectOf(me, Collections.singletonList(target), Collections.emptyList(), lets);
        Map<String, String> by = new HashMap<>();
        for (String key : gone) for (Entry add : lets.getOrDefault(key, Collections.emptyList())) by.putIfAbsent(add.key, key); // the nearest one wins
        List<Falls> falls = new ArrayList<>();
        for (String key : gone) if (!key.equals(target) && now.contains(key)) falls.add(new Falls(key, by.get(key)));
        return falls;
    }

    /** What to sign; or `full`: this removal would finish this My ID, so no other device would ever hear of it, and both lists are empty. */
    public static final class Removal {
        public final List<String> out;
        public final List<String> stay;
        public final boolean full;
        private Removal(Collection<String> out, Collection<String> stay, boolean full) {
            this.out = Collections.unmodifiableList(new ArrayList<>(out));
            this.stay = Collections.unmodifiableList(new ArrayList<>(stay));
            this.full = full;
        }
    }

    /**
     * What `me` signs to remove `target` while the devices in `mine` stay: whoever was asked about and not ticked is out. Null: `me` may not,
     * one of the keys is none of this list, or there is nothing left to remove.
     */
    public static Removal removalOf(DeviceList held, String me, String target, List<String> mine) {
        DeviceList.Standing standing = held.standing();
        if (standing.finished != null || !standing.in.contains(me) || target.equals(me) || !standing.ever.contains(target)) return null;
        for (String key : mine) if (!standing.ever.contains(key) || key.equals(me) || key.equals(target)) return null;
        List<Falls> falls = fallsWith(held, me, target);
        if (falls.isEmpty() && !standing.in.contains(target) && isNamed(held, target)) return null;
        if (!held.mayRemove(me)) return new Removal(Collections.emptyList(), Collections.emptyList(), true);
        Set<String> stay = new TreeSet<>(mine);
        Set<String> out = new TreeSet<>();
        out.add(target);
        for (Falls one : falls) if (!stay.contains(one.key)) out.add(one.key);
        return new Removal(out, stay, false);
    }

    private static boolean isNamed(DeviceList held, String key) {
        for (Entry entry : held.entries) if (entry.out.contains(key)) return true;
        return false;
    }
}
