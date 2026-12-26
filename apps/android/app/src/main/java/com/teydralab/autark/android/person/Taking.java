// Owns: what a device takes from another one, what it says to one that is out, and what the person is asked before a removal ("My ID",
// 23.12.2026), as the desktop's apps/desktop/src/shared/person/taking.ts, where the why of every rule stands (vectors:
// test/person/PersonVectorsTest). Entries are taken only from a device that is in by the taker's own list, and only while the taker is
// in itself. A device that is out hears one thing: the removal that put it out, with the way from the first device to its signer.
// In every call `me` is this device and comes before the other one. Null is always the answer that changes nothing.
// Looking at a signature is what costs here. So each call first decides as if every signature held and looks only at those that would
// then count, in the order `DeviceList.joined` puts them: every app does it in the same one. With the eleventh wrong one it ends.
// Never: who is on the other end (the connection proves the key), signing, storage.
package com.teydralab.autark.android.person;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

public final class Taking {
    /** The longest list a device can hold: one `open`, a `leave` for every device. More is refused before anything is checked. */
    public static final int MAX_ENTRIES = 1 + Entry.MAX_ADDS + DeviceList.MAX_REMOVALS_ALL + Entry.MAX_DEVICES;
    /** So many entries of one list may turn out wrong; with the next one the looking ends. */
    public static final int MAX_WRONG = 10;

    private Taking() {}

    /** Whether `one` and `other` are both in, by a list that is not finished: the only ones who may exchange anything. */
    private static boolean together(DeviceList held, String one, String other) {
        DeviceList.Standing standing = held.standing();
        return standing.finished == null && !one.equals(other) && standing.in.contains(one) && standing.in.contains(other);
    }

    private static boolean isList(Object given, int most) { return given instanceof List && ((List<?>) given).size() <= most; }

    /** The well-formed entries of a given list; no signature is looked at. `newer`: one has a kind this version does not know. */
    private static final class Read {
        final List<Entry> entries = new ArrayList<>();
        int refused;
        boolean newer;

        /** Those already in `known` are left out. */
        Read(Object given, Set<String> known) {
            for (Object value : (List<?>) given) {
                Entry entry = Entry.in(value);
                if (entry != null) { if (!known.contains(entry.id())) entries.add(entry); continue; }
                refused++;
                Object kind = value instanceof Map ? ((Map<?, ?>) value).get("t") : null;
                if (kind instanceof String && Entry.Kind.of(kind) == null) newer = true;
            }
        }
    }

    /** What `settled` found. `wrong`: how many there were. `stopped`: more than MAX_WRONG, and only what was found right by then is in it. */
    private static final class Settled {
        final DeviceList list;
        final int wrong;
        final boolean stopped;
        Settled(DeviceList list, int wrong, boolean stopped) { this.list = list; this.wrong = wrong; this.stopped = stopped; }
    }

    /**
     * `held` with everything of `given` that belongs to it and holds. Only what `joined` would take is looked at, in the order it puts them:
     * so an entry is looked at only when every step down to its signer is known or was found right. A wrong one is struck out and `joined` is
     * asked again at once: that entry, not its id, for a wrong copy may stand before the right one. `before`: wrong ones there were already.
     */
    private static Settled settled(DeviceList held, List<Entry> given, Verify verify, int before) {
        Set<Entry> right = Collections.newSetFromMap(new IdentityHashMap<>());
        List<Entry> left = new ArrayList<>(given);
        for (int wrong = before; wrong <= MAX_WRONG; wrong++) {
            DeviceList list = held.joined(left);
            Entry bad = firstWrong(list.entries.subList(held.entries.size(), list.entries.size()), right, verify);
            if (bad == null) return new Settled(list, wrong, false);
            left.removeIf(entry -> entry == bad);
        }
        left.removeIf(entry -> !right.contains(entry));
        return new Settled(held.joined(left), MAX_WRONG + 1, true);
    }

    /** The first of `entries` that does not hold; those before it are in `right` from now on, and none of these is looked at again. */
    private static Entry firstWrong(List<Entry> entries, Set<Entry> right, Verify verify) {
        for (Entry entry : entries) {
            if (right.contains(entry)) continue;
            if (!entry.isSigned(verify)) return entry;
            right.add(entry);
        }
        return null;
    }

    /**
     * `list` is the list from now on (the same object: nothing new). `refused`: how many were not well-formed, or looked at and wrong.
     * `stopped`: too many were wrong. What is in `list` holds then too, but nothing more is to be taken from that device now.
     */
    public static final class Taken {
        public final DeviceList list;
        public final int refused;
        public final boolean newer;
        public final boolean stopped;
        private Taken(Settled settled, Read read) {
            list = settled.list;
            refused = read.refused + settled.wrong;
            newer = read.newer;
            stopped = settled.stopped;
        }
    }

    /** What device `me` makes of the list `given` by device `from`; null: it takes nothing from that one. */
    public static Taken take(DeviceList held, String me, String from, Object given, Verify verify) {
        if (!isList(given, MAX_ENTRIES) || !together(held, me, from)) return null;
        Read read = new Read(given, held.ids());
        return new Taken(settled(held, read.entries, verify, 0), read);
    }

    // ------------------------------------------------------------------ coming in

