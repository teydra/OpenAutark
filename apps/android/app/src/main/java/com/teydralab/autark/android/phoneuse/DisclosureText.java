// Owns: the wording of the one prominent disclosure that stands before phone use may be switched on (Google Play's
// AccessibilityService policy: inside the app, what is accessed, how it is used and shared, an affirmative choice) –
// Pure Java, so a host test pins the facts it must name.
// Never: Android classes, or a claim the code does not keep (nothing but the notifications that arrive is kept in the background – in memory,
// the newest 50, passed on only when asked, Messages 3.1.216; password text is not read;
// the content goes to the person's own PC, whose AI model may be an online service they chose there).
package com.teydralab.autark.android.phoneuse;

public final class DisclosureText {
    private DisclosureText() {}

    public static String title() {
        return "Let the AI use this phone?";
    }

    public static String body() {
        return "Autark can let the AI of your own company operate this phone for you – for example open an app, read the screen, tap, swipe and type. This only happens when you give it a task on the PC or in a chat that needs this phone.\n\n"
                + "To do this, Autark uses Android's Accessibility Service API. Once you turn it on, Autark can, when asked:\n"
                + "• read everything on the screen: texts, buttons and field names of the open app (the text of password fields is not read)\n"
                + "• open and read the notification shade – including private messages, emails and bank alerts shown there\n"
                + "• take screenshots that show whatever is on the screen\n"
                + "• tap, swipe, type text, and open apps and links\n\n"
                + "Where the data goes: What Autark reads goes only to your own PC through the encrypted connection. There, the AI model you chose on that PC sees it to choose the next step – if that is an online model, its provider receives this content, private content included, as with any other task you give that AI. Nothing of this goes to Teydra Lab; there is no advertising and no sale of data. The only thing Autark counts is an anonymous number of how often it is used (platform and hour, once a day also on how many of the last 7 days it was used – a number 1–7 –, never content), which you can turn off in Settings.\n\n"
                + "You stay in control: apart from the notifications that arrive, nothing is read in the background. The service keeps those – the newest 50 – in the phone's memory only until you turn it off, and passes them on only when asked; between two requests it does nothing else. A small bubble at the top shows when the AI acts. You can keep using the phone meanwhile: what you tap or type, the AI sees at its next look and carries on from there – so you can also help it along. \"Pause\" holds it until you tap \"Continue\", and \"✕\" ends it for that task. The AI can ask first in the bubble (✓ yes, ✕ not now) or show a short status line there. Turning it on covers every app; there is no question per app. You can turn it off any time under Settings › Accessibility.";
    }

    /** The regular way when Android greys out the switch for an app from outside the store (Android 13+, "restricted
     *  setting"): what to allow and where – the menu names differ a little between phone makers. */
    public static String restricted() {
        return "Is \"Use this phone\" greyed out, or does Android say a setting is restricted? That is Android's protection for apps from outside the Play Store. To allow it: Settings › Apps › Autark › ⋮ (top right) › Allow restricted settings. Then turn on Settings › Accessibility › Use this phone. Autark may then read the screen and operate the phone when asked, as described above. The names can differ a little between phone makers.";
    }

    public static String agree() { return "Agree and continue"; }

    /** The short hint as Android's Accessibility settings open for someone who already agreed (no silent jump there). */
    public static String turnOn() { return turnOn(""); }

    /** The name Android's list shows for the service: its label (res/values use_label, not translated) – not "Autark"
     *  (S9 27.11.2026: "Installierte Dienste" lists "Use this phone"). */
    public static final String SERVICE = "Use this phone";

    /** The same hint, through the entry that holds the service where the phone has one (section(); "" keeps the general words). */
    public static String turnOn(String section) {
        if (section == null || section.isEmpty()) {
            return "The bubble needs the accessibility service: tap \"" + SERVICE + "\" in the list and turn it on.";
        }
        return "The bubble needs the accessibility service: tap \"" + section + "\" at the bottom, then \"" + SERVICE + "\", and turn it on.";
    }

    /** Where the Accessibility settings hold an app's own service, as this phone names it: Samsung's One UI 2 (Android 10,
     *  S9 27.11.2026) shows the areas first and at the bottom an entry "Installed services" that lists them (Samsung's
     *  Settings ignore the scroll-to-row keys there); later One UI and other makers name and place it differently, so there
     *  "" – the hint stays general rather than wrong. */
    public static String section(String maker, int sdk) {
        if (!"samsung".equalsIgnoreCase(maker) || sdk != 29) return "";
        return "Installed services";
    }

    public static String decline() { return "Not now"; }

    // Moonwalk's own way in (the moon tapped while something it needs is off): one screen, one reason, then it starts by itself.
    public static String moonTitle() { return "Turn on Moonwalk"; }
    public static String moonWhy() { return "Moonwalk does things on this phone for you. For that it has to see the screen, tap and type."; }
    public static String moonAgents() { return "This also lets your agents use this phone's screen and apps."; }
    public static String moonOn() { return "Turn on"; }
    /** What to switch in Android's list, on the screen and again over the list (turnOn's way through `section`). */
    public static String moonSwitch(String section) {
        String way = section == null || section.isEmpty() ? "tap \"" + SERVICE + "\" in the list" : "tap \"" + section + "\" at the bottom, then \"" + SERVICE + "\",";
        return "Next, " + way + " and turn it on. Then Moonwalk starts by itself.";
    }

}
