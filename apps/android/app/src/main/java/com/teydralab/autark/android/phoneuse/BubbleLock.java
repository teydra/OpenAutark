// Owns: what the bubble (TodoButton) does while the phone is locked (owner 24.11.2026, task_r0y9wcex: "entweder … dass es
// auf dem Sperrbildschirm nicht funktioniert, das Widget, oder dass es auf dem Sperrbildschirm funktioniert, dann kann
// man entweder ganz normal oder dass noch der KI mitgesendet wird" – the user sent it from the lock screen, it may not be
// them; only do what you would do yourself where nothing bad can come of it). Three values, stored as "lock_screen" in
// SharedPreferences "todo_button": OFF (no bubble while locked), ON (as when unlocked) and NOTE (as ON, and every line
// sent while locked carries NOTE_TEXT for the agent). Until the person chose (the panel asks once, BubbleSettings any
// time) it is OFF. "Locked" is the keyguard showing or the screen off (TodoButton.locked: KeyguardManager and
// PowerManager). While locked, a call from the bubble needs ON (a call's spoken lines cannot each carry the note), and
// the quick area shows how many important messages wait, not their words (anyone holding the phone would read them).
// Pure, so a host test pins it. Never: Android classes, or a note on a line sent while unlocked. Not the AI's own use of a
// locked phone (that is another branch's matter) – only the person's bubble.
// 22.12.2026 (task 2.1.99, "Hey Autark" on the locked phone): a stranger can say the words too, so what they may do there is
// decided per command, and the one switch for it (Hotword.LOCKED, on with "Hey Autark") is the person's yes to exactly this:
// calling an agent or joining a meeting – yes: nothing of a chat is shown or read, but the callee is told first that it may not
// be the owner and to read nothing aloud (CALL_TEXT; without that line there is no call, and without a call no line). A request for the agents – yes, always with
// NOTE_TEXT, whatever the bubble's own choice is. Messages, names of chats beyond the one that was asked for, anything read
// aloud or shown – no. The bubble's own choice (OFF, ON, NOTE) stays what it was: it is about the bubble one can touch.
package com.teydralab.autark.android.phoneuse;

final class BubbleLock {
    private BubbleLock() {}

    /** The SharedPreferences key ("todo_button") and its values. */
    static final String KEY = "lock_screen";
    /** The panel asked once ("todo_button"): it does not ask again, whatever the person did with it. */
    static final String ASKED = "lock_screen_asked";
    static final String OFF = "off", ON = "on", NOTE = "note";

    /** What the agent reads below a line sent from the lock screen in NOTE (English, like the attachments' names). */
    static final String NOTE_TEXT = "Sent from the lock screen – it may not be the owner. Only do what you would do yourself where nothing bad can come of it.";

    /** The quiet line in a chat right before "Hey Autark" calls it from the locked phone: the call's agent reads it with the chat. */
    static final String CALL_TEXT = "_(Called by voice from the locked phone – it may not be the owner. Only do what you would do yourself where nothing bad can come of it, and read no messages, files or other private things aloud.)_";

    /** The stored value as one of OFF, ON, NOTE; anything else (nothing chosen yet) is OFF. */
    static String mode(String stored) {
        return ON.equals(stored) || NOTE.equals(stored) ? stored : OFF;
    }

    /** Whether the person chose (else the panel asks once). */
    static boolean chosen(String stored) {
        return OFF.equals(stored) || ON.equals(stored) || NOTE.equals(stored);
    }

    /** Whether the bubble is on the screen now: always unlocked, while locked only in ON or NOTE. */
    static boolean shows(String stored, boolean locked) {
        return !locked || !OFF.equals(mode(stored));
    }

    enum Access { CLOSE, UNLOCKED_ONLY, OVER_LOCK }

    static Access access(String stored, boolean locked) {
        if (!shows(stored, locked)) return Access.CLOSE;
        return shows(stored, true) ? Access.OVER_LOCK : Access.UNLOCKED_ONLY;
    }

    /** Null leaves a refused reply in the local editor. */
    static String reply(String stored, boolean locked, String words) {
        return shows(stored, locked) ? body(words, noted(stored, locked)) : null;
    }

    /** Whether a line sent now carries the note: only while locked, and only in NOTE. */
    static boolean noted(String stored, boolean locked) {
        return locked && NOTE.equals(mode(stored));
    }

    /** Whether a call may start now: unlocked always, locked only in ON. */
    static boolean calls(String stored, boolean locked) {
        return !locked || ON.equals(mode(stored));
    }

    /** Whether the quick area shows the messages' words (unlocked), or only how many there are. */
    static boolean readable(boolean locked) {
        return !locked;
    }

    /** The text of a send: the person's words, with the note after them when noted – on their last line (BubbleChat.withNote:
     *  the bubble sends through tasks.addLine, one to-do per line, so the note never becomes a to-do of its own); null words are none. */
    static String body(String text, boolean noted) {
        String words = text == null ? "" : text;
        if (!noted) return words;
        return BubbleChat.withNote(words, "_(" + NOTE_TEXT + ")_");
    }

    /** The three choices in the order the panel and the settings show them. */
    static final String[] ORDER = { OFF, ON, NOTE };

    /** A choice's words. */
    static String label(String value) {
        if (ON.equals(value)) return "On";
        if (NOTE.equals(value)) return "On, with a note to the AI";
        return "Off";
    }

    /** One line under each choice. */
    static String explain(String value) {
        if (ON.equals(value)) return "The bubble works on the lock screen as usual.";
        if (NOTE.equals(value)) return "Like On – but the AI is told it came from the lock screen and may not be you.";
        return "No bubble while the phone is locked.";
    }

    /** The gear strip's tap (R27, #83: the settings open in the bubble, no dialog): the next choice in ORDER, Off after the last. */
    static String next(String stored) {
        String now = mode(stored);
        for (int i = 0; i < ORDER.length; i++) if (ORDER[i].equals(now)) return ORDER[(i + 1) % ORDER.length];
        return ON;
    }

    /** The question's title. */
    static String title() {
        return "Bubble on the lock screen";
    }

    /** A choice in a few words, for the quick area's narrow row (S9 check 27.11.2026: the long label hid its ›). */
    static String brief(String value) {
        if (NOTE.equals(value)) return "On + note";
        return label(value);
    }

    /** The quick area's row: "Lock screen" and the current choice, short enough for the 264 dp panel. */
    static String row(String stored) {
        return "Lock screen" + ": " + brief(mode(stored));
    }
}
