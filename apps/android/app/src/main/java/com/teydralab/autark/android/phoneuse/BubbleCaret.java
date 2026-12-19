// Clamp restored offsets and insert dictated words at the native selection.
package com.teydralab.autark.android.phoneuse;

final class BubbleCaret {
    private BubbleCaret() { }

    /** Text with its selection after an edit (start == end: a plain caret). */
    static final class Edit {
        final String text;
        final int start;
        final int end;

        Edit(String text, int start, int end) {
            this.text = text;
            this.start = start;
            this.end = end;
        }
    }

    /** A caret inside a text of this length; below 0 (no place – no layout yet, no selection) is the end. */
    static int at(int caret, int length) {
        int size = Math.max(0, length);
        return caret < 0 ? size : Math.min(caret, size);
    }

    static Edit restore(String text, int start, int end) {
        return new Edit(text, at(start, text.length()), at(end, text.length()));
    }

    /** The caret in `after` (the line with what the PC's side changed): where it stood while everything before it is the same, else the end. */
    static int keep(String before, int caret, String after) {
        int at = at(caret, before.length());
        return at < before.length() && after.startsWith(before.substring(0, at)) ? at : after.length();
    }

    /** Dictated words at the caret, replacing a selection, with one space where they meet a word on either side; the caret
     *  stands right after them, so the person goes on where they were (before 08.12.2026 the words went to the end). */
    static Edit insert(String text, int start, int end, String words) {
        String now = text == null ? "" : text;
        int from = at(start, now.length()), to = at(end, now.length());
        int a = Math.min(from, to), b = Math.max(from, to);
        String said = words == null ? "" : words.trim();
        if (said.isEmpty()) return new Edit(now, a, b);
        String head = now.substring(0, a), tail = now.substring(b);
        boolean before = !head.isEmpty() && !Character.isWhitespace(head.charAt(head.length() - 1));
        boolean after = !tail.isEmpty() && Character.isLetterOrDigit(tail.charAt(0)); // "words." stays without a space before the dot
        String put = (before ? " " : "") + said;
        int caret = head.length() + put.length();
        return new Edit(head + put + (after ? " " : "") + tail, caret, caret);
    }
}
