// Owns: the one explanation at the bubble after the first "Hey Autark" on the home screen: when it is due, its words, and when it
// counts as read. BubbleCards draws it. Never: the microphone or the take, and nothing on a locked phone.
package com.teydralab.autark.android.phoneuse;

final class HeyHint {
    /** SharedPreferences "todo_button": the hint was read, it does not come again. */
    static final String SEEN = "hey_hint_seen";
    /** Shown this long, or tapped away, is read: a panel that closed at once brings it back the next time. */
    static final long READ_MS = 4_000;

    /** `front`: the package under the panel; `home`: the launcher's, or null when the phone names none. */
    static boolean due(boolean seen, boolean dark, String front, String home) {
        return !seen && !dark && (home == null || home.equals(front));
    }

    static boolean read(long shownMs, boolean tapped) { return tapped || shownMs >= READ_MS; }

    /** The cards speak the language the phone listens in. */
    static boolean german(String language) { return language != null && language.toLowerCase(java.util.Locale.ROOT).startsWith("de"); }

    static String title(boolean german) { return german ? "Mit „Hey Autark“ kannst du:" : "With “Hey Autark” you can:"; }

    static String[] lines(boolean german) {
        return german ? new String[] {
                "etwas an eine Aufgabe schicken",
                "Leute direkt anrufen",
                "Meetings beitreten – beginnt eines bald, steht es hier",
                "„Hey Autark, Moonwalk, geh zu …“: Autark bedient den Bildschirm",
                "Das geht auch am PC.",
        } : new String[] {
                "send something to a task",
                "call people directly",
                "join meetings – one that starts soon shows up here",
                "“Hey Autark, Moonwalk, go to …”: Autark works the screen",
                "It works on your PC too.",
        };
    }

    static String done(boolean german) { return german ? "Verstanden" : "Got it"; }

    private HeyHint() { }
}
