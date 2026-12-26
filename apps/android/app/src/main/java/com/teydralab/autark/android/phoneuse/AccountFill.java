// Owns: taking the login's own name off the words the plan's dictation wrote for a pause, for a take the phone sends
// there itself (PlanHearing) – the same rule as the PC's shared/voice/hint.ts withoutAccountFill. The names are the plan
// login's account terms as the PC sends them with the login. Never: a list of words, a name inside a sentence.
package com.teydralab.autark.android.phoneuse;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class AccountFill {
    /** A sentence with its closing marks and the space after it, or the rest of a line. */
    private static final Pattern SENTENCE = Pattern.compile("[^\\n]*?(?:[.!?\u2026](?=\\s|$)|(?=\\n)|$)\\s*");
    /** A title or an initial before a full stop ("Dr.", "J."): no sentence ends there. */
    private static final Pattern ABBREVIATION = Pattern.compile("(?<!\\p{L})(?:\\p{Lu}|Dr|Mag|Prof|Ing|Dipl|DI|Hr|Fr|Mr|Mrs|Ms|St)\\.\\s*$");
    /** Words that are over: a name after them on an open line was meant. */
    private static final Pattern ENDED = Pattern.compile("[.!?\u2026]\\s*$");
    private static final Pattern QUESTION = Pattern.compile("[?!]\\s*$");
    private static final Pattern WORD = Pattern.compile("[\\p{L}\\p{N}]+");
    /** As hint.ts: a shorter term names no account, and a name of more words than this is a real sentence. */
    private static final int MIN_TERM = 4, NAME_WORDS = 4;

    private AccountFill() {}

    /** `text` without a first or last sentence that is nothing but a name of two or more words from `names`. */
    static String without(String text, Object names) {
        if (!(names instanceof List) || text.isEmpty()) return text;
        List<String> keys = new ArrayList<>();
        for (Object name : (List<?>) names) {
            String key = name instanceof String ? String.join("", words((String) name)) : "";
            if (key.length() >= MIN_TERM) keys.add(key);
        }
        if (keys.isEmpty()) return text;
        List<String> parts = new ArrayList<>();
        Matcher sentence = SENTENCE.matcher(text);
        while (sentence.find()) if (!sentence.group().isEmpty()) parts.add(sentence.group());
        int from = 0, to = parts.size();
        while (from < to && fill(parts.get(from), keys)) from++;
        while (to > from && fill(parts.get(to - 1), keys) && to > 1 && ENDED.matcher(parts.get(to - 2)).find() && !ABBREVIATION.matcher(parts.get(to - 2)).find()) to--;
        return from == 0 && to == parts.size() ? text : String.join("", parts.subList(from, to)).trim();
    }

    private static boolean fill(String part, List<String> keys) {
        List<String> words = words(part);
        if (words.size() < 2 || words.size() > NAME_WORDS || QUESTION.matcher(part).find()) return false;
        for (String key : keys) if (spells(key, words)) return true;
        return false;
    }

    /** The words, in some order and each once, are exactly `key`. */
    private static boolean spells(String key, List<String> words) {
        if (words.isEmpty()) return key.isEmpty();
        for (int i = 0; i < words.size(); i++) {
            if (!key.startsWith(words.get(i))) continue;
            List<String> rest = new ArrayList<>(words);
            String first = rest.remove(i);
            if (spells(key.substring(first.length()), rest)) return true;
        }
        return false;
    }

    private static List<String> words(String text) {
        String plain = Normalizer.normalize(text, Normalizer.Form.NFKD).replaceAll("\\p{M}", "").toLowerCase(Locale.ROOT);
        List<String> words = new ArrayList<>();
        Matcher word = WORD.matcher(plain);
        while (word.find()) words.add(word.group());
        return words;
    }
}
