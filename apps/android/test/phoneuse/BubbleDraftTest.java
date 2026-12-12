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
            update(new File(root, "update"));
            finished(new File(root, "finished"));
            wiring(source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java"));
        } finally {
            deleteAll(root);
        }
        System.out.println("BubbleDraftTest: " + assertions + " assertions passed");
    }

    private static final String HERE = "http://127.0.0.1:47920";

    /** The 12.12.2026 case: about 42,000 dictated characters, the caret near their end, then the process dies. */
    private static void keptAndRestored(File folder) throws Exception {
        String words = "word ".repeat(8488) + "end.";
        check(words.length() == 42_444, "a draft longer than any old cap: " + words.length());
        BubbleDraft bubble = new BubbleDraft(new Outbox(folder), Runnable::run, null);
        bubble.changed(HERE, words, 42_442, "dev_a", "ch_1", true);
        // the process ends: a new bubble over the same folder
        DraftLines.Line back = new BubbleDraft(new Outbox(folder), Runnable::run, null).restore(HERE, 5L);
        check(back != null && back.text.equals(words), "every word comes back");
        check(back.caret == 42_442 && "dev_a".equals(back.device) && "ch_1".equals(back.recipient), "with its caret, its company and the recipient it keeps");
        check(new Outbox(folder).isEmpty() && new Outbox(folder).entries().isEmpty(), "a draft line is no outbox entry: nothing is sent by keeping it");
        bubble.changed(HERE, "", -1, "dev_a", "ch_1", true);
        check(new Outbox(folder).lines().current(HERE) == null && new Outbox(folder).lines().all().isEmpty(), "an emptied draft: the line goes");
        BubbleDraft next = new BubbleDraft(new Outbox(folder), Runnable::run, null);
        next.changed(HERE, "Ruf an", -1, null, null, false);
        DraftLines.Line plain = new Outbox(folder).lines().current(HERE);
        check(plain != null && plain.caret == -1 && plain.device == null && plain.recipient == null && !plain.clientId.equals(back.clientId), "the next words are a new line: no link, no recipient, the caret at the end");
    }

    /** Changes while a write is waiting become one write of the newest state; a change during a write queues one more. */
    private static void newestWins(File folder) throws Exception {
        List<Runnable> queue = new ArrayList<>();
        BubbleDraft bubble = new BubbleDraft(new Outbox(folder), queue::add, null);
        bubble.changed(HERE, "a", 1, null, null, true);
        bubble.changed(HERE, "ab", 2, null, null, true);
        bubble.changed(HERE, "abc", 3, null, null, true);
        check(queue.size() == 1, "one write waits, not three: " + queue.size());
        check(new Outbox(folder).lines().current(HERE) == null, "nothing on the caller's thread");
        queue.remove(0).run();
        check("abc".equals(new Outbox(folder).lines().current(HERE).text), "the newest state is written");
        bubble.changed(HERE, "abcd", 4, null, null, true);
        check(queue.size() == 1, "a later change queues again");
        queue.remove(0).run();
        check("abcd".equals(new Outbox(folder).lines().current(HERE).text), "and is written");
        BubbleDraft closed = new BubbleDraft(new Outbox(folder), job -> { throw new java.util.concurrent.RejectedExecutionException(); }, null);
        closed.adopt(new Outbox(folder).lines().current(HERE).clientId);
        closed.changed(HERE, "last words", 10, null, null, false);
        check("last words".equals(new Outbox(folder).lines().current(HERE).text), "a closed bubble's last change is written on the caller's thread, never dropped");
        int[] ran = { 0 };
        BubbleDraft counted = new BubbleDraft(new Outbox(new File(folder, "other")), Runnable::run, () -> ran[0]++);
        counted.changed(HERE, "x", 1, null, null, true);
        check(ran[0] == 1, "every write on the disk starts the sync");
    }

    /** A Send or a Forget ends the line: a late change never brings it back, the next words are a new line. */
    private static void finished(File folder) throws Exception {
        List<Runnable> queue = new ArrayList<>();
        BubbleDraft bubble = new BubbleDraft(new Outbox(folder), queue::add, null);
        bubble.changed(HERE, "sent words", 3, null, null, true);
        String line = bubble.id();
        bubble.finish();
        queue.remove(0).run();
        check(bubble.id() == null && new Outbox(folder).lines().get(line) == null, "a write that was waiting at Send is dropped");
        bubble.changed(HERE, "new words", 3, null, null, true);
        check(bubble.id() != null && !bubble.id().equals(line), "the next words are a new line");
    }

    /** task_7h78g0xj: Forget takes the draft lines with the company's entries – also with no bubble running (UseService.forgetDraft). */
    private static void forget(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        outbox.lines().edit("c-1", HERE, "for the old company", 3, "dev_a", null, true, 1L);
        outbox.put(HERE, "an entry", List.of(), 1L);
        new Outbox(folder).forget(HERE);
        check(new Outbox(folder).lines().all().isEmpty() && new Outbox(folder).isEmpty(), "Forget: the draft line and the entries go");
        outbox.lines().edit("c-2", HERE, "again", 0, null, null, true, 2L);
        new Outbox(folder).forget(null);
        check(new Outbox(folder).lines().all().isEmpty(), "a Forget without a place takes the draft line too");
    }

    /** The hotfix build kept draft.json: read once into a line, removed; a broken file is no draft and never a crash. */
    private static void brokenFiles(File folder) throws Exception {
        folder.mkdirs();
        Files.write(new File(folder, "draft.json").toPath(), "{\"text\":\"kept by the hotfix\",\"caret\":4,\"device\":\"dev_a\"}".getBytes(StandardCharsets.UTF_8));
        DraftLines.Line line = new BubbleDraft(new Outbox(folder), Runnable::run, null).restore(HERE, 7L);
        check(line != null && "kept by the hotfix".equals(line.text) && line.caret == 4 && "dev_a".equals(line.device), "draft.json comes back as a line");
        check(!new File(folder, "draft.json").exists() && new Outbox(folder).lines().all().size() == 1, "and is removed: one store");
        Files.write(new File(folder, "draft.json").toPath(), "{\"text\":".getBytes(StandardCharsets.UTF_8));
        check(new Outbox(folder).migrate(HERE, 8L) == null, "a broken file: no draft, no crash");
        File dir = new File(folder, DraftLines.PREFIX + line.clientId);
        Files.write(new File(dir, "line.json").toPath(), "{\"clientId\":".getBytes(StandardCharsets.UTF_8));
        check(new Outbox(folder).lines().current(HERE) == null && !dir.exists(), "a broken line file is no draft: it goes");
    }

    /** A kept draft with the bubble closed lets a silent self-update run (its words come back after it); an open bubble, its work
     *  or shots and files not on the line yet (memory only) hold it. */
    private static void update(File folder) throws Exception {
        new BubbleDraft(new Outbox(folder), Runnable::run, null).changed(HERE, "word ".repeat(8488), 100, "dev_a", null, false);
        check(new Outbox(folder).lines().current(HERE) != null, "a draft is kept");
        check(!BubbleDraft.holdsUpdate(false, false, false), "kept draft, bubble closed: the update is not held");
        check(BubbleDraft.holdsUpdate(true, false, false), "bubble open: held");
        check(BubbleDraft.holdsUpdate(false, true, false), "recording, hearing or sending: held");
        check(BubbleDraft.holdsUpdate(false, false, true), "shots or files in the draft (memory only): held");
        check("word ".repeat(8488).equals(new BubbleDraft(new Outbox(folder), Runnable::run, null).restore(HERE, 9L).text), "after the update the words are back");
    }

    private static void wiring(String button) {
        String busy = method(button, "boolean updateBusy()");
        check(busy.contains("BubbleDraft.holdsUpdate(look == Look.PANEL,") && busy.contains("!post.bare()")
                && !busy.contains("draft.isEmpty()") && !busy.contains("field.length()"), "updateBusy: the panel, the work and files hold an update, the kept words do not");
        String watcher = button.substring(button.indexOf("field.addTextChangedListener("), button.indexOf("input.addView(field"));
        check(watcher.contains("keepSend(); keepDraft();"), "every change of the field's text is kept");
        String start = method(button, "void start()");
        check(start.contains("kept.restore(company(),") && start.contains("draft = before.text;") && start.contains("draftCaret = before.caret;")
                && start.contains("headId = before.recipient;"), "a new bubble brings the lost draft back, with its caret and recipient");
        check(button.contains("if (draftCaret >= 0) field.setSelection(BubbleCaret.at(draftCaret, field.length()));"), "the caret comes back clamped to the text");
        check(method(button, "private void draftSent()").contains("keepDraft();"), "Send (and Forget, which ends in draftSent) clears the kept draft");
        check(method(button, "void forgetDraft(String origin)").contains("draftSent();") && method(button, "private void draftSent()").contains("kept.finish();"), "Forget clears it and ends the line");
        String close = method(button, "void close()");
        check(close.contains("draftWork.shutdown();") && !close.contains("draftWork.shutdownNow()"), "closing never cuts a write off");
        String keep = method(button, "private void keepDraft()");
        check(keep.contains("if (closed) return;") && keep.contains("kept.changed(company(), text, caret, headDevice, headId, look == Look.PANEL);"), "the teardown never overwrites the kept words");
        check(button.contains("draft = SpokenAudio.join(draft, words); keepDraft();") && button.contains("else { draft = next; keepDraft(); }"),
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
