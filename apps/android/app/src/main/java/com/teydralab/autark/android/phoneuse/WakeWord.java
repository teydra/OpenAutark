// Owns: the one seam of "Hey Autark" (task 2.1.29, 16.12.2026) – something that listens for the words, says once when it heard
// them and hands its open microphone to the take that follows (WakeEar) – and the words themselves at the start of that
// take's text (after): the take's sound begins with them, so nothing said right behind them is lost, and its text goes
// without them, in the spellings recognizers write ("Hey Autarch", "hey auto ark", "Hey OTAK", "Hey, Otalk").
// Never: Android, audio, or the switch (Hotword).
package com.teydralab.autark.android.phoneuse;

import java.text.Normalizer;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public interface WakeWord {
    /** Starts listening; `heard` runs once at the words, `lost` once when the microphone went and stays gone (both on the
     *  microphone's thread). False: it cannot listen now. */
    boolean start(Runnable heard, Runnable lost);

    /** After `heard`: the microphone, still open, as a take's source from just before the words on; null when there is none. */
    MicSource take();

    /** Stops listening (main thread); the microphone is released when this returns. One that a take has stays the take's. */
    void stop();

    Pattern GREETING = Pattern.compile("(hey|hei|hej|hi|hay|he|ey|ei|eh|hallo|herr)(?![a-z])|(hey|hei|hi|hay)(?=[a-z])");
    Pattern WORD = Pattern.compile("[a-z0-9]+");

    /** `text` without the "Hey Autark" it begins with; as it is when it begins with something else. The words were heard
     *  already (WordEar), so the name may be three letters off. */
    static String after(String text) {
        StringBuilder plain = new StringBuilder(text.length()); // letter by letter, so the places stay those of `text`
        for (int i = 0; i < text.length(); i++) {
            plain.append(Normalizer.normalize(text.substring(i, i + 1), Normalizer.Form.NFD).toLowerCase(Locale.ROOT).charAt(0));
        }
        Matcher word = WORD.matcher(plain);
        if (!word.find()) return text;
        Matcher greeting = GREETING.matcher(plain).region(word.start(), plain.length());
        greeting.useTransparentBounds(true);
        boolean greeted = greeting.lookingAt();
        int from = greeted ? greeting.end() : word.start();
        int best = greeted ? 4 : 2; // without a greeting only the name itself goes
        int end = -1;
        StringBuilder name = new StringBuilder();
        for (int n = 0; n < (greeted ? 3 : 1) && word.find(from); n++) {
            if (n > 0 && stopBetween(plain, from, word.start())) break;
            from = word.end();
            name.append(word.group());
            int off = off(name.toString()) + n; // one word rather than two
            if (name.length() >= 4 && name.length() <= 9 && off < best) { best = off; end = from; }
        }
        if (end < 0) return text;
        int mark = text.lastIndexOf('⟦', end); // a place the PC was unsure of goes whole
        if (mark >= 0 && text.indexOf('⟧', mark) >= end) end = text.indexOf('⟧', mark) + 1;
        while (end < text.length() && !Character.isLetterOrDigit(text.charAt(end)) && "\"'(„“‚¿¡#@+-".indexOf(text.charAt(end)) < 0) end++;
        String rest = text.substring(end);
        return rest.isEmpty() ? rest : rest.substring(0, 1).toUpperCase(Locale.ROOT) + rest.substring(1);
    }

    private static boolean stopBetween(CharSequence text, int from, int to) {
        for (int i = from; i < to; i++) if (".!?,;:\n".indexOf(text.charAt(i)) >= 0) return true;
        return false;
    }

    /** How many letters `word` is off "autark". */
    private static int off(String word) {
        String name = "autark";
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
        return row[name.length()];
    }
}
