// Owns: where the caret of the bubble's field goes – the pure arithmetic BubbleTyping and TodoButton use, so a host test
// can run it. The caret itself lives in one place: BubbleTyping's field, the one the keyboard types into; the bubble's
// visible field only mirrors it. Owner 08.12.2026, FCMXDOZB (23.1.3): a tap into the middle of the typed text and a delete
// took the caret to the end, and the delete and the next letters happened there. Cause: the tap's place never reached
// the typing field (typing began at the text's end, a tap while typing did not move it), and every typed change put the
// visible caret at the end too.
// Never: touches a view or keeps the text.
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
