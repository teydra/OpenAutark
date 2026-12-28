// Owns: what the pairing screens say while My ID is on: where the ID to enter stands, and what to do with a person's own My ID, which
// joins no company. A phone without a company has no profile menu yet, so it hears of the Company ID first (`first`).
// Pure Java (no android.*), so the host tests run it. Never: reads a code for joining (ConnectionAddress).
package com.teydralab.autark.android.pair;

import com.teydralab.autark.android.ConnectionAddress;
import com.teydralab.autark.android.person.PersonProof;

final class PairWords {
    private static final String FIRST = "Join your first company with its Company ID";
    private static final String THEN = "Already in it? Under “Create new account”, type your name as it stands there and tap “I'm already in this company”. After that, My ID in the profile menu links your other devices.";

    private PairWords() {}

    /** Under the title of the first level and of "Enter ID". */
    static String help(boolean first) {
        return first ? FIRST + " (on a PC under Team, +, in older versions under Settings › Devices). " + THEN
            : "Use a Company ID (Team, +) or an older My ID from the profile menu of your PC. Older versions show both in Settings › Devices. If My ID is in your profile menu here, link your own devices there.";
    }

    /** Why a scanned, picked, pasted or typed text joins nothing here; `other` where it is neither a My ID nor a damaged link. */
    static String refusal(String text, boolean first, String other) {
        String digits = text == null ? "" : text.replaceAll("[\\s-]", "");
        String damaged = ConnectionAddress.incomplete(text);
        if (damaged != null) return damaged;
        String mine = PersonProof.isNumber(digits) ? ConnectionAddress.MY_ID_WORDS : ConnectionAddress.refused(text, null);
        if (mine == null) return other;
        return first ? mine + " " + FIRST + ". " + THEN : "Use this My ID in your profile menu if available. Here, use a Company ID.";
    }
}