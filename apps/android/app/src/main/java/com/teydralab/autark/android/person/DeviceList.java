// Owns: who belongs to a person's devices ("My ID", 23.12.2026): the rule over the entries, joining two lists, the limits, as the
// desktop's apps/desktop/src/shared/person/list.ts, where the why of every rule stands (vectors: test/person/PersonVectorsTest):
// 1. Ever in is every device with a chain of `add` from the first one. Removals play no part here.
// 2. A `remove` counts when its signer was ever in, also when the signer is out by now. It takes out the keys it names and everything
//    they let in, further and further down; the walk stops at the signer and at the keys it says stay.
// 3. A `leave` takes out the one who signs it, nobody else.
// 4. In is ever in, minus all of that. Nothing asks for the order.
// A list that reaches a limit is finished: it takes nothing more, and nobody is let in or trusted by it.
// Never: checks a signature (Entry), decides from whom entries are taken (Taking).
package com.teydralab.autark.android.person;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** The entries of one person as a device holds them, each checked and of one R; the first one is `open`. It never changes. */
public final class DeviceList {
    /** Removals one device may sign; the one that reaches it finishes this My ID. */
    public static final int MAX_REMOVALS = 50;
    /** Removals in the whole list; reaching it finishes this My ID too. */
    public static final int MAX_REMOVALS_ALL = 400;

    /** The limit a finished list reached. */
    public enum Finish { DEVICES, REMOVALS }

    /** `finished` (null: it is not): then `in` is only what the list last said, and nobody in it may be trusted any more. */
    public static final class Standing {
        public final String root;
        public final String first;
        public final Set<String> ever;
        public final Set<String> in;
        public final Finish finished;
        Standing(Entry open, Set<String> ever, Set<String> in, Finish finished) {
            root = open.root;
            first = open.key;
            this.ever = Collections.unmodifiableSet(ever);
            this.in = Collections.unmodifiableSet(in);
            this.finished = finished;
        }
    }

    public final List<Entry> entries;

    private DeviceList(List<Entry> entries) { this.entries = Collections.unmodifiableList(new ArrayList<>(entries)); }

    // ------------------------------------------------------------------ who is in

    private Entry open() { return entries.get(0); }

    /** Every device with those it let in, in the order the entries stand. */
    Map<String, List<Entry>> letIn() { return letIn(entries); }

    private static Map<String, List<Entry>> letIn(List<Entry> entries) {
        Map<String, List<Entry>> lets = new HashMap<>();
        for (Entry entry : entries) if (entry.kind == Entry.Kind.ADD) lets.computeIfAbsent(entry.by, by -> new ArrayList<>()).add(entry);
        return lets;
    }

    private static List<Entry> of(Map<String, List<Entry>> lets, String key) { return lets.getOrDefault(key, Collections.emptyList()); }

    /** Every device with a chain of `add` from `first`, each with the entry that reached it (the first one: null), nearest first. */
    private static Map<String, Entry> reached(String first, Map<String, List<Entry>> lets) {
        Map<String, Entry> found = new LinkedHashMap<>();
        List<String> walk = new ArrayList<>();
        found.put(first, null);
        walk.add(first);
        for (int i = 0; i < walk.size(); i++) {
            for (Entry add : of(lets, walk.get(i))) if (!found.containsKey(add.key)) { found.put(add.key, add); walk.add(add.key); }
        }
        return found;
    }

    /** Everyone `removal` takes out, whoever is in or out already. */
    static Set<String> effectOf(Entry removal, Map<String, List<Entry>> lets) { return effectOf(removal.by, removal.out, removal.stay, lets); }

    static Set<String> effectOf(String by, List<String> out, List<String> stay, Map<String, List<Entry>> lets) {
        Set<String> stop = new HashSet<>(stay);
        stop.add(by);
        Set<String> gone = new LinkedHashSet<>(out);
        List<String> walk = new ArrayList<>(gone);
        for (int i = 0; i < walk.size(); i++) {
            for (Entry add : of(lets, walk.get(i))) if (!stop.contains(add.key) && gone.add(add.key)) walk.add(add.key);
        }
        return gone;
    }

    /** Who was ever in, who is in, and whether the list is finished. */
    public Standing standing() {
        Map<String, List<Entry>> lets = letIn();
        Set<String> ever = new LinkedHashSet<>(reached(open().key, lets).keySet());
        Set<String> now = new LinkedHashSet<>(ever);
        for (Entry entry : entries) {
            if (entry.kind == Entry.Kind.LEAVE) now.remove(entry.by);
            else if (entry.kind == Entry.Kind.REMOVE) for (String key : effectOf(entry, lets)) now.remove(key); // its signer was ever in, or `joined` had left it out
        }
        return new Standing(open(), ever, now, finish());
    }

