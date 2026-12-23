// Owns: the pure rules of the phone's own switch "Agents may work on this phone" (AgentsHere): what an agent may do here, what
// the page shows, what a company's PC is told, and the words an agent reads when the person said no. NONE = nobody has touched
// it yet: every part then decides for itself, exactly as before there was one switch – and where none is set up, an agent's step
// does nothing but show the person the request "Let the AI use this phone" (asks). No Android classes, so the host tests run it.
// Never: turns NONE into a yes.
package com.teydralab.autark.android;

final class AgentsRule {
    enum Choice { NONE, ON, OFF }
    /** What the page's row "Use its screen and apps" shows: STEP = agreed here, only Android's own switch is missing. */
    enum Screen { ON, OFF, STEP }

    /** What an agent reads after a refusal. An older PC hands it on as it is (at most 300 characters), so it must not begin with
     *  "Phone use is off" or name the disclosure: to those the PC answers "ask the person to turn it on". */
    static final String OFF = "The person does not let agents work on this phone: \"Agents may work on this phone\" is off in its own "
            + "Settings › Devices, and only they change that, there. I go on without the phone and say what is left.";
    static final String SCREEN_OFF = "The person does not let agents use this phone's screen and apps: \"Use its screen and apps\" is off in its own "
            + "Settings › Devices, and only they change that, there. I go on without it and say what is left.";

    private AgentsRule() {}

    /** Anything at all. `built`: this app has the switch (the full version from the website); without it nothing changes. */
    static boolean allowed(boolean built, Choice choice) { return !built || choice != Choice.OFF; }

    /** Its screen and apps. */
    static boolean screen(boolean built, Choice choice, boolean wanted) { return allowed(built, choice) && (!built || wanted); }

    /** Untouched, the switch shows what the person set up beneath it before: their agreement to phone use, shared files, agents of
     *  the phone's own (`anything`, all three stored – never whether Android has the service up this moment). */
    static boolean shown(Choice choice, boolean anything) { return choice == Choice.ON || (choice == Choice.NONE && anything); }

    /** Untouched, and nothing set up beneath it: off, but an agent may still ask the person for it, on the phone. Their no ends that. */
    static boolean asks(Choice choice, boolean anything) { return choice == Choice.NONE && !anything; }

    /** Its screen shows off only because the person never agreed to phone use: an agent may still ask for it here, until they say no to that. */
    static boolean screenAsks(Choice choice, boolean wanted, boolean agreed) { return choice != Choice.OFF && wanted && !agreed; }

    static Screen screenShown(Choice choice, boolean wanted, boolean agreed, boolean service) {
        if (!wanted || choice == Choice.OFF) return Screen.OFF;
        if (agreed && service) return Screen.ON;
        return agreed ? Screen.STEP : Screen.OFF;
    }

    /** The person tapped the switch here and this company's PC has not heard of it: it follows, whatever it had. */
    static boolean news(int taps, int told) { return taps > told; }

    /** The PC has "Agents off" and the phone's person has not decided since it last heard of them: that off is kept, here. It is the
     *  one from before this switch, or one an older PC's menu set later. */
    static boolean keepsOff(Choice choice, boolean news, int tapsThen, int tapsNow, boolean pcOn) {
        return !pcOn && !news && tapsThen == tapsNow && choice != Choice.OFF;
    }
}
