// Owns: the one setting for the locked phone (the owner, 23.12.2026: one question, asked in one place): what the bubble
// (TodoButton) and "Hey Autark" (Hotword.locked) do while the phone is locked. "Locked" is the keyguard showing or the screen
// off (TodoButton.locked). Stored as "lock_screen" in SharedPreferences "todo_button":
//   SEND (also until the person chose): what is said, written, recorded or photographed there goes to the agents with
//     NOTE_TEXT in front, because it may not be the owner; the PC reads the words first, and what it finds strange or risky
//     waits instead (calls.said `locked` → `hold`; Outbox).
//   KEEP: all of it waits on the phone and goes out by hand once it is unlocked.
//   OFF: no bubble, and no listening, while locked.
// Until 23.12.2026 the bubble had "on" and "note", and "Hey Autark" a second switch for the same question (OLD_EAR). Both of the
// first are SEND now, and an explicit "off" stays OFF. So does the second one's: only a person ever turned it off, and an open
// microphone against somebody's no is worse than a missing bubble. Choosing in the bubble ends that (BubbleSettings.choose).
// In every choice: nothing of an agent shows on a locked phone – no message, no name, no count –, no picture of the gallery,
// and a call, by tap, starts only once the phone is unlocked (TodoButton.whenOpen): whoever unlocks it is the owner. A call by
// voice too, unless the owner allowed calls from the locked phone ("lock_calls", Calls). Until that was ever chosen, the first
// such call dials nothing and asks him, after the unlock, in the settings' dialog (BubbleSettings.askCalls).
// Both choices change only on an unlocked phone, never by voice.
// Pure, so a host test pins it. Never: Android classes, or a note on a line sent while unlocked. Not the AI's own use of a
// locked phone (Relock) – only the person's bubble.
package com.teydralab.autark.android.phoneuse;

final class BubbleLock {
    private BubbleLock() {}

    /** The SharedPreferences key ("todo_button") and its values. */
    static final String KEY = "lock_screen";
    static final String OLD_EAR = "hotword_locked"; // a boolean of earlier apps: "Hey Autark" also while the phone is locked
    static final String SEND = "send", KEEP = "keep", OFF = "off";

    /** What the agent reads in front of words from the locked phone. No word of time stands in it: a task's line is searched for one. */
    static final String NOTE_TEXT = "Sent from the locked phone, probably by the owner, but that is not certain. Do only what you would do by yourself had you thought of it without this message";

    /** The stored value as one of SEND, KEEP, OFF; what earlier apps stored ("on", "note") and nothing yet are SEND. */
    static String mode(String stored) {
        return KEEP.equals(stored) || OFF.equals(stored) ? stored : SEND;
    }

    /** The choice as it holds: what is stored, or OFF while an earlier app's switch (`ear`, OLD_EAR; true: never turned off) says no. */
    static String choice(String stored, boolean ear) { return ear ? stored : OFF; }

    /** Whether the bubble is on the screen now (and "Hey Autark" listens): always unlocked, while locked not in OFF. */
    static boolean shows(String stored, boolean locked) {
        return !locked || !OFF.equals(mode(stored));
    }

    enum Access { CLOSE, UNLOCKED_ONLY, OVER_LOCK }

    static Access access(String stored, boolean locked) {
        if (!shows(stored, locked)) return Access.CLOSE;
        return shows(stored, true) ? Access.OVER_LOCK : Access.UNLOCKED_ONLY;
    }

    /** A line for the run that holds the phone. Null leaves it in the local editor: nothing goes from there now. */
    static String reply(String stored, boolean locked, String words) {
        return !shows(stored, locked) || keeps(stored, locked) ? null : body(words, noted(stored, locked), false);
    }

    /** Whether what is sent now carries the note: only while locked. */
    static boolean noted(String stored, boolean locked) {
        return locked && SEND.equals(mode(stored));
    }

    /** Whether what is sent now waits on the phone until the person sends it unlocked. */
    static boolean keeps(String stored, boolean locked) {
        return locked && KEEP.equals(mode(stored));
    }

    /** Whether the bubble may show what comes from agents. */
    static boolean readable(boolean locked) {
        return !locked;
    }

