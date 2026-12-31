// Owns: the one setting for the locked phone (the owner, 30.12.2026): Autark works there, or it doesn't. Sending tasks and
// messages, calls, meetings, "Hey Autark" and Moonwalk all follow it. "Locked" is the keyguard showing or the screen off
// (TodoButton.locked). Stored as "lock_screen" in SharedPreferences "todo_button":
//   WORKS: everything goes from the locked phone as it does unlocked.
//   UNLOCK (everybody at first, also who had the earlier "send", which allowed less): his words are written down in the bubble
//     on the locked phone, and nothing goes before it is unlocked. Then they stand in the field and he taps Send; nothing is
//     sent by itself, and there is no waiting list. What asks for something there gets the QUESTION.
//   OFF: no bubble and no listening while locked. Not offered any more: only an explicit no of an earlier app, to this setting
//     or to its second switch for "Hey Autark" (OLD_EAR), and it holds until he chooses (BubbleSettings.choose): an open
//     microphone against somebody's no is worse than a missing bubble.
// In every choice: nothing of an agent shows on a locked phone – no message, no name, no count –, and no picture of the
// gallery. The choice changes only on an unlocked phone, never by voice.
// Pure, so a host test pins it. Never: Android classes. Not the AI's own use of a locked phone (Relock) – only the person's
// bubble.
package com.teydralab.autark.android.phoneuse;

final class BubbleLock {
    private BubbleLock() {}

    /** The SharedPreferences key ("todo_button") and its values. */
    static final String KEY = "lock_screen";
    static final String OLD_EAR = "hotword_locked"; // a boolean of earlier apps: "Hey Autark" also while the phone is locked
    static final String WORKS = "works", UNLOCK = "unlock", OFF = "off";

    /** What he is asked, and the one sentence under it. */
    static final String QUESTION = "Let Autark work on the lock screen too?";
    static final String WARNING = "Then anybody who holds your phone can give it orders.";

    /** The choice as it holds, one of WORKS, UNLOCK, OFF: what is stored, or OFF while an earlier app's switch (`ear`, OLD_EAR;
     *  true: never turned off) says no. */
    static String choice(String stored, boolean ear) {
        if (!ear || OFF.equals(stored)) return OFF;
        return WORKS.equals(stored) ? WORKS : UNLOCK;
    }

    static boolean works(String choice) { return WORKS.equals(choice); }

    /** Whether the bubble is on the screen now (and "Hey Autark" listens): always unlocked, while locked not in OFF. */
    static boolean shows(String choice, boolean locked) {
        return !locked || !OFF.equals(choice);
    }

    enum Access { CLOSE, UNLOCKED_ONLY, OVER_LOCK }

    static Access access(String choice, boolean locked) {
        if (!shows(choice, locked)) return Access.CLOSE;
        return shows(choice, true) ? Access.OVER_LOCK : Access.UNLOCKED_ONLY;
    }

    /** A line for the run that holds the phone. Null leaves it in the local editor: nothing goes from there now. */
    static String reply(String choice, boolean locked, String words) {
        if (locked && !works(choice)) return null;
        return words == null ? "" : words;
    }

    /** Whether the bubble may show what comes from agents. */
    static boolean readable(boolean locked) {
        return !locked;
    }

    /** The gear strip's tap: the other value. An earlier "off" leads to UNLOCK. */
    static String next(String choice) {
        return UNLOCK.equals(choice) ? WORKS : UNLOCK;
    }

    /** The quick area's row: "Lock screen" and the current choice, short enough for the 264 dp panel. */
    static String row(String choice) {
        return "Lock screen: " + (WORKS.equals(choice) ? "Works" : OFF.equals(choice) ? "Off" : "Unlock first");
    }
}
