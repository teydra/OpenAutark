// Native editor wiring and selection arithmetic. Android gestures are checked in the lab.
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
        interleavings();
        String button = source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java");
        String typing = source("app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleTyping.java");
        String reply = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseBubble.java");
        replyUpdates(reply);
        String over = source("app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleOver.java");
        check(over.contains("onAttachedToWindow()") && over.contains("ScreenShare.privateWindow(this, true);")
                && over.contains("onDetachedFromWindow()") && over.contains("ScreenShare.privateWindow(this, false);"),
                "the draft is private before the keyboard and through the last frame of the fold");
        int live = button.indexOf("if (field == null || dest != field.getText()) return null;");
        check(live > 0 && button.indexOf("if (busy) return dest.subSequence(first, last);") > live
                && button.contains("if (field != null) field.setEnabled(!busy)"), "no late IME mutation during send");
        check(typing.contains("if (!protectEditor())") && typing.indexOf("if (!protectEditor())") < typing.indexOf("owner.attach(this)") && typing.contains("session = session.attached()"), "protect both editors before attachment");
        check(reply.indexOf("if (!person.mayWrite())") > 0 && reply.indexOf("if (!person.mayWrite())") < reply.indexOf("stack.sent(words)"), "lock check before consuming reply");
        String manifest = source("app/src/main/AndroidManifest.xml");
        String activity = manifest.substring(manifest.indexOf("android:name=\".phoneuse.BubbleTyping\""));
        activity = activity.substring(0, activity.indexOf("/>"));
        check(activity.contains("orientation|screenSize") && activity.contains("smallestScreenSize")
                && activity.contains("stateHidden|adjustNothing"), "the panel handles rotation and resize in place");
        check(reply.contains("editor = window.editor()") && !reply.contains("showDraft(") && !reply.contains("▏"), "no simulated reply caret");
        String service = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseService.java");
        check(button.contains("window.show(panel)") && !button.contains("root.addView(panel"), "the panel stands in its activity, and over the app in BubbleOver's frame");
        check(button.contains("field = window.editor()") && typing.contains("new EditText(this)"), "the activity creates the visible editor");
        check(!button.contains("field.setOnTouchListener") && !button.contains("field.getOffsetForPosition")
                && !typing.contains("mirror(") && !typing.replace("content.setAlpha(SMALL);", "").contains("setAlpha("), "native gestures and selection"); // only the whole window fades in (grow), never the editor
        check(typing.contains("input.setCursorVisible(false);") && typing.contains("input.post(() -> input.setCursorVisible(true));"),
                "the editor prepares its handles with a real window, not only during the panel's off-screen measure");
        check(button.contains("overWords.setOnLongClickListener") && button.contains("openEditor(((TextView) v).getOffsetForPosition(down.x, down.y))")
                && button.contains("activity.holdOnOpen(field, held)") && typing.contains("editor.performLongClick(x, y);"),
                "a hold on the stand-in reaches the real editor at the word held");
        check(typing.contains("if (hasWindowFocus()) focusEditor();") && typing.contains("if (at >= 0) hold(editor, at);")
                && !typing.substring(typing.indexOf("void holdOnOpen("), typing.indexOf("private void hold(")).contains("whenFocused("),
                "the clipboard timeout must not consume a hold before the window takes focus");
        check(!typing.contains("LengthFilter") && !button.contains("LengthFilter"), "no phone length cap");
        check(button.contains("field.setSelection(BubbleCaret.at(caret, field.length()))"), "programmatic edits clamp to actual length");
        check(button.contains("field.getSelectionStart(), field.getSelectionEnd()")
                && button.contains("BubbleCaret.insert(field.getText().toString(), field.getSelectionStart(), field.getSelectionEnd(), text)"), "dictation uses both native endpoints");
        check(typing.contains("info.setClassName(BubbleTyping.class.getName())") && service.contains("BubbleTyping.class.getName().equals(str(root.getClassName()))"), "phone use skips the panel regardless of size");
        check(button.contains("draftCaret = field.getSelectionEnd()") && button.contains("editorSlot.removeAllViews()"), "release the editor with its caret saved");
        check(button.contains("void resized() { resizePanel(); }") && typing.contains("owner.resized()"), "resize the same panel");
        System.out.println("BubbleCaretTest: " + assertions + " assertions passed");
    }

    private static void replyUpdates(String reply) {
        UseStack stack = new UseStack();
        stack.type("Which link?", true);
        UseStack.Bubble field = stack.bubbles().get(1);
        stack.ai("Checking", false);
        stack.answered(false);
        stack.ai("Opening", false);
        check(stack.bubbles().get(0) == field && field.field() && stack.bubbles().get(1).text.equals("Opening"),
                "when a question above the reply expires the same field moves first, before the newest status");

        String render = reply.substring(reply.indexOf("private void render()"), reply.indexOf("private ImageView sendArrow()"));
        String attach = reply.substring(reply.indexOf("public void attach("), reply.indexOf("public void resized()"));
        String ended = reply.substring(reply.indexOf("public void ended()"), reply.indexOf("private void send()"));
        check(attach.contains("replyPill.addView(editor,") && attach.contains("view.addView(replyPill)")
                && ended.contains("view.removeView(replyPill)"), "the activity owns one reply pill for the editing session");
        check(!render.contains("removeView(") && !render.contains("addView(editor") && !render.contains("editor.")
                && !render.contains("view.removeAllViews()") && !render.contains("replyPill.removeAllViews()"),
                "status updates neither detach nor refocus the native reply editor");
        check(render.contains("first.field() ? afterReply : below") && render.contains("target = afterReply;"),
                "new lines follow the reply whether it started first or below another line");
    }

    private static void interleavings() {
        BubbleCapture capture = new BubbleCapture();
        float[] alpha = {1, 1};
        capture.bind(value -> alpha[0] = value, value -> alpha[1] = value);
        for (int first : new int[]{0, 1}) {
            capture.hide(true);
            check(alpha[first] == 0 && alpha[1 - first] == 0, "transition during capture cannot reveal either surface");
            capture.hide(false);
            check(alpha[1 - first] == 1 && alpha[first] == 1, "both surfaces reusable after collapse or reopen");
        }
        capture.bind();
        capture.hide(true);
        capture.bind(value -> alpha[0] = value, value -> alpha[1] = value);
        check(alpha[0] == 0 && alpha[1] == 0, "window created while hidden");
        capture.bind();
        capture.hide(false);
        capture.bind(value -> alpha[0] = value);
        check(alpha[0] == 1, "recreated head is visible");

        for (String choice : new String[]{null, "unknown", BubbleLock.OFF, BubbleLock.SEND, BubbleLock.KEEP}) {
            boolean allowed = !BubbleLock.OFF.equals(choice);
            check(BubbleLock.access(choice, false) == (allowed ? BubbleLock.Access.OVER_LOCK : BubbleLock.Access.UNLOCKED_ONLY), "open unlocked");
            check(BubbleLock.access(choice, true) == (allowed ? BubbleLock.Access.OVER_LOCK : BubbleLock.Access.CLOSE), "screen off during pending or active reply");
            String reply = BubbleLock.reply(choice, true, "local");
            check((allowed && !BubbleLock.KEEP.equals(choice)) == (reply != null), "lock change between opening and dispatch; Keep for me sends nothing from there");
            if (reply != null) check(reply.startsWith(BubbleLock.NOTE_TEXT), "and a reply from there says so");
            check(BubbleLock.reply(BubbleLock.OFF, true, "local") == null, "revocation blocks dispatch");
            check("local".equals(BubbleLock.reply(choice, false, "local")), "unlocked retry has no note");
        }
        BubbleCaret.Edit restored = BubbleCaret.restore("one two three", 7, 4);
        check(restored.start == 7 && restored.end == 4, "consent restores both endpoints in original direction");
        check(BubbleCaret.insert(restored.text, restored.start, restored.end, "new").text.equals("one new three"), "dictation replaces only selected words");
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
        String longText = "vex-lumi ".repeat(1100);
        BubbleCaret.Edit across = BubbleCaret.insert(longText, 8100, 7992, "orbit");
        check(across.text.equals(longText.substring(0, 7992) + "orbit " + longText.substring(8100)), "replace across the old cap");
        check(BubbleCaret.insert(longText, 0, longText.length(), "fresh").text.equals("fresh"), "replace all");
        check(BubbleCaret.at(42_442, 8000) == 8000 && BubbleCaret.at(42_442, 42_444) == 42_442, "clamp stale offsets");
    }

    private static String source(String path) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), path)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }
}
