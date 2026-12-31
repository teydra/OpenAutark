// Owns: host checks for the bubble's draft that died with the app (owner, S23, Android 0.3.55, 12.12.2026: a 16-minute
// dictated prompt, 42,442 characters, was lost three times). Checks that the draft is kept on the phone's disk as it changes
// (BubbleDraft over Outbox.keepDraft: the newest state wins, written whole, read back by a new bubble after the process
// ended, an empty draft and a Forget remove it, a write cut off midway or a broken file never crash the start), that the
// draft is no outbox entry, and the TodoButton wiring read from its source: every change of the field is kept, start()
// restores it with its caret and recipient, Send and Forget clear it, the bubble's close never cuts a write off.
// Never: a device test – that Android really ends the process needs a phone.
package com.teydralab.autark.android.phoneuse;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;

public final class BubbleDraftTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) throws Exception {
        File root = Files.createTempDirectory("bubble-draft-test").toFile();
        try {
            keptAndRestored(new File(root, "kept"));
            newestWins(new File(root, "newest"));
            forget(new File(root, "forget"));
            brokenFiles(new File(root, "broken"));
            fullDisk(new File(root, "full"));
            update(new File(root, "update"));
            wiring(source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java"));
        } finally {
            deleteAll(root);
        }
        System.out.println("BubbleDraftTest: " + assertions + " assertions passed");
    }

    /** The 12.12.2026 case: about 42,000 dictated characters, the caret near their end, then the process dies. */
    private static void keptAndRestored(File folder) throws Exception {
        String words = "word ".repeat(8488) + "end.";
        check(words.length() == 42_444, "a draft longer than any old cap: " + words.length());
        BubbleDraft bubble = new BubbleDraft(new Outbox(folder), Runnable::run);
        bubble.changed(words, 42_442, "dev_a", "ch_1", null);
        // the process ends: a new bubble over the same folder
        Outbox.Draft back = new BubbleDraft(new Outbox(folder), Runnable::run).restore();
        check(back != null && back.text.equals(words), "every word comes back");
        check(back.caret == 42_442 && "dev_a".equals(back.device) && "ch_1".equals(back.recipient), "with its caret, its company and the recipient it keeps");
        check(new Outbox(folder).isEmpty() && new Outbox(folder).entries().isEmpty(), "a draft is no outbox entry: nothing is sent by keeping it");
        bubble.changed("", -1, "dev_a", "ch_1", null);
        check(new Outbox(folder).draft() == null && !new File(folder, Outbox.DRAFT).exists(), "sent or cleared: the file goes");
        bubble.changed("Ruf an", -1, null, null, null);
        Outbox.Draft plain = new Outbox(folder).draft();
        check(plain != null && plain.caret == -1 && plain.device == null && plain.recipient == null, "no link, no recipient, the caret at the end");
    }

    /** Changes while a write is waiting become one write of the newest state; a change during a write queues one more. */
    private static void newestWins(File folder) throws Exception {
        List<Runnable> queue = new ArrayList<>();
        BubbleDraft bubble = new BubbleDraft(new Outbox(folder), queue::add);
        bubble.changed("a", 1, null, null, null);
        bubble.changed("ab", 2, null, null, null);
        bubble.changed("abc", 3, null, null, null);
        check(queue.size() == 1, "one write waits, not three: " + queue.size());
        check(new Outbox(folder).draft() == null, "nothing on the caller's thread");
        queue.remove(0).run();
        check("abc".equals(new Outbox(folder).draft().text), "the newest state is written");
        bubble.changed("abcd", 4, null, null, null);
        check(queue.size() == 1, "a later change queues again");
        queue.remove(0).run();
        check("abcd".equals(new Outbox(folder).draft().text), "and is written");
        bubble.changed("older", 1, null, null, null);
        check(bubble.commitPick("picked", 6, null, null, java.util.Map.of("place", "a")), "commit without waiting for the worker");
        check("picked".equals(new Outbox(folder).draft().text), "restart immediately after the pick sees the new index");
        queue.remove(0).run();
        check("picked".equals(new Outbox(folder).draft().text), "queued text cannot undo the pick");
        BubbleDraft closed = new BubbleDraft(new Outbox(folder), job -> { throw new java.util.concurrent.RejectedExecutionException(); });
        closed.changed("last words", 10, null, null, null);
        check("last words".equals(new Outbox(folder).draft().text), "a closed bubble's last change is written on the caller's thread, never dropped");
    }

    /** task_7h78g0xj: Forget takes the draft with the company's entries – also with no bubble running (UseService.forgetDraft). */
    private static void forget(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        outbox.keepDraft(new Outbox.Draft("for the old company", 3, "dev_a", null, null));
        outbox.put("http://127.0.0.1:47920", "an entry", List.of(), 1L);
        new Outbox(folder).forget("http://127.0.0.1:47920");
        check(new Outbox(folder).draft() == null && new Outbox(folder).isEmpty(), "Forget: the draft and the entries go");
        outbox.keepDraft(new Outbox.Draft("again", 0, null, null, null));
        new Outbox(folder).forget(null);
        check(new Outbox(folder).draft() == null, "a Forget without a place takes the draft too");
    }