    /** From the first device down to `key`: `open`, then the `add` of every step. The shortest way; null: never in. */
    public List<Entry> chainOf(String key) {
        Map<String, Entry> found = reached(open().key, letIn());
        if (!found.containsKey(key)) return null;
        List<Entry> chain = new ArrayList<>();
        for (Entry step = found.get(key); step != null; step = found.get(step.by)) chain.add(step);
        chain.add(open());
        Collections.reverse(chain);
        return chain;
    }

    // ------------------------------------------------------------------ the limits

    /** Counts what a list holds against its limits, entry by entry. */
    private static final class Limits {
        private int adds;
        private int removals;
        private int most;
        private final Map<String, Integer> signed = new HashMap<>();

        Limits(List<Entry> entries) { for (Entry entry : entries) count(entry); }

        void count(Entry entry) {
            if (entry.kind == Entry.Kind.ADD) adds++;
            if (entry.kind != Entry.Kind.REMOVE) return;
            removals++;
            signed.merge(entry.by, 1, Integer::sum);
            most = Math.max(most, by(entry.by));
        }

        int by(String key) { return signed.getOrDefault(key, 0); }

        Finish reached() {
            if (adds >= Entry.MAX_ADDS) return Finish.DEVICES;
            return most >= MAX_REMOVALS || removals >= MAX_REMOVALS_ALL ? Finish.REMOVALS : null;
        }
    }

    public Finish finish() { return new Limits(entries).reached(); }

    /** How many more devices may be let in before this My ID is finished; the one that would finish it is not counted. */
    public int room() {
        Limits limits = new Limits(entries);
        return limits.reached() != null ? 0 : Entry.MAX_ADDS - 1 - limits.adds;
    }

    /** Whether `me` may sign one more removal without finishing this My ID with it: then the others would go on trusting the one it removes. */
    public boolean mayRemove(String me) {
        Limits limits = new Limits(entries);
        return limits.reached() == null && limits.by(me) < MAX_REMOVALS - 1 && limits.removals < MAX_REMOVALS_ALL - 1;
    }

    // ------------------------------------------------------------------ making a list

    /** A list that begins with `open`. */
    public static DeviceList begun(Entry open) {
        if (open.kind != Entry.Kind.OPEN) throw new IllegalArgumentException("A person's list begins with its first device.");
        return new DeviceList(Collections.singletonList(open));
    }

    Set<String> ids() { return idsOf(entries); }

    private static Set<String> idsOf(List<Entry> entries) {
        Set<String> ids = new HashSet<>();
        for (Entry entry : entries) ids.add(entry.id());
        return ids;
    }

    /**
     * This list with everything of `given` that belongs to it. Left out: another person's entries, a second `open`, an `add` that lets the
     * first device in again (it could make a ring), and what was signed by a device that was never in. It looks at no signature: whoever
     * keeps what comes out has checked it. This same object comes back when there is nothing new, and when the list is finished.
     */
    public DeviceList joined(List<Entry> given) {
        Entry open = open();
        Limits limits = new Limits(entries);
        if (limits.reached() != null) return this;
        Set<String> known = ids();
        Set<Entry> news = new LinkedHashSet<>();
        for (Entry entry : given) {
            if (!entry.root.equals(open.root) || letsIn(entry, open.key)) continue; // a second `open` has no signer, so it stays out below
            if (known.add(entry.id())) news.add(entry);
        }
        List<Entry> all = new ArrayList<>(entries);
        all.addAll(news);
        Map<String, List<Entry>> lets = letIn(all);
        Set<String> ever = reached(open.key, lets).keySet();
        // Nearest first, so that a list cut off at a limit is closed as well: every signer in it was ever in.
        List<Entry> next = new ArrayList<>();
        for (String key : ever) for (Entry add : of(lets, key)) if (news.contains(add)) next.add(add);
        for (Entry entry : news) if (entry.kind != Entry.Kind.ADD && ever.contains(entry.by)) next.add(entry);
        List<Entry> held = new ArrayList<>(entries);
        for (Entry entry : next) {
            held.add(entry);
            limits.count(entry);
            if (limits.reached() != null) break;
        }
        return held.size() == entries.size() ? this : new DeviceList(held);
    }

    private static boolean letsIn(Entry entry, String key) { return entry.kind == Entry.Kind.ADD && entry.key.equals(key); }

    /** A list as this device stored it, each entry checked; null when `joined` could not have made it. */
    public static DeviceList restored(List<Entry> entries) {
        if (entries.isEmpty() || entries.get(0).kind != Entry.Kind.OPEN || idsOf(entries).size() != entries.size()) return null;
        DeviceList list = new DeviceList(entries);
        Entry open = list.open();
        Set<String> ever = reached(open.key, list.letIn()).keySet();
        for (Entry entry : list.entries.subList(1, entries.size())) {
            if (!entry.root.equals(open.root) || !ever.contains(entry.by) || letsIn(entry, open.key)) return null; // a second `open` has no signer
        }
        return list;
    }
}
