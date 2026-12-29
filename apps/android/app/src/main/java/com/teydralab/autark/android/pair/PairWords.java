// Owns: what the pairing screens say: where the ID to enter stands, what the wait begins with, what a QR code or join code from outside
// does before it goes on, and, while My ID is on, what to do with a person's own My ID, which joins no company. A phone without a company has no profile menu yet, so it hears of the Company ID first (`first`).
// Pure Java (no android.*), so the host tests run it. Never: reads a code for joining (ConnectionAddress).
package com.teydralab.autark.android.pair;

import com.teydralab.autark.android.ConnectionAddress;
import com.teydralab.autark.android.person.PersonProof;
import com.teydralab.autark.android.relay.Invite;

final class PairWords {
    private static final String FIRST = "Join your first company with its Company ID";
    private static final String THEN = "Already in it? Under “Create new account”, type your name as it stands there and tap “I'm already in this company”. After that, My ID in the profile menu links your other devices.";

    private PairWords() {}

    /** Under the title of the first level and of "Enter ID". */
    static String help(boolean first) {
        return first ? FIRST + " (on a PC under Team, +, in older versions under Settings › Devices) or a join code you were sent. " + THEN
            : "Use a Company ID (Team, +), a join code you were sent, or an older My ID from the profile menu of your PC. Older versions show both IDs in Settings › Devices. If My ID is in your profile menu here, link your own devices there.";
    }

    /** The wait's first line, before any device answered. `code`: PairTarget's text. */
    static String asking(String code) {
        return !ConnectionAddress.whole(code) ? "Finding a device of the company…"
            : Invite.looksLikeOne(code) ? "Joining the company…" : "Asking the device that shows this QR code…";
    }

    /** Before a code goes on that another app opened or the person pasted. */
    static String offered(String code) {
        return (Invite.looksLikeOne(code) ? "This join code adds this phone to a company at once. It works one time."
            : "This QR code adds this phone to a company. Someone there presses Accept next.") + " Go on only if it came from your own company.";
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