    /** A write cut off midway (only the temp file) keeps the last whole draft; a broken file is no draft, never a crash. */
    private static void brokenFiles(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        outbox.keepDraft(new Outbox.Draft("whole", 5, null, null, null));
        Files.write(new File(folder, Outbox.DRAFT + ".tmp").toPath(), "{\"text\":\"half".getBytes(StandardCharsets.UTF_8));
        check("whole".equals(new Outbox(folder).draft().text), "the last whole draft stands");
        Files.write(new File(folder, Outbox.DRAFT).toPath(), "{\"text\":".getBytes(StandardCharsets.UTF_8));
        check(new Outbox(folder).draft() == null, "a broken file: no draft, no crash");
        outbox.keepDraft(new Outbox.Draft("next", 4, null, null, null));
        check("next".equals(new Outbox(folder).draft().text) && !new File(folder, Outbox.DRAFT + ".tmp").exists(), "the next write replaces it whole");
    }

    /** 19.12.2026 (review of #820): a take keeps its own copy of the words until they are on the disk – a write that failed is not that. */
    private static void fullDisk(File folder) throws Exception {
        Files.write(folder.toPath(), new byte[1]); // a file where the folder belongs: nothing can be written
        BubbleDraft bubble = new BubbleDraft(new Outbox(folder), Runnable::run);
        check(!bubble.commitPick("pick", 1, null, null, java.util.Map.of("place", "a")), "no acceptance when the draft write fails");
        int[] gone = { 0 };
        bubble.changed("dictated", 8, null, null, null);
        bubble.onDisk(() -> gone[0]++);
        check(new Outbox(folder).draft() == null && gone[0] == 0, "the words are not on the disk: the take stays");
        bubble.changed("dictated words", 14, null, null, null);
        check(gone[0] == 0, "also after a second write that failed");
        check(folder.delete(), "room again");
        bubble.changed("dictated words, typed", 21, null, null, null);
        check("dictated words, typed".equals(new Outbox(folder).draft().text) && gone[0] == 1, "the next write that works lets it go");
        bubble.changed("more", 4, null, null, null);
        check(gone[0] == 1, "once");
        bubble.onDisk(() -> gone[0]++);
        check(gone[0] == 2, "with the words on the disk a take goes at once");
    }

    /** A kept draft with the bubble closed lets a silent self-update run (its words come back after it); an open bubble,
     *  its work or shots and files in the draft hold it. */
    private static void update(File folder) throws Exception {
        new BubbleDraft(new Outbox(folder), Runnable::run).changed("word ".repeat(8488), 100, "dev_a", null, null);
        check(new Outbox(folder).draft() != null, "a draft is kept");
        check(!BubbleDraft.holdsUpdate(false, false, false), "kept draft, bubble closed: the update is not held");
        check(BubbleDraft.holdsUpdate(true, false, false), "bubble open: held");
        check(BubbleDraft.holdsUpdate(false, true, false), "recording, hearing or sending: held");
        check(BubbleDraft.holdsUpdate(false, false, true), "shots or picked files in the draft (memory or cache only): held");
        check("word ".repeat(8488).equals(new BubbleDraft(new Outbox(folder), Runnable::run).restore().text), "after the update the words are back");
    }

    private static void wiring(String button) {
        String busy = method(button, "boolean updateBusy()");
        check(busy.contains("BubbleDraft.holdsUpdate(look == Look.PANEL,") && busy.contains("post.unsaved(sound)")
                && !busy.contains("draft.isEmpty()") && !busy.contains("field.length()"), "updateBusy: the panel, the work and files hold an update, the kept words do not");
        String watcher = button.substring(button.indexOf("field.addTextChangedListener("), button.indexOf("editorSlot.addView(field"));
        check(watcher.contains("keepSend(); keepDraft();"), "every change of the field's text is kept");
        String start = method(button, "void start()");
        check(start.contains("kept.restore()") && start.contains("draft = before.text;") && start.contains("draftCaret = before.caret;")
                && start.contains("headId = before.recipient;"), "a new bubble brings the lost draft back, with its caret and recipient");
        check(button.contains("BubbleCaret.restore(draft, draftStart, draftCaret)") && button.contains("field.setSelection(restored.start, restored.end);"), "the caret comes back clamped to the text");
        check(method(button, "private void draftSent()").contains("keepDraft();"), "Send (and Forget, which ends in draftSent) clears the kept draft");
        check(method(button, "void forgetDraft(String origin)").contains("draftSent();"), "Forget clears it");
        String close = method(button, "void close()");
        check(close.contains("draftWork.shutdown();") && !close.contains("draftWork.shutdownNow()"), "closing never cuts a write off");
        String keep = method(button, "private void keepDraft()");
        check(keep.contains("if (closed || filling) return;") && keep.contains("kept.changed(text, caret, headDevice, headId, home.state());"), "neither the teardown nor a half-restored field overwrites the kept words");
        check(button.contains("BubbleCaret.insert(draft, draftStart, draftCaret, text)") && button.contains("if (field == null) { draft = text; draftStart = draftCaret = caret; keepDraft(); return; }"),
                "words that land while the window is gone are kept too");
    }

    private static String method(String source, String signature) {
        int start = source.indexOf(signature);
        check(start >= 0, "method " + signature);
        int open = source.indexOf('{', start), depth = 0;
        for (int i = open; i < source.length(); i++) {
            char c = source.charAt(i);
            if (c == '{') depth++;
            else if (c == '}' && --depth == 0) return source.substring(start, i + 1);
        }
        throw new AssertionError("unclosed " + signature);
    }

    private static String source(String path) throws Exception {
        String root = System.getProperty("autark.android", ".");
        return new String(Files.readAllBytes(Paths.get(root, path)), StandardCharsets.UTF_8);
    }

    private static void deleteAll(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteAll(child);
        file.delete();
    }
}
