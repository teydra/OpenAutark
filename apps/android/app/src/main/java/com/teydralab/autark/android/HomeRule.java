// Owns: when the app's own page of the person stands on a phone without a company (28.12.2026), who may ask it something and what the app
// hears from it. Pure. ON is the desktop's HOME_ON (shared/model/my-id.ts) and counts only together with person/Parts.ON.
// Never: a view, a port, a file.
package com.teydralab.autark.android;

import com.teydralab.autark.android.person.Parts;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

final class HomeRule {
    static final boolean ON = true;
    /** Below the companies' ports (they count up from 47920), so that the page's address stays the same. */
    static final int PORT = 47919;
    static final String PATH = "/?home";
    /** The longest from the load to the page's own word that it is drawn. */
    static final long READY_MS = 10_000;
    /** What a call gets that may only come from the home itself. */
    static final String NOT_HERE = "not here";

    /** What the app takes from the home's page: nothing that needs a company, and of calls only that one with a friend has its sound. `switch` opens one just loaded here. */
    private static final Set<String> TAKEN = new HashSet<>(Arrays.asList(
        "home", "myId", "myId.pad", "myId.friendTalk", "offers", "offerAdd", "switch", "usage", "beta", "colors", "haptic"));

    private HomeRule() {}

    static boolean on() { return on(ON, Parts.ON); }

    static boolean on(boolean home, boolean myId) { return home && myId; }

    /** No chosen company (including after a user's last removal) opens the picker, never on an agent screen.
     *  `silent`: the page said nothing in this run of the app, so the pairing screen stays. */
    static boolean opens(String current, String agentScreen, boolean silent) {
        return current == null && agentScreen == null && !silent;
    }

    /** Whether the page the app talks to is the home's: its entrance stands, no company is linked, and the address is the entrance's. */
    static boolean stands(String entrance, boolean linked, String origin) {
        return entrance != null && !linked && entrance.equals(origin);
    }

    static final long NEVER = -1, REST_MS = 60_000;

    /** Whether a page whose process ended opens again: only one that had stood, and not twice within REST_MS. */
    static boolean again(boolean stood, long now, long before) { return stood && (before == NEVER || now - before >= REST_MS); }

    /** Whether a link's report still counts: only from the company whose link stands now. One that waited while its link went
     *  (a removal, a switch) would tell the home's page that a company is there. */
    static boolean counts(String from, String linked) { return linked != null && linked.equals(from); }

    static final int NOBODY = -1;

    /** Android made the screen anew: whether the menu opens at once, without asking who. Only for the user who `stood` there, is
     *  still the selected one and still known on this phone. */
    static boolean stays(int stood, int selected, boolean known) { return stood != NOBODY && stood == selected && known; }

    static boolean takes(String kind) { return TAKEN.contains(kind); }
}
