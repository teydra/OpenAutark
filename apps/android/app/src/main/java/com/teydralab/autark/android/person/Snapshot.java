// Owns: what the record holds at one moment, unchangeable.
package com.teydralab.autark.android.person;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

public final class Snapshot {
    /** `seen`: when this phone first saw an entry, by its own clock. `before`: it was there when this phone came in. */
    public static final class Seen {
        public final long seen;
        public final boolean before;
        Seen(long seen, boolean before) { this.seen = seen; this.before = before; }
    }

    /** One My ID: its entries, and by Entry.id() the day of each. */
    static final class Kept {
        final DeviceList list;
        final Map<String, Seen> days;
        Kept(DeviceList list, Map<String, Seen> days) { this.list = list; this.days = Collections.unmodifiableMap(days); }
    }

    static final Snapshot EMPTY = new Snapshot(null, null, new LinkedHashMap<>());

    /** The key this phone is in with. */
    final KeyRow now;
    /** Made for a join that is not through; with `root` and `by` once it was shown to `by`. */
    final KeyRow next;
    /** By R, the entries of each My ID this phone was ever in. */
    final Map<String, Kept> lists;

    Snapshot(KeyRow now, KeyRow next, Map<String, Kept> lists) {
        this.now = now;
        this.next = next;
        this.lists = Collections.unmodifiableMap(lists);
    }

    /** The My ID that `now` is in; a record without it is damaged (PersonRecord). */
    Kept mine() { return lists.get(now.root); }
}
