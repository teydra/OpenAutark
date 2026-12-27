// Owns: the one seam of "Hey Autark" (task 2.1.29, 16.12.2026) – something that listens for the words, says once when it heard
// them and hands its open microphone to the take that follows (WakeEar) – and the words themselves at the start of that
// take's text (after): the take's sound begins with them, so nothing said right behind them is lost, and its text goes
// without them, in the spellings recognizers write ("Hey Autarch", "hey auto ark", "Hey OTAK", "Hey, Otalk").
// Never: Android, audio, or the switch (Hotword).
package com.teydralab.autark.android.phoneuse;

import java.text.Normalizer;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public interface WakeWord {
    /** Starts listening; `heard` runs once at the words, `lost` once when the microphone went and stays gone, `turned` each time sounds()
     *  or mute() gives another answer while it listens, and when proving() ends without the words (on a thread of its own). False: it cannot listen now. */
    boolean start(Runnable heard, Runnable lost, Runnable turned);

    default boolean start(Runnable heard, Runnable lost) { return start(heard, lost, () -> { }); }

    /** After `heard`: the microphone, still open, as a take's source from just before the words on; null when there is none. */
    MicSource take();

    /** Whether it heard something it is not certain of and has that looked at (WakeProof): nobody saw or felt anything yet. A few seconds, at most fifteen. */
    default boolean proving() { return false; }

    /** Stops listening (main thread); the microphone is released when this returns. One that a take has stays the take's. */
    void stop();

    /** After `lost`, or a start that said false: why the microphone could not be had, a few words for the log; null: not known. */
    default String why() { return null; }

    /** What it did since the start, a few words for the phone's log (never speech); empty: nothing to say. */
    default String tally() { return ""; }

    /** For half a minute its microphone gave only digital silence: it is open, and deaf. */
    boolean mute();

    /** Its microphone gave sound since the start and still does. */
    boolean sounds();

    Pattern GREETING = Pattern.compile("(hey|hei|hej|hi|hay|he|ey|ei|eh|hallo|herr)(?![a-z])|(hey|hei|hi|hay)(?=[a-z])");
    Pattern WORD = Pattern.compile("[a-z0-9]+");

    /** The take begins a moment before the words, so a word or two may come first ("Okay. Hey Autark, …"): the words count
     *  when their greeting is one of the text's first LEAD words. */
    int LEAD = 5;
    /** The name in at most this many words ("auto ark", "oh tar"). */
    int NAME_WORDS = 3;
    /** How far the first words may sound off "hey autark" (soundOff). At 6 none of the 56 wrong wakes in 15 hours of speech
     *  and music got through, and 44 of 71,600 beginnings cut from read sentences would have; at 7 it was one and 270. */
    int SOUND_OFF = 6;
    /** … right before a word that calls or joins: still none of the wakes and no more of the beginnings. At 8 "you should join" gets through, at 10 "dann ruf". */
    int SOUND_COMMAND = 7;
    /** … inside a word, where the name runs into the next one ("Heotagbuch einen Tisch"). */
    int SOUND_GLUED = 3;
    /** … and for a text that begins with "your": like "you" it already sounds like the name's own beginning, so little more makes it one.
     *  "You …" itself is never the name by its sound: it began 33 texts of wrong wakes that got through, and one of a call (23.12.2026). */
    int SOUND_YOUR = SOUND_GLUED;
    /** Up to here the first words may still be the name written down wrong, and the PC's model is asked (WakeCheck.holds): 206 of
     *  the 252 real calls that came back as a text without the words lie within it, and 53 of 186 wrong wakes (23.12.2026). */
    int SOUND_NEAR = 11;
    /** A greeting and one word, nothing else (nameOnly). */
    Pattern NAME_ONLY = Pattern.compile("[^a-z0-9]*(hey|hei|hej|hi|hay|he|hallo)[^a-z0-9]+[a-z0-9]+[^a-z0-9]*");
    /** "call", "ruf", "join", "tritt" as recognizers write them; the PC reads what they ask for (spoken-words.ts). */
    Pattern COMMAND = Pattern.compile("[^a-z0-9]*(call|cole?|cold|coal|kohl|[ck]?ruf+[et]?|gruf+t|join(ed|t)?|tritt|trete?|dritte?)(?![a-z0-9])");
    String VOWELS = "aeo";
    /** How the name without a greeting begins, its words run together: "Autark", "Out arc", "Oh tar", "All talk", "Tark" – not "EO Tark", "How talk". */
    Pattern BARE = Pattern.compile("(a[uwlhr]*|o[ouwhlr]*|u[hlr]*)[td]|[td]a+r*[kcgq]");
    /** "Hey Alter", "hey Alda": to the ear and by its letters near the name, and said all day. */
    Pattern OTHER = Pattern.compile("(hey|hei|hej|hi|hay|he|ey|ei|eh|hallo)[^a-z0-9]*al[td](er|a|e)(?![a-z0-9])");
    /** A greeting, a few words that are no name of ours, and an English command: written down well, it is its own proof ("Hey or type,
     *  call Thomas."). German needs none of this: there the name itself comes through. */
    Pattern CALLED = Pattern.compile("[^a-z0-9]*(hey|hei|hay|hi|he|hail|hear|here)(?:[^a-z0-9]+([a-z0-9]+)){1,4}?[^a-z0-9]+(?=(call|cole?|cold|coal|kohl|cool|join(ed|t)?)(?![a-z0-9]))");
    /** … unless the word before the command makes a sentence of it ("He will call Thomas", "Hey, can you call …", "Hey, come join us"). */
    Pattern SENTENCE = Pattern.compile("to|will|can|could|should|would|did|do|does|you|we|i|they|he|she|it|let|us|please|and|then|just|not|don|t|ll|d|ve|re|s|must|may|might|shall|a|an|the|this|that"
            + "|his|her|my|your|its|is|was|are|were|be|been|had|has|have|never|always|also|first|last|next|one|who|if|when|but|in|on|for|with|by|so|said|says|come|there|guys|everybody|everyone|siri|google|alexa");

    /** `text` without the "Hey Autark" near its start, and what came before it; as it is when the words are not there. The
     *  words were heard already (WordEar), so the name may be three letters off. */
    static String after(String text) {
        int end = wordsEnd(text);
        if (end < 0) return text;
        int mark = text.lastIndexOf('⟦', end); // a place the PC was unsure of goes whole
        if (mark >= 0 && text.indexOf('⟧', mark) >= end) end = text.indexOf('⟧', mark) + 1;
        while (end < text.length() && !Character.isLetterOrDigit(text.charAt(end)) && "\"'(„“‚¿¡#@+-".indexOf(text.charAt(end)) < 0) end++;
        String rest = text.substring(end);
        return rest.isEmpty() ? rest : rest.substring(0, 1).toUpperCase(Locale.ROOT) + rest.substring(1);
    }

    /** The same when the take's first seconds were heard on their own before (`checked`, their text; null: not yet): two
     *  hearings of one sound differ, and a text that lost the words ("Hier oben, ruft Thomas an.") is cut where the first
     *  one goes on behind them ("He, autark, ruft Thomas an."). */
    static String after(String text, String checked) {
        int end = checked == null || wordsEnd(text) >= 0 ? -1 : wordsEnd(checked);
        Matcher next = WORD.matcher(end < 0 ? "" : plain(checked));
        if (end < 0 || !next.find(end)) return after(text);
        Matcher word = WORD.matcher(plain(text));
        for (int n = 0; n < LEAD + NAME_WORDS && word.find(); n++) {
            if (!sameWord(word.group(), next.group())) continue;
            String rest = text.substring(word.start());
            return rest.substring(0, 1).toUpperCase(Locale.ROOT) + rest.substring(1);
        }
        return text;
    }

    /** One word in two hearings: the same, or one with an ending more ("ruf", "ruft"). */
    private static boolean sameWord(String one, String other) {
        return one.equals(other) || Math.min(one.length(), other.length()) >= 3 && (one.startsWith(other) || other.startsWith(one));
    }

    /** Whether the text of a take's first seconds holds the words near its start: somebody called, it was no wrong reaction. */
    static boolean heard(String text) { return wordsEnd(text) >= 0; }

    /** heard, for a hit the ear itself was not certain of (WakeProof): the name counts only with its greeting, or with a sound
     *  that may be one ("Ihr Otak"). "Autark" alone and "Hey Alter" are what people say beside the phone; what else may be a call
     *  among them the PC judges. The text of a take goes by heard: there the greeting is swallowed now and then. */
    static boolean called(String text) {
        String plain = plain(text);
        Matcher word = WORD.matcher(plain);
        int first = -1;
        for (int n = 0; n < LEAD && word.find(); n++) {
            if (n == 0) first = word.start();
            if (greeted(plain, word.start(), wordsEnd(plain, word.start(), n == 0))) return true;
        }
        return first >= 0 && (greeted(plain, first, soundEnd(plain)) || greeted(plain, first, calledEnd(plain)));
    }

    /** Whether the words found from `start` to `end` (-1: none) are more than the bare name, and not "Hey Alter". */
    private static boolean greeted(String plain, int start, int end) {
        return end >= 0 && !BARE.matcher(letters(plain, start, end)).lookingAt() && !OTHER.matcher(plain).region(start, plain.length()).lookingAt();
    }

    /** Whether a text begins like the name without its greeting, or with "Hey Alter": near the words, and yet no sign of a call. */
    static boolean bare(String text) {
        String plain = plain(text);
        Matcher word = WORD.matcher(plain);
        return word.find() && (BARE.matcher(letters(plain, word.start(), plain.length())).lookingAt() || OTHER.matcher(plain).region(word.start(), plain.length()).lookingAt());
    }

    /** Whether a bare text says nothing behind the name either; "Hey Alter" is as long as such a name gets. */
    static boolean bareAlone(String text) {
        String plain = plain(text);
        return bare(text) && (letters(plain, 0, plain.length()).length() <= 8 || after(text).trim().isEmpty());
    }

    /** Whether a text is only the tune of the words, their consonants gone: a short word on e and one that begins with o, nothing
     *  behind them ("Nie auf.", "Die oben."). So a very soft call is written down, farther off than near goes. */
    static boolean tune(String text) {
        String plain = plain(text);
        Matcher word = WORD.matcher(plain);
        if (letters(plain, 0, plain.length()).length() > 8 || !word.find()) return false;
        String greeting = sound(word.group());
        return greeting.length() <= 2 && greeting.endsWith("e") && word.find() && word.group().length() >= 3 && sound(word.group()).startsWith("o") && !word.find();
    }

    private static String letters(String plain, int start, int end) { return plain.substring(start, end).replaceAll("[^a-z]", ""); }

    /** Whether the first words of a text that does not hold the words still sound near them. Never for other letters than Latin ones. */
    static boolean near(String text) { return nearest(plain(text))[0] <= SOUND_NEAR; }

    /** `text` without a name that only the PC's model knew. Where it ends is a guess, so it goes only when a comma or a full
     *  stop stands there: a wrong word before the request harms it less than a missing one. */
    static String afterNear(String text) {
        int end = nearest(plain(text))[1];
        if (end < 0) return text;
        return rest(text, end);
    }

    /** What comes behind `end`, from its first letter on. */
    private static String rest(String text, int end) {
        while (end < text.length() && !Character.isLetterOrDigit(text.charAt(end))) end++;
        String rest = text.substring(end);
        return rest.isEmpty() ? rest : rest.substring(0, 1).toUpperCase(Locale.ROOT) + rest.substring(1);
    }

    /** `text` without its first words when a hearing of the name alone (`names`, their texts) was written down as the same ones:
     *  a greeting and more, up to a comma or a full stop. A hearing that holds the words counts only as far as they go. */
    static String afterSame(String text, List<String> names) {
        String plain = plain(text);
        Matcher word = WORD.matcher(plain);
        StringBuilder start = new StringBuilder();
        int words = 0, begin = 0, end = -1;
        while (end < 0 && words <= NAME_WORDS && word.find()) {
            if (words == 0) begin = word.start();
            start.append(word.group()).append(' ');
            words++;
            if (word.end() < plain.length() && ",.!?:;".indexOf(plain.charAt(word.end())) >= 0) end = word.end();
        }
        if (end < 0 || words < 2 || !GREETING.matcher(plain).region(begin, plain.length()).lookingAt()) return text;
        for (String name : names) {
            int to = wordsEnd(name);
            StringBuilder said = new StringBuilder();
            for (Matcher one = WORD.matcher(plain(to < 0 ? name : name.substring(0, to))); one.find(); ) said.append(one.group()).append(' ');
            if (said.indexOf(start.toString()) == 0) return rest(text, end);
        }
        return text;
    }

    /** Whether a text in which the name is known to be is nothing else: a greeting and one word near it ("Hey Ottawa."). */
    static boolean nameOnly(String text) { return NAME_ONLY.matcher(plain(text)).matches() && near(text); }

    /** The beginning of the text (its first words, or a part of the last of them) that sounds most like the words: how far off
     *  it is, and where the comma or full stop behind it stands, or one inside it when that much is near already: the first
     *  sound of the request can pass for the name's k ("Hi El Tar. When …"). -1: none does. */
    private static int[] nearest(String plain) {
        Matcher word = WORD.matcher(plain);
        StringBuilder said = new StringBuilder();
        int best = 99, end = -1, close = SOUND_NEAR + 1, stop = -1;
        for (int n = 0; n <= NAME_WORDS && word.find(); n++) {
            int low = 99;
            for (int at = word.start() + 2; at <= word.end(); at++) low = Math.min(low, soundOff(sound(said + plain.substring(word.start(), at))));
            said.append(word.group());
            if (low < close && (word.end() == plain.length() || ",.!?:;".indexOf(plain.charAt(word.end())) >= 0)) { close = low; stop = word.end(); }
            if (low < best) { best = low; end = stop; }
        }
        return new int[] { best, end };
    }

    /** `text` in small letters without accents, letter by letter, so the places stay those of `text`. */
    private static String plain(String text) {
        StringBuilder plain = new StringBuilder(text.length());
        for (int i = 0; i < text.length(); i++) {
            plain.append(Normalizer.normalize(text.substring(i, i + 1), Normalizer.Form.NFD).toLowerCase(Locale.ROOT).charAt(0));
        }
        return plain.toString();
    }

    /** Where in `text` the words end, -1 when they are not near its start. */
    private static int wordsEnd(String text) {
        String plain = plain(text);
        Matcher word = WORD.matcher(plain);
        for (int n = 0; n < LEAD && word.find(); n++) {
            int end = wordsEnd(plain, word.start(), n == 0);
            if (end >= 0) return end;
        }
        int end = soundEnd(plain);
        return end >= 0 ? end : calledEnd(plain);
    }

    /** Where the command starts behind words that were only heard wrong, -1 when none does (CALLED). */
    private static int calledEnd(String plain) {
        Matcher called = CALLED.matcher(plain);
        if (!called.lookingAt() || SENTENCE.matcher(called.group(2)).matches()) return -1;
        return called.group(1).equals("he") && called.group(2).matches("our|or|of") ? -1 : called.end(); // "He missed our call"
    }

    /** Where the words end by the sound of the text's first words taken together, -1 when that is another sound. A hearing
     *  that knows no Autark writes some real words for it, and seldom the greeting ("Ihr Otak", "Geotac", "E Attack, ruf …"):
     *  by the letters more than half of the real calls were thrown away (22.12.2026, 1,086 in computer voices), by the sound
     *  about a fifth. Only at the very start: a sentence the ear mistook for the words comes from its middle. */
    private static int soundEnd(String plain) {
        Matcher word = WORD.matcher(plain);
        StringBuilder said = new StringBuilder();
        Matcher start = WORD.matcher(plain);
        String begin = start.find() ? start.group() : "";
        if (begin.equals("you")) return -1;
        int most = begin.equals("your") ? SOUND_YOUR : SOUND_COMMAND;
        int best = most + 1, end = -1, glued = Math.min(most, SOUND_OFF) + 1, inside = -1;
        for (int n = 0, from = 0; n <= NAME_WORDS && word.find(from); n++) {
            if (n > 1 && stopBetween(plain, from, word.start(), ".!?;:\n")) break; // a comma may stand in the name ("He, au, tag, …")
            for (int at = word.start() + 2; at <= word.end() - 3; at++) {
                int off = soundOff(sound(said + plain.substring(word.start(), at)));
                if (off < glued && off <= (commandAt(plain, at) ? SOUND_OFF : SOUND_GLUED)) { glued = off; inside = at; }
            }
            from = word.end();
            int off = soundOff(sound(said.append(word.group()).toString()));
            if (off < best && off <= (commandAt(plain, from) ? SOUND_COMMAND : SOUND_OFF)) { best = off; end = from; }
        }
        return end >= 0 ? end : inside;
    }

    private static boolean commandAt(String plain, int at) { return COMMAND.matcher(plain).region(at, plain.length()).lookingAt(); }

    /** `word` as it sounds, in either language: one letter per sound, a, e and o for all vowels, no h. */
    private static String sound(String word) {
        return word.replaceAll("gh(?=t)", "").replaceAll("que?$", "k").replace("sch", "s").replaceAll("ch|ck|qu|[cqgx]", "k").replaceAll("th|dt|d", "t").replace("ph", "f").replace("h", "")
                .replaceAll("au|aw|ou|ow|oa|oo|u", "o").replaceAll("ei|ey|ay|ai|ee|ie|ea(?!r)|[iy]", "e").replaceAll("(.)\\1+", "$1");
    }

    /** How far a sound is off "hey autark": what hearings mix up or drop (r, l for r, a for o) counts little, the t and the k much. */
    private static int soundOff(String sound) {
        String name = "eotark";
        int[] row = new int[name.length() + 1];
        for (int j = 1; j <= name.length(); j++) row[j] = row[j - 1] + weight(name.charAt(j - 1));
        for (int i = 0; i < sound.length(); i++) {
            char c = sound.charAt(i);
            int corner = row[0];
            row[0] += weight(c);
            for (int j = 1; j <= name.length(); j++) {
                int up = row[j];
                char other = name.charAt(j - 1);
                int swap = c == other ? 0 : c == 'l' && other == 'r' || "ao".indexOf(c) >= 0 && "ao".indexOf(other) >= 0 ? 1 : VOWELS.indexOf(c) >= 0 == VOWELS.indexOf(other) >= 0 ? 3 : 7;
                row[j] = Math.min(Math.min(up + weight(c), row[j - 1] + weight(other)), corner + swap);
                corner = up;
            }
        }
        return row[name.length()];
    }

    /** What one sound too many or too few counts. */
    private static int weight(char sound) { return sound == 'r' || sound == 'l' ? 1 : VOWELS.indexOf(sound) >= 0 ? 3 : 4; }

    /** The words starting at `start`, where they end, or -1; a name without its greeting counts only as the first word. */
    private static int wordsEnd(CharSequence plain, int start, boolean first) {
        Matcher greeting = GREETING.matcher(plain).region(start, plain.length());
        greeting.useTransparentBounds(true);
        boolean greeted = greeting.lookingAt();
        if (!greeted && !first) return -1;
        int from = greeted ? greeting.end() : start;
        int best = greeted ? 4 : 2; // without a greeting only the name itself goes
        int end = -1;
        Matcher word = WORD.matcher(plain);
        StringBuilder name = new StringBuilder();
        for (int n = 0; n < (greeted ? NAME_WORDS : 1) && word.find(from); n++) {
            if (n > 0 && stopBetween(plain, from, word.start(), ".!?,;:\n")) break;
            from = word.end();
            name.append(word.group());
            int off = off(name.toString(), "autark") + n; // one word rather than two
            if (greeted && soundsRight(name.toString())) off = Math.min(off, 3); // the least sure of those that count
            if (name.length() >= 4 && name.length() <= 9 && off < best) { best = off; end = from; }
        }
        return end;
    }

    private static boolean stopBetween(CharSequence text, int from, int to, String stops) {
        for (int i = from; i < to; i++) if (stops.indexOf(text.charAt(i)) >= 0) return true;
        return false;
    }

    /** An English recognizer writes the name as English spells it ("Hey-oh-tar", "Hey Ortaque"): many letters off, but one
     *  sound at most. Two would let "hey, other" and "eh, oder" in. */
    private static boolean soundsRight(String word) {
        String sound = word.replaceAll("que?$", "k").replaceAll("ck|qu|[cqg]", "k").replaceAll("th|dt|d", "t")
                .replaceAll("au|aw|ou|ow|oa|oh|or(?=t)", "o").replaceAll("(.)\\1+", "$1");
        return sound.length() >= 4 && off(sound, "otark") <= 1;
    }

    /** How many letters `word` is off `name`. */
    private static int off(String word, String name) {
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
