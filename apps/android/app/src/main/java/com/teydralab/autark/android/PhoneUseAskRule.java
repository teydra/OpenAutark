// Owns: the pure rules of the request "Let the AI use this phone" (owner/Konrad 24.11.2026, #821: the AI asked three times on
// the Galaxy S9 and the person saw nothing): when the large in-app card shows (the app open in front, not already up, not
// right after "Not now"), and the words. No Android classes, so the host tests run it. Never: posts anything or touches a phone.
package com.teydralab.autark.android;

import com.teydralab.autark.android.phoneuse.DisclosureText;

public final class PhoneUseAskRule {
    /** After "Not now" the card stays away this long; the notification stays and every AI request re-posts it. */
    public static final long CARD_PAUSE_MS = 5 * 60_000L;
    public static final String TITLE = "Let the AI use this phone";
    public static final String NOT_NOW = "Not now";

    private PhoneUseAskRule() {}

    /** The card shows while Autark is open in front, no card is up and the person did not say "Not now" a moment ago. */
    public static boolean cardDue(boolean inFront, boolean cardShowing, long now, long notNowAt) {
        if (!inFront || cardShowing) return false;
        return notNowAt <= 0 || now - notNowAt >= CARD_PAUSE_MS || now < notNowAt;
    }

    /** What is missing, as the card says it. `agreed`: the person agreed before; `there`: Autark Control is on this phone, so only its switch is off. */
    public static String line(boolean agreed, boolean there) {
        if (!agreed) return "Your AI wants to work on this phone. First read what that means, then turn it on.";
        return there ? "Your AI wants to work on this phone, and phone use is switched off. Turn it back on."
                : "Phone use now needs a small add-on, " + DisclosureText.SERVICE + ". Add it once, then your AI can use this phone.";
    }

    public static String button(boolean agreed, boolean there) { return !agreed ? "Read and turn on" : there ? "Turn back on" : "Add it"; }

    /** The notification's text: the words follow where the tap really goes (Mika, S9, 27.11.2026). */
    public static String prompt(boolean agreed, boolean there) {
        if (!agreed) return "Tap to read what this does and turn it on.";
        return there ? "Phone use is switched off. Tap to turn it back on." : "One step is left: tap to add " + DisclosureText.SERVICE + ".";
    }
}
