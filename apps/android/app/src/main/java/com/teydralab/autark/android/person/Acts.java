// Owns: what the person presses about the list of their devices (My ID, 24.12.2026) and what is noted beside it, and when this phone speaks
// at all, as the desktop's runtime/person/service.ts, without its connections: taking a device out, leaving, beginning.
// - A removal is noted with nobody that knows of it. Whoever sends the list back with it in is noted as one that does (Line); the page shows
//   who still trusts the removed device.
// - No phone begins by itself, not even one that is alone: two first devices would be two people. It waits for the person's press.
// Never: who may press (the page of this app alone), telling the others (Line), the connections.
package com.teydralab.autark.android.person;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;

public final class Acts {
    /** QUIET: it says nothing to anybody. SPEAK_ANEW: with a new key if there is none, because it waits for a list that lets that key in. */
    public enum Start { QUIET, SPEAK, SPEAK_ANEW }

    /** So long a phone that left goes on telling those that do not know it, from the day it saw its own leaving first. Some may have heard it
     *  from another device and give this phone no line any more, and some may never come back. */
    static final long TELLS_MS = 30 * 24 * 60 * 60 * 1000L;

    private final Speaker speaker;
    private final Notes notes;

    public Acts(Speaker speaker, Notes notes) { this.speaker = speaker; this.notes = notes; }

    /** Whether this phone speaks as soon as the app runs: it is in a My ID, it left one and still has somebody to tell, or its word to join went out. */
    public static Start start(Look look, Notes notes, long now) {
        if (look.is == Look.Is.IN) return Start.SPEAK;
        if (look.joinsBy != null) return Start.SPEAK_ANEW;
        return look.is == Look.Is.LEFT && tellsFor(look, notes.read(), now) > 0 ? Start.SPEAK : Start.QUIET;
    }

    /** Time left to speak, in milliseconds. Joining again has no deadline, nor can one be set without the day of leaving. */
    static long tellsFor(Look look, Notes.Kept kept, long now) {
        if (look.joinsBy != null) return Long.MAX_VALUE;
        Entry leaving = look.list == null || look.me == null ? null : Whom.leaveOf(look.list, look.me);
        if (leaving == null) return 0;
        Snapshot.Seen day = look.days.get(leaving.id());
        long left = day == null ? Long.MAX_VALUE : Math.min(TELLS_MS, TELLS_MS - (now - day.seen)); // a clock that was set back makes it no longer
        return left > 0 && !Whom.of(look, kept, now).pins.isEmpty() ? left : 0;
    }

    /**
     * The app can end between an entry and the note beside it. Without the note nobody is ever noted as knowing of that removal, and the page
     * would show for good that the others still trust the device. Writes only when one is missing.
     */
    static void mend(Look look, Notes notes) {
        if (look.is != Look.Is.IN && look.is != Look.Is.LEFT) return;
        List<String> missing = new ArrayList<>();
        Map<String, List<String>> knows = notes.read().knows;
        for (Entry entry : look.list.entries) {
            if (entry.kind != Entry.Kind.REMOVE && entry.kind != Entry.Kind.LEAVE || !entry.by.equals(look.me)) continue;
            if (!knows.containsKey(Line.entryId(entry))) missing.add(Line.entryId(entry));
        }
        if (!missing.isEmpty()) notes.change("mend", kept -> { for (String id : missing) kept.knows.putIfAbsent(id, new ArrayList<>()); });
    }

    /**
     * Before "Yes, this is my first device": throws when it must not happen. True: the phone is in a My ID and leaves that first.
     * `silent`: why its key does not open, null when it does. A sealed one may open in a minute, and a copied one may only seem to be gone,
     * while a new beginning drops it for good. So it takes `instead` to go on without it: the person saw that there is one.
     */
    public static boolean leavesFirst(Look look, PersonStore.Silent silent, boolean instead, boolean joining) {
        if (look.is == Look.Is.NEWER) throw new RecordError(RecordError.Unusable.NEWER);
        if (joining) throw PersonError.refuse("This phone is joining a My ID right now.");
        if (silent == PersonStore.Silent.SEALED && !instead) throw PersonError.shut();
        if (look.is != Look.Is.IN) return false;
        if (!instead) throw PersonError.refuse("This phone already has a My ID.");
        return silent == null; // without its key it cannot sign that it leaves
    }

    /** Begins a My ID of its own, with this phone as the first device. After a record that cannot be used the old one goes first. */
    public static void begin(Speaker speaker, Look look) {
        if (look.is == Look.Is.LOST || look.is == Look.Is.DAMAGED) speaker.startOver();
        speaker.begin(false);
    }

    /**
     * Takes a device out, with those that only it let in. `mine`: the ones of them the person keeps; `asked`: the ones the page named.
     * Null: done. CHANGED: another list came meanwhile, so ask again. FULL: one more would finish the My ID, and a finished list goes to
     * nobody: the others would go on trusting the removed one.
     */
    public Speaker.NotRemoved remove(String key, List<String> mine, List<String> asked) {
        Speaker.Removed removed = speaker.remove(key, mine, asked);
        if (removed.why == Speaker.NotRemoved.NOTHING) throw new PersonError("not_found", "This device is not in your list any more.");
        if (removed.entry != null) signed(removed.entry);
        return removed.why;
    }

    /** This phone leaves its My ID. The returned id is what `known` asks for. */
    public String leave() { return signed(speaker.leave()); }

    /** Whether every one of `there` knows of this leaving, or its line has ended: whoever hears that this phone left ends its line. */
    public boolean known(String id, List<String> there, Predicate<String> online) {
        List<String> knows = notes.read().knows.get(id);
        for (String key : there) if ((knows == null || !knows.contains(key)) && online.test(key)) return false;
        return true;
    }

    private String signed(Entry entry) {
        String id = Line.entryId(entry);
        notes.change("signed " + id, kept -> kept.knows.put(id, new ArrayList<>()));
        return id;
    }
}
