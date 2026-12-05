// Owns: which of the bubble's stored recipients a Forget of one company drops (N5, 4.12.2026): that company's own target and
// its title – found by the device id it began with (ForgetJournal, else its row) – and none of another company's. Pure: the
// app removes the keys this names (dropNow: on the disk before it says so), a host test runs the same decision on a map.
// Never: depends on Android, says "dropped" before the keys are on the disk, or names a key of a company that stays paired.
package com.teydralab.autark.android;

import com.teydralab.autark.android.phoneuse.BubbleTarget;
import java.util.Collection;
import java.util.List;

final class ForgetTargets {
    private ForgetTargets() {}

    /** The device id of the forgotten `company`: the one its Forget began with (the list may no longer have it), else its row's, else null. */
    static String deviceOf(ForgetJournal journal, Companies rows, String company) {
        String begun = journal.deviceOf(company);
        return begun != null ? begun : rows.deviceIdOf(company);
    }

    /** The keys of the bubble's prefs `keys` that go with `company`; the other companies' device ids are those still in `rows`. */
    static List<String> drop(Collection<String> keys, ForgetJournal journal, Companies rows, String company) {
        return BubbleTarget.forgetKeys(keys, deviceOf(journal, rows, company), rows.deviceIdsExcept(company));
    }

    /** The bubble's recipient prefs (SharedPreferences "todo_button" in the app, a map in host tests). */
    interface Bubble {
        Collection<String> keys();
        /** Removes `keys` (none is fine) and toggles DiskCommit.KEY in one step and at once (SharedPreferences.commit), so the
         *  whole in-memory state is written; true once it is on the disk. */
        boolean removeNow(List<String> keys);
    }

    /** N5 commit order: the forgotten company's recipient leaves the disk, and only a true here lets the Forget's journal end
     *  (ForgetJournal.endedWhen) – an apply() could be lost with the process after the journal was already closed, and nothing would
     *  ever drop the key again. Always a commit, also with nothing left to drop: after a commit that failed, the keys are gone
     *  from memory but not from the disk, and only a write of the memory state (DiskCommit) proves them gone. Repeatable: a journal
     *  left open finds the same keys at the next start. */
    static boolean dropNow(Bubble bubble, ForgetJournal journal, Companies rows, String company) {
        return bubble.removeNow(drop(bubble.keys(), journal, rows, company));
    }
}
