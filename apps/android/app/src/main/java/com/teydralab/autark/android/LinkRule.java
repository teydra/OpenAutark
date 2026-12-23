// Owns: whether the current company's link may open by itself, without a screen (MainActivity.linkBehind): a company is there, no
// Forget is owed, the person did not leave this company, and the app did not just crash. The next start with a screen settles
// those first (MainActivity.start).
// Never: opens a link, or knows whether one runs.
package com.teydralab.autark.android;

import java.util.List;

final class LinkRule {
    private LinkRule() { }

    /** `leaving`: the wishes whose Forget has not begun (LeaveWishes.unfinished); `deleting`: a Delete… that waits, or null. */
    static boolean opens(Companies rows, ForgetJournal owed, List<LeaveWishes.Wish> leaving, String deleting, boolean crashed) {
        String company = rows.currentId();
        if (crashed || rows.current() == null || owed.leftover() != null || company.equals(deleting)) return false;
        for (LeaveWishes.Wish wish : leaving) if (company.equals(wish.id)) return false;
        return true;
    }
}
