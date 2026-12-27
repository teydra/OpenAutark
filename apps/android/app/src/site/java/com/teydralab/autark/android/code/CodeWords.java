// Owns: the words of an agent's code that the phone's engine reads otherwise than JavaScript does, as plain Java: `const` becomes `let`.
//   The engine refuses `for (const x of …)`, and inside a loop it keeps a const's first value for every round.
// Never: moves a line or a column (an error's place stays true); touches a text, a comment, a pattern or a property's name.
package com.teydralab.autark.android.code;

import java.util.ArrayDeque;
import java.util.regex.Pattern;

final class CodeWords {
    /** After these words a slash begins a pattern; after any other it divides. */
    private static final Pattern BEFORE_VALUE = Pattern.compile("return|typeof|case|in|of|delete|void|throw|new|else|do|instanceof|yield");

    private CodeWords() { }

    static String read(String code) {
        StringBuilder out = new StringBuilder(code);
        ArrayDeque<Integer> templates = new ArrayDeque<>(); // the braces that were open around each template we are inside of
        int braces = 0, end = code.length(), i = 0;
        boolean value = false; // the last thing was a value, so a slash divides
        char before = 0;
        while (i < end) {
            char c = code.charAt(i), next = i + 1 < end ? code.charAt(i + 1) : 0;
            if (Character.isWhitespace(c)) i++;
            else if (c == '/' && next == '/') i = lineEnd(code, i);
            else if (c == '/' && next == '*') { int close = code.indexOf("*/", i + 2); i = close < 0 ? end : close + 2; }
            else if (Character.isJavaIdentifierPart(c)) {
                int from = i;
                while (i < end && Character.isJavaIdentifierPart(code.charAt(i))) i++;
                String word = code.substring(from, i);
                if (before != '.' && word.equals("const") && declares(code, i)) out.replace(from, i, "let  ");
                value = before == '.' || !BEFORE_VALUE.matcher(word).matches();
                before = c;
            } else {
                if (c == '"' || c == '\'') { i = quoted(code, i + 1, c); value = true; }
                else if (c == '/' && !value) { i = pattern(code, i + 1); value = true; }
                else if (c == '`' || c == '}' && braces == 0 && !templates.isEmpty()) {
                    if (c == '}') braces = templates.pop();
                    i = template(code, i + 1);
                    value = code.charAt(i - 1) != '{';
                    if (!value) { templates.push(braces); braces = 0; }
                } else if ((c == '+' || c == '-') && next == c) i += 2; // i++ / 2 divides, ++/x/ does not exist
                else {
                    if (c == '{') braces++;
                    if (c == '}') braces--;
                    value = c == ')' || c == ']';
                    i++;
                }
                before = c;
            }
        }
        return out.toString();
    }

    /** A name or a pattern of names follows, so this const declares; `{const: 1}` and `{const() {…}}` do not. */
    private static boolean declares(String code, int i) {
        while (i < code.length() && Character.isWhitespace(code.charAt(i))) i++;
        char c = i < code.length() ? code.charAt(i) : 0;
        return c == '[' || c == '{' || Character.isJavaIdentifierStart(c);
    }

    private static int lineEnd(String code, int i) {
        while (i < code.length() && code.charAt(i) != '\n') i++;
        return i;
    }

    /** Behind the text's end; one that never ends stops with its line, so the rest is still read. */
    private static int quoted(String code, int i, char quote) {
        for (; i < code.length(); i++) {
            char c = code.charAt(i);
            if (c == quote) return i + 1;
            if (c == '\n') return i;
            if (c == '\\') i++;
        }
        return code.length();
    }

    private static int pattern(String code, int i) {
        boolean set = false;
        for (; i < code.length(); i++) {
            char c = code.charAt(i);
            if (c == '/' && !set) return i + 1;
            if (c == '\n') return i;
            if (c == '\\') i++;
            else if (c == '[') set = true;
            else if (c == ']') set = false;
        }
        return code.length();
    }

    /** From inside a template's text to behind its end, or to behind the ${ of its next place. */
    private static int template(String code, int i) {
        for (; i < code.length(); i++) {
            char c = code.charAt(i);
            if (c == '`') return i + 1;
            if (c == '$' && i + 1 < code.length() && code.charAt(i + 1) == '{') return i + 2;
            if (c == '\\') i++;
        }
        return code.length();
    }
}
