// Owns: what this phone is by its record, as the desktop's runtime/person/look.ts. Needs no key to be open. Never: a word for the page (View).
package com.teydralab.autark.android.person;

import java.util.Collections;
import java.util.Map;

public final class Look {
    /**
     * NONE: never had a My ID. IN: one of its devices. LEFT: it went itself. OUT: another device removed it. FINISHED: this My ID reached
     * a limit and nobody trusts by it any more. The rest: the record itself (RecordError).
     */
    public enum Is { NONE, IN, LEFT, OUT, FINISHED, LOST, DAMAGED, NEWER }

    public final Is is;
    /** This phone's key, the person it is of, and that person's list as last known here; null without one. */
    public final String me;
    public final String root;
    public final DeviceList list;
    /** By Entry.id(): when this phone first saw it, never a date somebody else named. */
    public final Map<String, Snapshot.Seen> days;
    /** A join that is not through; null: none. With `joinsBy`, that device may already have let `joins` in: ask it for the list again. */
    public final String joins;
    public final String joinsRoot;
    public final String joinsBy;

    private Look(Is is, Snapshot from) {
        this.is = is;
        Snapshot.Kept mine = from.now == null ? null : from.mine();
        me = mine == null ? null : from.now.key;
        root = mine == null ? null : from.now.root;
        list = mine == null ? null : mine.list;
        days = mine == null ? Collections.emptyMap() : mine.days;
        joins = from.next == null ? null : from.next.key;
        joinsRoot = from.next == null ? null : from.next.root;
        joinsBy = from.next == null ? null : from.next.by;
    }

    static Look of(PersonRecord.Looked looked) {
        return looked.why != null ? new Look(Is.valueOf(looked.why.name()), Snapshot.EMPTY) : of(looked.here == null ? Snapshot.EMPTY : looked.here);
    }

    static Look of(Snapshot here) { return new Look(here.now == null ? Is.NONE : isOf(here.mine().list, here.now.key), here); }

    private static Is isOf(DeviceList list, String me) {
        DeviceList.Standing standing = list.standing();
        if (standing.finished != null) return Is.FINISHED;
        if (standing.in.contains(me)) return Is.IN;
        for (Entry entry : list.entries) if (entry.kind == Entry.Kind.LEAVE && entry.by.equals(me)) return Is.LEFT;
        return Is.OUT;
    }
}
