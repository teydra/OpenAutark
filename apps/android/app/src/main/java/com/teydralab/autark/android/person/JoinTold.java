// What a new device asks everybody else who answered before it takes the one that proved the digits (My ID, joining), as the desktop's
// runtime/person/join/told.ts: "do you know that this one was removed?" The older device cannot know it itself while it was off.
// The answer holds everything to check it alone: the ways from the first device to the one that removed and to the one that is out, and the
// removal. Every device that answers may say it, also one that is out itself.
// Owns: the answer, both ways. Never: who is asked, how many and how long (JoinRequest), what the list says at the end (Taking.joinList).
package com.teydralab.autark.android.person;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

final class JoinTold {
    /** Two ways of the longest length and the removal. */
    static final int MOST = 2 * PersonProof.MAX_LINKS + 2;

    private JoinTold() {}

    /** What a device with the list `held` answers about `key`; empty: it knows of no removal. */
    static List<Entry> goneOf(DeviceList held, String key) {
        Taking.Notice notice = Taking.noticeFor(held, key);
        if (notice == null) return Collections.emptyList();
        Set<Entry> all = new LinkedHashSet<>(notice.chain);
        List<Entry> way = held.chainOf(key);
        if (way != null) all.addAll(way);
        all.add(notice.removal);
        return new ArrayList<>(all);
    }

    /** Whether that answer proves that `by` is out of the My ID `root`. A single wrong entry, and it counts as none. */
    static boolean saysOut(Object answer, String root, String by, Verify verify) {
        if (!(answer instanceof List) || ((List<?>) answer).size() < 2 || ((List<?>) answer).size() > MOST) return false;
        List<Entry> entries = new ArrayList<>();
        Entry open = null;
        for (Object value : (List<?>) answer) {
            Entry entry = Entry.in(value);
            if (entry == null || !entry.root.equals(root) || !entry.isSigned(verify)) return false;
            if (entry.kind == Entry.Kind.OPEN) {
                if (open != null) return false;
                open = entry;
            }
            entries.add(entry);
        }
        return open != null && Taking.cannotJoin(DeviceList.begun(open).joined(entries), by) == Taking.NoJoin.REMOVED;
    }
}
