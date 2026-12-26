// Whom this phone keeps in touch with (My ID, 24.12.2026), as the desktop's runtime/person/whom.ts: the devices that are in; those that are
// out and have not heard it; and, for a phone that left by itself, the ones that do not know yet. The meeting server takes MOST of them and
// brings two devices together only when each names the other.
// A person with more than that is rare, but a stolen device can let in two hundred keys, and none of the others may be crowded out for good.
// So then the first half stays: the devices that are in, longest known here first. The rest share the other half and change places every
// TURN_MS. Which ones come up is a number both sides of a pair work out alike (`drawn`), so they name each other at the same time.
// Owns: that choice. Never: who is in (DeviceList), the lines.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class Whom {
    /** What the meeting server takes as one device's peers. */
    public static final int MOST = 64;
    public static final long TURN_MS = 600_000;

    public static final class Pin {
        public final String fp;
        public final String pub;
        Pin(String pub) { this.pub = pub; this.fp = fingerprintOf(pub); }
    }

    /** This phone's key and its fingerprint; "" without a record. */
    public final String me;
    public final String fp;
    /** Those that are in first. */
    public final List<Pin> pins;
    /** Who is in, by this phone's list. */
    public final Set<String> there;
    /** For a phone that is in: who left by itself. No pin, but a line that stands with it may end in peace (Links). */
    public final Set<String> left;
    /** When others come up; 0: there is room for all. */
    public final long next;
    /** This phone left and is not joining again: the pins are those that do not know it yet. */
    public final boolean leaves;

    private Whom(String me, List<String> keys, Set<String> there, Set<String> left, long next, boolean leaves) {
        this.me = me;
        this.fp = me.isEmpty() ? "" : fingerprintOf(me);
        List<Pin> some = new ArrayList<>();
        for (String key : keys) some.add(new Pin(key));
        this.pins = Collections.unmodifiableList(some);
        this.there = there;
        this.left = left;
        this.next = next;
        this.leaves = leaves;
    }

    public static Whom of(Look look, Notes.Kept kept, long now) {
        String me = look.me == null ? "" : look.me;
        if (look.list == null || me.isEmpty()) return new Whom(me, Collections.emptyList(), Collections.emptySet(), Collections.emptySet(), 0, false);
        DeviceList.Standing standing = look.list.standing();
        Set<String> left = new HashSet<>();
        if (standing.finished == null && standing.in.contains(me)) for (String key : standing.ever) if (!standing.in.contains(key) && wentItself(look.list, key)) left.add(key);
        boolean leaves = !standing.in.contains(me) && look.joinsBy == null;
        List<String> keys = standing.finished != null ? Collections.emptyList() : keysOf(look.list, standing, me, kept);
        if (keys.size() <= MOST) return new Whom(me, keys, standing.in, left, 0, leaves);
        Map<String, Long> seen = new HashMap<>();
        for (Entry entry : look.list.entries) if (entry.kind == Entry.Kind.OPEN || entry.kind == Entry.Kind.ADD) {
            Snapshot.Seen day = look.days.get(entry.id());
            seen.merge(entry.key, day == null ? 0 : day.seen, Math::min);
        }
        List<String> stay = new ArrayList<>();
        for (String key : keys) if (standing.in.contains(key)) stay.add(key);
        stay.sort(Comparator.comparingLong(key -> seen.getOrDefault(key, 0L))); // of the same day: nearest to the first device
        if (stay.size() > MOST / 2) stay = new ArrayList<>(stay.subList(0, MOST / 2));
        long turn = Math.floorDiv(now, TURN_MS);
        Map<String, String> drawn = new HashMap<>();
        List<String> rest = new ArrayList<>();
        Set<String> staying = new HashSet<>(stay);
        for (String key : keys) if (!staying.contains(key)) { rest.add(key); drawn.put(key, drawn(me, key, turn)); }
        rest.sort(Comparator.comparing(drawn::get));
        stay.addAll(rest.subList(0, MOST - stay.size()));
        return new Whom(me, stay, standing.in, left, (turn + 1) * TURN_MS, leaves);
    }

    private static List<String> keysOf(DeviceList list, DeviceList.Standing standing, String me, Notes.Kept kept) {
        List<String> keys = new ArrayList<>();
        for (String key : standing.in) if (!key.equals(me)) keys.add(key);
        if (standing.in.contains(me)) {
            for (String key : standing.ever) if (!key.equals(me) && !standing.in.contains(key) && !kept.told.containsKey(key) && !wentItself(list, key)) keys.add(key);
            return keys;
        }
        Entry leaving = leaveOf(list, me);
        if (leaving == null) return Collections.emptyList();
        List<String> knows = kept.knows.get(Line.entryId(leaving));
        if (knows != null) keys.removeAll(knows);
        return keys;
    }

    /** The same on both sides: SHA-256, in hex, of the two keys in their order as text and the number of the turn, a line each. */
    static String drawn(String one, String other, long turn) {
        boolean first = one.compareTo(other) <= 0;
        return Crypto.hex(Crypto.sha256(Crypto.utf8((first ? one : other) + "\n" + (first ? other : one) + "\n" + turn)));
    }

    static String fingerprintOf(String pub) { return Crypto.fingerprint(Crypto.fromB64url(pub)); }

    static Entry leaveOf(DeviceList list, String key) {
        for (Entry entry : list.entries) if (entry.kind == Entry.Kind.LEAVE && entry.by.equals(key)) return entry;
        return null;
    }

    /** It went by itself, and nobody took it out as well. */
    static boolean wentItself(DeviceList list, String key) { return leaveOf(list, key) != null && !isTakenOut(list, key); }

    static boolean isTakenOut(DeviceList list, String key) {
        for (Entry entry : list.entries) if (entry.kind == Entry.Kind.REMOVE && entry.out.contains(key)) return true;
        return false;
    }
}
