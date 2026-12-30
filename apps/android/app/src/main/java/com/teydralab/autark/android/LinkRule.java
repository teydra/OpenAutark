// Owns: which companies' links may open, with a screen or without one (MainActivity.linkAll): every company this phone is paired
// with (30.12.2026, until then only the current one), except one whose Forget is owed, one the person left and one that a
// Delete… is taking away. Nothing opens by itself while the app did just crash. The next start with a screen settles those
// first (MainActivity.start).
// Never: opens a link, or knows whether one runs.
package com.teydralab.autark.android;

import java.util.ArrayList;
import java.util.List;

final class LinkRule {
    private LinkRule() { }

    /** `leaving`: the wishes whose Forget has not begun (LeaveWishes.unfinished); `deleting`: a Delete… that waits, or null. */
    static List<String> opens(Companies rows, ForgetJournal owed, List<LeaveWishes.Wish> leaving, String deleting, boolean crashed) {
        List<String> out = new ArrayList<>();
        if (crashed || owed.leftover() != null) return out;
        out.addAll(rows.linkable());
        out.remove(deleting);
        for (LeaveWishes.Wish wish : leaving) out.remove(wish.id);
        return out;
    }
}
