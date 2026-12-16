// Owns: the one seam of "Hey Autark" (task 2.1.29, 16.12.2026) – something that listens for the phrase and says once when it
// heard it – and the phrase itself (heard): whether a recognizer's words are "Hey Autark", with the spellings recognizers
// write for it ("hey autarch", "hey auto ark", "hey out arc"). Today Hotword's listener (the phone's own recognizer) is
// the one WakeWord; a keyword spotter or Android's DSP hotword (privileged apps only before Android 18) takes its place
// here without a change elsewhere. Never: Android, audio, or the switch (Hotword).
package com.teydralab.autark.android.phoneuse;

import java.text.Normalizer;
import java.util.Locale;

public interface WakeWord {
    /** Starts listening; `heard` runs once on the main thread at the phrase, the listener then stopped by itself. False: it cannot listen here. */
    boolean start(Runnable heard);

    /** Stops listening and lets go of the microphone (main thread); nothing after a stop. */
    void stop();

    /** The greetings before the name, as recognizers write them. */
    String[] GREETINGS = { "hey", "hei", "hej", "hi", "hay", "he", "ey", "eh" };

    /** Whether `words` hold "Hey Autark": a greeting, then up to three words that together read as "autark" (two letters off at most). */
    static boolean heard(String words) {
        if (words == null) return false;
        String plain = Normalizer.normalize(words, Normalizer.Form.NFD).replaceAll("\\p{M}", "").toLowerCase(Locale.ROOT);
        String[] parts = plain.split("[^a-z0-9]+");
        for (int i = 0; i < parts.length; i++) {
            for (String greeting : GREETINGS) {
                if (parts[i].equals(greeting) && name(parts, i + 1)) return true;
                if (parts[i].startsWith(greeting) && close(parts[i].substring(greeting.length()))) return true; // "heyautark"
            }
        }
        return false;
    }

    private static boolean name(String[] parts, int from) {
        String joined = "";
        for (int n = from; n < Math.min(parts.length, from + 3); n++) {
            joined += parts[n];
            if (close(joined)) return true;
        }
        return false;
    }

    private static boolean close(String word) {
        String name = "autark";
        if (word.length() < 5 || word.length() > 8) return false;
        int[] row = new int[name.length() + 1];
        for (int j = 0; j <= name.length(); j++) row[j] = j;
        for (int i = 1; i <= word.length(); i++) {
            int corner = row[0];
            row[0] = i;
            for (int j = 1; j <= name.length(); j++) {
                int up = row[j];
                row[j] = Math.min(Math.min(row[j] + 1, row[j - 1] + 1), corner + (word.charAt(i - 1) == name.charAt(j - 1) ? 0 : 1));
                corner = up;
            }
        }
        return row[name.length()] <= 2;
    }
}
