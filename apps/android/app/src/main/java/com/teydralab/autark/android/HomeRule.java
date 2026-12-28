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

    /** What the app takes from the home's page: nothing that needs a company, a call or a microphone. `switch` opens one just loaded here. */
    private static final Set<String> TAKEN = new HashSet<>(Arrays.asList(
        "home", "myId", "myId.pad", "offers", "offerAdd", "switch", "usage", "beta", "colors", "haptic"));

    private HomeRule() {}

    static boolean on() { return on(ON, Parts.ON); }

    static boolean on(boolean home, boolean myId) { return home && myId; }

    /** A company that is there but not open is not "without a company", and an agent's own screen never shows a person's page.
     *  `silent`: the page said nothing in this run of the app, so the pairing screen stays. */
    static boolean opens(int companies, String agentScreen, boolean silent) {
        return companies == 0 && agentScreen == null && !silent;
    }

    /** Whether the page the app talks to is the home's: its entrance stands, no company is linked, and the address is the entrance's. */
    static boolean stands(String entrance, boolean linked, String origin) {
        return entrance != null && !linked && entrance.equals(origin);
    }

    static final long NEVER = -1, REST_MS = 60_000;

    /** Whether a page whose process ended opens again: only one that had stood, and not twice within REST_MS. */
    static boolean again(boolean stood, long now, long before) { return stood && (before == NEVER || now - before >= REST_MS); }

    static boolean takes(String kind) { return TAKEN.contains(kind); }
}
