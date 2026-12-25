// Owns: whether the words of a hold on the dot sound unfinished (audit 20.12.2026, chat 1.4.299: "und halten und dann
// kannst du reinsprechen und diese Task" went out as a task, its end lost) – such a take waits as an entry of its own
// instead of going out. The PC's hearing (voice.transcribe) closes a whole sentence with its mark; a take that stops on a word or a
// comma was cut. Never: changes the words or decides for the panel's Send – there the person sends what they see.
package com.teydralab.autark.android.phoneuse;

final class HoldWords {
    private HoldWords() {}

    /** The line the bubble says when it kept such a take. */
    static final String KEPT = "Not sent: it sounds cut off.";

    /** True when `text` ends without a sentence's closing mark (a word, a digit, a comma or a dash last). */
    static boolean unfinished(String text) {
        String words = text == null ? "" : text.trim();
        if (words.isEmpty()) return false;
        int last = words.codePointBefore(words.length());
        return Character.isLetterOrDigit(last) || last == ',' || last == ';' || last == '-' || last == '–';
    }
}
