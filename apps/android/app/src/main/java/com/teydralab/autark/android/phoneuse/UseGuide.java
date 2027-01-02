// Owns: the way to phone control, one step at a time, and its words: agree, let Autark install, get Autark Control, switch it on, and
// where Android holds the switch back for an app from outside a store (Android 13+: "Restricted setting"), how to allow it. Android offers
// "Allow restricted settings" only after it has refused once, so the switch comes first and the unlocking when the person is back without it.
// The add-on's second switch, notification access for calls, follows in the same way (owner 2.1.2027: one install, not one per switch); who
// does not want it skips it and finds it later in Settings.
// Pure, so a host test walks it. Never: Android classes, or the disclosure's own words (DisclosureText).
package com.teydralab.autark.android.phoneuse;

public final class UseGuide {
    /** What the screen (UseDisclosure) shows next. */
    public enum Step { AGREE, ALLOW, GET, SWITCH, UNLOCK, NOTICE, HEAR, DONE }

    private UseGuide() { }

    /** `there`: the add-on is on this phone; `refused`: the person was at the switch and came back without it, on an Android that may refuse it;
     *  `notices`: notification access is on, skipped, or not asked for now; `hears`: the add-on has the microphone, or it is not asked for now. */
    public static Step step(boolean agreed, boolean there, boolean mayInstall, boolean on, boolean refused, boolean notices, boolean hears) {
        if (!agreed) return Step.AGREE;
        if (!there) return mayInstall ? Step.GET : Step.ALLOW;
        if (!on) return refused ? Step.UNLOCK : Step.SWITCH;
        if (!notices) return Step.NOTICE;
        return hears ? Step.DONE : Step.HEAR;
    }

    public static String title(Step step) {
        switch (step) {
            case ALLOW: case GET: return "Add " + DisclosureText.SERVICE;
            case SWITCH: return "Switch on " + DisclosureText.SERVICE;
            case UNLOCK: return "Did Android refuse?";
            case NOTICE: return "Let it notice calls";
            case HEAR: return "Let it hear you";
            default: return DisclosureText.title();
        }
    }

    private static final String WHAT = DisclosureText.SERVICE + " is a small add-on. Through it Autark sees the screen, taps and types for you. You install it once, and it has no icon of its own.";

    public static String words(Step step, String section) {
        switch (step) {
            case ALLOW: return WHAT + "\n\nAndroid first asks whether Autark may install it. Turn that on, then come back here.";
            case GET: return WHAT;
            case SWITCH: return "Android shows a list. " + way(section) + " and turn it on. Then come back here.";
            case UNLOCK: return "Android protects this switch for apps from outside the Play Store. You allow it once:\n\n"
                    + "1. Open App info with the button below.\n2. Tap ⋮ at the top right, then \"Allow restricted settings\".\n3. Come back and turn on " + DisclosureText.SERVICE + ".";
            case NOTICE: return "With one more switch, " + DisclosureText.SERVICE + " notices when WhatsApp or your phone rings, and Autark can show the call on your other devices. There is nothing new to install.\n\n"
                    + "Android will warn you that it can then read all notifications. Autark uses this switch for calls only.";
            case HEAR: return "With the microphone, " + DisclosureText.SERVICE + " lets the bubble hear you even while another app is recording.";
            default: return "";
        }
    }

    /** The big button; `again`: there was a try. */
    public static String button(Step step, boolean again) {
        switch (step) {
            case ALLOW: return "Open the setting";
            case GET: return again ? "Try again" : "Install";
            case SWITCH: return "Open the list";
            case UNLOCK: return "Open App info";
            case NOTICE: return "Open the setting";
            case HEAR: return "Continue";
            default: return DisclosureText.agree();
        }
    }

    /** Back from App info, the switch is the next thing to try. */
    public static String switchAgain() { return "Turn it on now"; }

    /** Past the calls: phone control works without them. */
    public static String skip() { return "Skip"; }

    /** How the fetch stands: running with its percent (below 0: the connection is gone for now), Android asking, or what went wrong. */
    public static String fetching(boolean running, int percent, boolean asks, String trouble) {
        if (asks) return "Android now asks you. Tap \"Install\".";
        if (running) return percent < 0 ? "The connection was interrupted. It goes on by itself." : percent >= 100 ? "Checking…" : "Loading… " + percent + " %";
        return trouble == null ? "" : trouble;
    }

    static String way(String section) {
        if (section == null || section.isEmpty()) return "Tap \"" + DisclosureText.SERVICE + "\"";
        return "Tap \"" + section + "\", then \"" + DisclosureText.SERVICE + "\"";
    }
}
