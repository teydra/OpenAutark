// Which words of a hearing are new: Moonwalk's ear (MoonEar) hears some of them twice, and each may count only once. The PC's twin is in
// main/moon-ear.ts, with the same cases.
// Owns: comparing two texts of the same speech, which may be spelled differently. Pure Java. Never: hears, or knows what words mean.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

final class NewWords {
    private NewWords() {}

    /** So many words back a reading may begin. */
    private static final int BACK = 60;

    private static final class Word {
        final int at;
        final String text;
        Word(int at, String text) { this.at = at; this.text = text.toLowerCase(Locale.ROOT); }
    }

    /** What `now` holds behind the words of `known`. `same`: both begin with the same word; else `now` begins somewhere in `known`. */
    static String since(String known, String now, boolean same) {
        List<Word> had = words(known), words = words(now);
        if (!same && had.size() > BACK) had = had.subList(had.size() - BACK, had.size());
        if (had.isEmpty()) return now;
        int n = words.size();
        int[] row = new int[n + 1];
        for (int j = 0; j <= n; j++) row[j] = same ? -j : 0;
        for (int i = 0; i < had.size(); i++) {
            int[] next = new int[n + 1];
            next[0] = same ? -i - 1 : 0;
            for (int j = 1; j <= n; j++) next[j] = Math.max(row[j - 1] + like(had.get(i).text, words.get(j - 1).text), Math.max(row[j], next[j - 1]) - 1);
            row = next;
        }
        int at = 0;
        for (int j = 1; j <= n; j++) if (row[j] > row[at]) at = j;
        if (row[at] < 2) at = same ? Math.min(had.size(), n) : 0; // nothing in common
        return at < n ? now.substring(words.get(at).at) : "";
    }

    /** The words of `now` that nobody has yet, when `had` were given. The last of those may have been half a word: then it comes whole. */
    static String rest(String had, String now) {
        String left;
        if (now.startsWith(had)) {
            int from = had.length();
            if (from < now.length() && spelled(now.codePointAt(from))) while (from > 0 && spelled(had.codePointBefore(from))) from -= Character.charCount(had.codePointBefore(from));
            left = now.substring(from);
        } else left = since(had, now, true);
        int from = 0;
        while (from < left.length() && (Character.isWhitespace(left.charAt(from)) || ".,;:!?…".indexOf(left.charAt(from)) >= 0)) from++;
        for (int i = from; i < left.length(); i += Character.charCount(left.codePointAt(i))) if (Character.isLetterOrDigit(left.codePointAt(i))) return left.substring(from).trim();
        return "";
    }

    private static int like(String a, String b) {
        return a.equals(b) ? 2 : a.length() > 2 && b.length() > 2 && (a.startsWith(b) || b.startsWith(a)) ? 1 : -1;
    }

    private static List<Word> words(String text) {
        List<Word> all = new ArrayList<>();
        int from = -1;
        for (int i = 0, one; i < text.length(); i += Character.charCount(one)) {
            one = text.codePointAt(i);
            boolean single = unspaced(one), in = !single && part(one);
            if (from >= 0 && !in) { all.add(new Word(from, text.substring(from, i))); from = -1; }
            if (single) all.add(new Word(i, text.substring(i, i + Character.charCount(one))));
            else if (in && from < 0) from = i;
        }
        if (from >= 0) all.add(new Word(from, text.substring(from)));
        return all;
    }

    private static boolean part(int one) {
        int type = Character.getType(one);
        return Character.isLetterOrDigit(one) || type == Character.NON_SPACING_MARK || type == Character.COMBINING_SPACING_MARK || type == Character.ENCLOSING_MARK;
    }

    /** Scripts that leave no space between words: there one character is one word. */
    private static boolean unspaced(int one) {
        Character.UnicodeScript script = Character.UnicodeScript.of(one);
        return script == Character.UnicodeScript.HAN || script == Character.UnicodeScript.HIRAGANA || script == Character.UnicodeScript.KATAKANA || script == Character.UnicodeScript.THAI;
    }

    /** Letters of a script whose words the line may give in halves. */
    private static boolean spelled(int one) {
        Character.UnicodeScript script = Character.UnicodeScript.of(one);
        return Character.isDigit(one) || script == Character.UnicodeScript.LATIN || script == Character.UnicodeScript.CYRILLIC || script == Character.UnicodeScript.GREEK;
    }
}
