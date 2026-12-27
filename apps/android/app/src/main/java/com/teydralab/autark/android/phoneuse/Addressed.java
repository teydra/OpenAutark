// Owns: whether a line heard without "Hey Autark" was meant for me (gap b1 G2, owner: "always listening, no keyword – it
// decides by itself when it is spoken to"). No switch starts such a take any more (Hotword.always; "Without the words" is gone
// since 24.12.2026). Where VoiceStart begins one at any voice, its first seconds go to the same hearing as for the words
// (WakeCheck), and this says from their text whether to keep it: my name ("Autark" in the spellings recognizers write, or a
// name the person gave) anywhere in them, or a line that opens as a request or a question to someone present ("Kannst du
// …", "Erinnere mich …", "Can you …", "Remind me …", "Wie spät …"). Talk about others, a story, a filler or a line to
// another person by name stays the people's own.
// Strict by intent: a take that was not meant for me folds away, a missed one costs a "Hey Autark".
// Never: Android, audio, or the switch (Hotword).
package com.teydralab.autark.android.phoneuse;

import java.text.Normalizer;
import java.util.Locale;
import java.util.regex.Pattern;

final class Addressed {
    /** "Autark" as recognizers write it (WakeWord's spellings), as a word of its own. */
    private static final Pattern NAME = Pattern.compile("\\b(autark|autarc?h|autarq|auto ?ark|autak|autag|otak|otalk|o ?tark)\\b");
    /** A line that opens as a request or a question to the one listening, German and English, after an optional "hey", "ok",
     *  "so" or "bitte". The verb forms are those of "du" and the imperative; "Sie" is the polite request. */
    private static final Pattern OPENS = Pattern.compile("^(?:(?:hey|hi|hallo|ok(?:ay)?|also|so|und|and|bitte|please|na)\\s+)*(?:"
            + "(?:kannst|konntest|wurdest|hast|bist|weisst|machst|sagst|zeigst|willst|magst|hilfst)\\s+du"
            + "|(?:konnen|konnten|wurden|haben|wissen)\\s+sie"
            + "|(?:erinner(?:e)?|sag|zeig|schreib|schick|such|find(?:e)?|ruf|mach|stell|setz|offne|spiel|lies|hilf|notier(?:e)?|merk|plan(?:e)?|buch(?:e)?|trag)\\s+(?:mir|mich|uns|bitte|mal|doch|an|ein|das|die|den|eine?n?)\\b"
            + "|(?:wie|was|wann|wo|wer|welche[rsnm]?|warum|wieviel)\\s+(?:spat|ist|sind|war|steht|gibt|habe|hab|muss|soll|kann|lange|viel|heisst)\\b"
            + "|(?:can|could|would|will)\\s+you"
            + "|(?:remind|tell|show|give|help|find|send|call|write|set|open|play|read|book|schedule|text|email|add|note)\\s+(?:me|us|my|a|an|the|to|him|her|them)\\b"
            + "|(?:what|when|where|who|which|how)(?:'s|\\s+(?:is|are|was|do|does|did|time|long|much|many|can))\\b"
            + "|do\\s+i\\s+have"
            + ")");
    /** Only the start of a line opens it: the take's first seconds may carry more. */
    private static final int LEAD = 12;

    private Addressed() {}

    /** Whether `text` – what the first seconds of a take held – was spoken to me; `names`: further names I go by. */
    static boolean to(String text, String... names) {
        String plain = plain(text);
        if (plain.isEmpty()) return false;
        if (NAME.matcher(plain).find()) return true;
        for (String name : names) {
            String own = plain(name);
            if (own.length() >= 3 && Pattern.compile("\\b" + Pattern.quote(own) + "\\b").matcher(plain).find()) return true;
        }
        String[] words = plain.split(" ");
        StringBuilder lead = new StringBuilder();
        for (int i = 0; i < Math.min(LEAD, words.length); i++) lead.append(i == 0 ? "" : " ").append(words[i]);
        return OPENS.matcher(lead).find();
    }

    /** Lower case, accents and umlauts gone (ä → a, ß → ss), punctuation as space, one space between words. */
    static String plain(String text) {
        if (text == null) return "";
        String flat = Normalizer.normalize(text.replace("ß", "ss"), Normalizer.Form.NFD).replaceAll("\\p{M}+", "");
        return flat.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}']+", " ").replaceAll("'(?!s\\b)", " ").trim().replaceAll("\\s+", " ");
    }
}