    /**
     * The first list of device `me`, given by `by`, the device that let it in: of the person `root`, whole, not finished, and both of them
     * in. Else null, and the device joins nobody.
     */
    public static DeviceList firstList(Object given, String root, String me, String by, Verify verify) {
        if (!isList(given, MAX_ENTRIES)) return null;
        List<Entry> entries = new Read(given, Collections.emptySet()).entries;
        Entry open = null;
        int wrong = 0;
        for (Entry entry : entries) {
            if (entry.kind != Entry.Kind.OPEN || !entry.root.equals(root)) continue;
            if (!entry.isSigned(verify)) { if (++wrong > MAX_WRONG) return null; continue; }
            if (open != null) return null; // two beginnings
            open = entry;
        }
        if (open == null) return null;
        Settled whole = settled(DeviceList.begun(open), entries, verify, wrong);
        if (whole.stopped || !together(whole.list, me, by)) return null;
        for (Entry add : whole.list.letIn().getOrDefault(by, Collections.emptyList())) if (add.key.equals(me)) return whole.list;
        return null;
    }

    /** Why a device does not join: it or the one that lets it in is out, or this My ID is finished. */
    public enum NoJoin { REMOVED, FINISHED }

    /** Either the list of the device that joined or why it did not; the other one is null. */
    public static final class Joining {
        /** No list with both devices in it came at all. */
        static final Joining NONE = new Joining(null, null);
        public final DeviceList list;
        public final NoJoin why;
        private Joining(DeviceList list, NoJoin why) { this.list = list; this.why = why; }
    }

    /**
     * The list of device `me` once `firstList` has read what `by` gave it. `held`: what this device still has of the same person from before
     * (null: nothing); it belongs to its list again. `told`: what other devices answered when it asked for removals, each a list of
     * entries (null: nobody was asked). Those only decide whether it joins and are not kept: anybody may answer, so a device that was kicked out can spoil a join
     * this way, no more. An answer with too many wrong ones counts as none.
     */
    public static Joining joinList(DeviceList list, String me, String by, DeviceList held, List<?> told, Verify verify) {
        DeviceList all = held == null ? list : held.joined(list.entries);
        if (all.finish() != null) return new Joining(null, NoJoin.FINISHED);
        if (!together(all, me, by)) return new Joining(null, NoJoin.REMOVED);
        Set<String> known = all.ids();
        if (told != null) for (Object answer : told) if (isList(answer, MAX_ENTRIES) && spoils(all, me, by, new Read(answer, known).entries, verify)) return new Joining(null, NoJoin.REMOVED);
        return new Joining(all, null);
    }

    /** Whether `me` or `by` is out by what another device answered. */
    private static boolean spoils(DeviceList all, String me, String by, List<Entry> answer, Verify verify) {
        if (together(all.joined(answer), me, by)) return false; // not even if every signature in it held
        Settled after = settled(all, answer, verify, 0);
        return !after.stopped && !together(after.list, me, by);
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

    /**
     * The list of device `me` after `from` told it in `notice` ({ chain, removal }) that it is out; null: that does not hold, and nothing
     * changes. Everything in it has to hold, and one wrong entry ends it: first the way to `from` from the top, then the removal, then the
     * rest. So a stranger gets no further than the first step of his own way that does not hold.
     */
    public static DeviceList hear(DeviceList held, String me, String from, Object notice, Verify verify) {
        if (!(notice instanceof Map)) return null;
        Object chain = ((Map<?, ?>) notice).get("chain");
        if (!isList(chain, Entry.MAX_DEVICES)) return null;
        Entry removal = Entry.in(((Map<?, ?>) notice).get("removal"));
        if (removal == null) return null; // an entry of another kind puts nobody out: `effectOf` below
        Read read = new Read(chain, held.ids());
        if (read.refused > 0) return null;
        for (Entry entry : read.entries) if (entry.kind != Entry.Kind.ADD) return null; // another `open` is another person
        DeviceList wider = held.joined(read.entries);
        if (!together(wider, me, from)) return null;
        DeviceList next = wider.joined(Collections.singletonList(removal));
        if (next == wider || !DeviceList.effectOf(removal, next.letIn()).contains(me)) return null;
        List<Entry> order = new ArrayList<>(wider.chainOf(from));
        order.retainAll(read.entries); // what this device holds already it looked at when it came
        order.add(removal);
        for (Entry entry : read.entries) if (!order.contains(entry)) order.add(entry);
        for (Entry entry : order) if (!entry.isSigned(verify)) return null;
        return next;
    }

    // ------------------------------------------------------------------ a device that this one never heard of

    /**
     * The list of device `me` after `from`, which stands nowhere in it, showed the steps from the first device down to itself; null: they do
     * not hold, or lead to nobody new. So a device gets known here that came in while this one was off, by one that is gone since. Only
     * `add`s are taken, and only those on its own way. Whether `from` is in by the result is for `give` to say, and only then it is kept.
     */
    public static DeviceList meet(DeviceList held, String me, String from, Object way, Verify verify) {
        if (!isList(way, PersonProof.MAX_LINKS)) return null;
        DeviceList.Standing standing = held.standing();
        if (standing.finished != null || !standing.in.contains(me) || standing.ever.contains(from)) return null;
        Read read = new Read(way, held.ids());
        if (read.refused > 0) return null;
        for (Entry entry : read.entries) if (entry.kind != Entry.Kind.ADD) return null; // another `open` is another person
        List<Entry> chain = held.joined(read.entries).chainOf(from);
        if (chain == null) return null;
        List<Entry> steps = new ArrayList<>(chain);
        steps.retainAll(read.entries);
        if (steps.isEmpty()) return null;
        for (Entry entry : steps) if (!entry.isSigned(verify)) return null;
        return held.joined(steps);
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