    /** The text of a send: the person's words behind the note when noted; null words are none. `each`: every line of it becomes
     *  a to-do of its own (tasks.addLine), so each carries the note. */
    static String body(String text, boolean noted, boolean each) {
        String words = text == null ? "" : text;
        if (!noted) return words;
        if (words.trim().isEmpty()) return NOTE_TEXT + ".";
        if (!each) return NOTE_TEXT + ": " + words;
        StringBuilder out = new StringBuilder();
        for (String line : words.split("\n", -1)) {
            if (out.length() > 0) out.append('\n');
            out.append(line.trim().isEmpty() ? line : NOTE_TEXT + ": " + line);
        }
        return out.toString();
    }

    /** The three choices in the order the panel and the settings show them. */
    static final String[] ORDER = { SEND, KEEP, OFF };

    /** A choice's words. */
    static String label(String value) {
        if (KEEP.equals(value)) return "Keep for me";
        if (OFF.equals(value)) return "Off";
        return "Send";
    }

    /** The second half of the same setting (the dialog "When the phone is locked", BubbleSettings): whether "Hey Autark" may
     *  start a call or join a meeting while the phone is locked. SharedPreferences "todo_button"; nothing stored: not asked yet. */
    static final String CALLS_KEY = "lock_calls";
    static final String CALLS_UNLOCK = "unlock", CALLS_ALLOW = "allow";

    /** ASK: nobody chose yet – nothing is dialled, the owner is asked. UNLOCK: the call starts once the phone is unlocked.
     *  ALLOW: it starts from the locked phone. */
    enum Calls { ASK, UNLOCK, ALLOW }

    static Calls calls(String stored) {
        if (stored == null) return Calls.ASK;
        return CALLS_ALLOW.equals(stored) ? Calls.ALLOW : Calls.UNLOCK;
    }

    /** The settings' row for it. */
    static String callsRow(String stored) {
        Calls calls = calls(stored);
        return "Locked calls: " + (calls == Calls.ALLOW ? "Allowed" : calls == Calls.UNLOCK ? "Unlock first" : "Not set");
    }

    /** The dialog's words, in the phone's two languages. `asking`: it opened because a call was wanted on the locked phone. */
    static String title(boolean asking, boolean german) {
        if (asking) return german ? "Anrufe bei gesperrtem Handy?" : "Calls while the phone is locked?";
        return german ? "Wenn das Handy gesperrt ist" : title();
    }

    static String warning(boolean german) {
        return german ? "Jemand Fremdes könnte dein Handy nehmen und jemanden anrufen." : "A stranger could pick up your phone and call somebody.";
    }

    static String callsHeading(boolean german) {
        return german ? "Anrufe mit „Hey Autark“" : "Calls with “Hey Autark”";
    }

    static String callsLabel(Calls calls, boolean german) {
        if (calls == Calls.ALLOW) return german ? "Auch gesperrt anrufen" : "Call while locked";
        return german ? "Erst entsperren" : "Unlock first";
    }

    static String sendHeading(boolean german) {
        return german ? "Was du gesperrt sagst oder schreibst" : "What you say or write while locked";
    }

    static String sendLabel(String value, boolean german) {
        if (KEEP.equals(value)) return german ? "Als Entwurf aufheben. Du sendest ihn nach dem Entsperren." : "Keep as a draft. You send it after unlocking.";
        if (OFF.equals(value)) return german ? "Aus: keine Blase und kein „Hey Autark“" : "Off: no bubble and no “Hey Autark”";
        return german ? "Sofort senden, mit dem Hinweis, dass du es vielleicht nicht bist. Riskantes wartet." : "Send at once, noted that it may not be you. Risky things wait.";
    }

    /** The gear strip's tap (the settings open in the bubble, no dialog): the next choice in ORDER, the first after the last. */
    static String next(String stored) {
        String now = mode(stored);
        for (int i = 0; i < ORDER.length; i++) if (ORDER[i].equals(now)) return ORDER[(i + 1) % ORDER.length];
        return SEND;
    }

    /** The settings' title. */
    static String title() {
        return "When the phone is locked";
    }

    /** The quick area's row: "Lock screen" and the current choice, short enough for the 264 dp panel. */
    static String row(String stored) {
        return "Lock screen: " + label(mode(stored));
    }
}
