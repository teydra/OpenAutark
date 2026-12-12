// Owns: host checks for FCMXDOZB / 23.1.3 (owner, Android 0.3.35, 08.12.2026): in the bubble's field a tap into the middle
// of the typed text and a delete took the caret to the end, and the delete and the next letters happened there. Checks
// BubbleCaret's arithmetic and the wiring read from the sources: the tap's place reaches BubbleTyping (at the start and
// while typing), BubbleTyping's field is the one owner of the caret, and the bubble's field mirrors it instead of jumping
// to the end. Never: a device test – that the keyboard really edits in the middle needs a phone.
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public final class BubbleCaretTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) throws Exception {
        arithmetic();
        String button = source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java");
        String typing = source("app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleTyping.java");
        tapReachesTheCaret(button);
        oneOwnerOfTheCaret(button, typing);
        dictationAtTheCaret(button);
        System.out.println("BubbleCaretTest: " + assertions + " assertions passed");
    }

    private static void arithmetic() {
        check(BubbleCaret.at(5, 11) == 5, "a caret inside the text stays");
        check(BubbleCaret.at(-1, 11) == 11, "no place (no layout, no selection) is the end");
        check(BubbleCaret.at(40, 11) == 11, "past the end is the end");
        check(BubbleCaret.at(3, 0) == 0, "an empty text has its caret at 0");
        BubbleCaret.Edit middle = BubbleCaret.insert("Hello world", 5, 5, "dear");
        check(middle.text.equals("Hello dear world") && middle.start == 10 && middle.end == 10, "words go in at the caret, the caret after them: " + middle.text + " " + middle.start);
        BubbleCaret.Edit replaced = BubbleCaret.insert("Hello world", 6, 11, "there");
        check(replaced.text.equals("Hello there") && replaced.start == 11, "a selection is replaced: " + replaced.text);
        BubbleCaret.Edit start = BubbleCaret.insert("world", 0, 0, " Hello ");
        check(start.text.equals("Hello world") && start.start == 5, "at the start, one space before the next word: " + start.text);
        BubbleCaret.Edit dot = BubbleCaret.insert("Call him.", 8, 8, "today");
        check(dot.text.equals("Call him today.") && dot.start == 14, "no space before a dot: " + dot.text);
        BubbleCaret.Edit end = BubbleCaret.insert("Hello", -1, -1, "world");
        check(end.text.equals("Hello world") && end.start == 11, "no caret: at the end like before");
        BubbleCaret.Edit nothing = BubbleCaret.insert("Hello", 2, 2, "  ");
        check(nothing.text.equals("Hello") && nothing.start == 2, "no words change nothing");
        BubbleCaret.Edit backwards = BubbleCaret.insert("abcdef", 4, 2, "X");
        check(backwards.text.equals("ab X ef"), "a selection made backwards is replaced too: " + backwards.text);
    }

    /** The bug's cause: typing began with the caret at the text's end, and a tap while typing never reached BubbleTyping. */
    private static void tapReachesTheCaret(String button) {
        check(button.contains("typeHere(field.getOffsetForPosition(event.getX(), event.getY()))"), "the touch gives the tapped offset");
        check(!button.contains("BubbleTyping.begin(service, now, now.length(),"), "typing no longer begins at the end");
        check(button.contains("BubbleTyping.begin(service, now, BubbleCaret.at(at, now.length()),"), "typing begins at the tap");
        check(button.contains("if (typing) { BubbleTyping.caret(at); return; }"), "a tap while typing moves the typing caret");
    }

    /** BubbleTyping's field owns the caret; the bubble's field mirrors it and never jumps to the end on its own. */
    private static void oneOwnerOfTheCaret(String button, String typing) {
        int typed = button.indexOf("public void typed(String text, int start, int end)");
        check(typed > 0, "the bubble gets text and selection");
        String body = button.substring(typed, button.indexOf("public boolean inside(", typed));
        check(!body.contains("field.getText().length()") && body.contains("field.setSelection(BubbleCaret.at(start, length), BubbleCaret.at(end, length))"),
                "the bubble's caret follows BubbleTyping's, not the end");
        check(!typing.contains("setSelection(typing.input.length())"), "set() no longer moves the caret to the end");
        check(typing.contains("typing.input.setSelection(BubbleCaret.at(at, typing.input.length()))"), "set() puts the caret where it is told, inside the field's own text");
        longDraft(typing);
        check(typing.contains("public void afterTextChanged(Editable now) { mirror(); }")
                && typing.contains("protected void onSelectionChanged(int start, int end) { super.onSelectionChanged(start, end); mirror(); }"),
                "each text or caret change is mirrored");
        check(typing.contains("field.typed(now.getText().toString(), now.getSelectionStart(), now.getSelectionEnd())"), "the mirror carries the caret");
    }

    /** 12.12.2026, S23 0.3.55: a 42,442-character dictated draft opened the typing field, an 8000 LengthFilter kept 8000 of
     *  it and setSelection(42442) threw – the app died with the draft. The field takes any length, and every caret set on it
     *  is clamped to the field's own length, never to the length it was asked to hold. */
    private static void longDraft(String typing) {
        check(!typing.contains("new InputFilter.LengthFilter") && !typing.contains("setFilters("), "the typing field cuts nothing");
        check(!typing.contains("input.setSelection(caret);"), "the start caret is not set unclamped");
        check(typing.contains("input.setSelection(BubbleCaret.at(caret, input.length()));"), "the start caret is clamped to the field");
        int sets = 0;
        for (int at = typing.indexOf(".setSelection("); at >= 0; at = typing.indexOf(".setSelection(", at + 1)) {
            sets++;
            String call = typing.substring(at, typing.indexOf(';', at));
            check(call.contains("BubbleCaret.at(") && call.contains("input.length()"), "every caret set is clamped to the field's own length: " + call);
        }
        check(sets == 3, "the three caret sets (begin, set, caret): " + sets);
        check(BubbleCaret.at(42_442, 8000) == 8000 && BubbleCaret.at(42_442, 42_444) == 42_442, "a caret past a shorter text lands at its end");
    }

    /** Dictated words while typing go in at the caret, not at the end with a jump. */
    private static void dictationAtTheCaret(String button) {
        check(button.contains("int[] caret = window && typing ? BubbleTyping.selection() : null;")
                && button.contains("BubbleCaret.insert(field.getText().toString(), caret[0], caret[1], text)")
                && button.contains("setText(put.text, put.start);"), "dictation inserts at BubbleTyping's caret");
        check(button.contains("if (typing) BubbleTyping.set(text, caret);"), "the typing field gets the caret with the text");
    }

    private static String source(String path) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), path)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }
}
