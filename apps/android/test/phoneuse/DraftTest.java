// Owns: host checks for the bubble's one durable record per draft (Outbox, 12.12.2026; a 28-minute dictation was lost with the
// app). Against a fake PC that answers like tasks.addLine (upsert by the phone's task id, the answer lists the task's files),
// files.uploadChunk, tasks.delete and tasks.list: the record survives the process with words, version, id and every file; no
// file is lost between it and the record that names it; Send changes that record in place, keeps everything while no link
// stands and arrives once; a refused Send is the draft again; a file leaves the phone only when the task lists it; words never
// wait behind sound; screenshots and picked files are in the record; the task id is made on the phone; an older PC; a PC that
// does not hold an uploaded file; a delete; a line sent elsewhere; Continue; more files than one call takes.
// Never: a device test – that Android ends the process and a link drops needs a phone.
package com.teydralab.autark.android.phoneuse;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class DraftTest {
    private static final String HERE = "http://127.0.0.1:47920";
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** The PC as the phone sees it: lines by task id, uploaded files, every call. */
    static final class Pc implements Outbox.Wire {
        boolean up = true;
        boolean failUpload;
        boolean failAddLine;
        /** The PC takes the next addLine, its answer is lost. */
        boolean loseAnswer;
        /** A PC from before drafts: it refuses the keys it does not know, one at a time, and lists no files. */
        boolean older;
        /** Every addLine is refused for good. */
        boolean forbid;
        /** The task never lists a file it is handed (a PC that does not take them). */
        boolean takesNoFiles;
        /** A second PC of the same company: its own file ids, and an attachment it does not hold is refused. */
        boolean onlyOwnFiles;
        String prefix = "fi_";
        final List<String> calls = new ArrayList<>();
        final List<Map<String, Object>> writes = new ArrayList<>();
        final List<String> uploaded = new ArrayList<>();
        final List<String> uploadIds = new ArrayList<>();
        final List<String> deleted = new ArrayList<>();
        final Map<String, Map<String, Object>> rows = new LinkedHashMap<>();
        int tasks, stored;

        @SuppressWarnings("unchecked")
        @Override public Object call(String method, Map<String, Object> params) throws Outbox.Waiting, Outbox.Refused {
            if (!up) throw new Outbox.Waiting();
            calls.add(method);
            switch (method) {
                case "files.uploadChunk": {
                    if (failUpload) throw new Outbox.Waiting();
                    if (!Boolean.TRUE.equals(params.get("final"))) return Map.of("received", 1);
                    uploaded.add((String) params.get("name"));
                    uploadIds.add((String) params.get("uploadId"));
                    return Map.of("received", 3, "file", Map.of("id", prefix + (++stored), "name", params.get("name")));
                }
                case "tasks.addLine": {
                    if (failAddLine) throw new Outbox.Waiting();
                    if (forbid) throw new Outbox.Refused("This device adds the person's own to-dos.");
                    if (older) for (String key : new String[] { "draft", "taskId", "seq", "from" }) {
                        if (params.containsKey(key)) throw new Outbox.Refused("Invalid parameter \"params." + key + "\"");
                    }
                    List<?> attach = params.get("attachments") instanceof List ? (List<?>) params.get("attachments") : List.of();
                    check(attach.size() <= Outbox.ATTACH_MAX, "one call takes " + Outbox.ATTACH_MAX + " attachments: " + attach.size());
                    if (onlyOwnFiles) for (Object one : attach) {
                        if (!((String) ((Map<?, ?>) one).get("fileId")).startsWith(prefix)) throw new Outbox.Refused("Invalid parameter \"attachments\": expected files uploaded with files.upload.");
                    }
                    writes.add(new LinkedHashMap<>(params));
                    boolean draft = Boolean.TRUE.equals(params.get("draft"));
                    String id = params.get("taskId") != null ? (String) params.get("taskId") : "ta_" + params.get("clientId");
                    Map<String, Object> row = rows.get(id);
                    boolean sent = row != null && !"draft".equals(row.get("status"));
                    if (row == null) {
                        tasks++;
                        row = new LinkedHashMap<>();
                        row.put("id", id);
                        row.put("status", draft ? "draft" : "open");
                        row.put("notes", "");
                        row.put("files", new ArrayList<Object>());
                        row.put("ledger", Map.of("draft", new LinkedHashMap<String, Object>(Map.of("clientId", params.get("clientId"), "seq", 0L))));
                        rows.put(id, row);
                    }
                    List<Object> files = (List<Object>) row.get("files");
                    if (!takesNoFiles && (!sent || draft)) for (Object one : attach) { // a repeated Send answers the task as it stands
                        if (files.stream().noneMatch((have) -> ((Map<?, ?>) have).get("fileId").equals(((Map<?, ?>) one).get("fileId")))) files.add(one);
                    }
                    if (!sent) {
                        Map<String, Object> meta = (Map<String, Object>) ((Map<String, Object>) row.get("ledger")).get("draft");
                        long seq = params.get("seq") instanceof Number ? ((Number) params.get("seq")).longValue() : 0;
                        if (params.get("text") != null && seq >= ((Number) meta.get("seq")).longValue()) { row.put("notes", params.get("text")); meta.put("seq", seq); }
                        if (!draft) row.put("status", "open");
                    }
                    if (loseAnswer) { loseAnswer = false; throw new Outbox.Waiting(); }
                    Map<String, Object> view = new LinkedHashMap<>(row);
                    if (older) view.remove("files");
                    return Map.of("tasks", List.of(view), "failed", List.of());
                }
                case "tasks.delete": {
                    deleted.add((String) params.get("id"));
                    rows.remove(params.get("id"));
                    return Map.of("ok", true);
                }
                case "tasks.list": {
                    List<Object> drafts = new ArrayList<>();
                    for (Map<String, Object> row : rows.values()) if ("draft".equals(row.get("status"))) drafts.add(row);
                    return Map.of("tasks", drafts);
                }
                default: return null;
            }
        }

        Map<String, Object> only() { check(rows.size() == 1, "one line on the PC: " + rows.keySet()); return rows.values().iterator().next(); }
        int files(Map<String, Object> row) { return ((List<?>) row.get("files")).size(); }
    }

    public static void main(String[] args) throws Exception {
        File root = Files.createTempDirectory("draft-test").toFile();
        try {
            survivesKill(new File(root, "kill"));
            nothingLostBetweenFileAndRecord(new File(root, "moves"));
            sendOffline(new File(root, "offline"));
            refusedSend(new File(root, "refused"));
            onlyListedFilesLeave(new File(root, "listed"));
            textFirst(new File(root, "lanes"));
            closedWithAttachment(new File(root, "attached"));
            phoneMadeId(new File(root, "id"));
            olderPc(new File(root, "older"));
            otherPc(new File(root, "other"));
            deletes(new File(root, "delete"));
            sentElsewhere(new File(root, "elsewhere"));
            continues(new File(root, "continue"));
            manyFiles(new File(root, "many"));
            releasedEntry(new File(root, "released"));
            draftUploadIsPrivate(new File(root, "private"));
        } finally {
            deleteAll(root);
        }
        System.out.println("DraftTest: " + assertions + " assertions passed");
    }

    /** A draft's piece goes up as a private draft file (upd_: an older PC refuses it before storing it, and no PC shares it before a draft row names it); a file first uploaded at Send is a normal one. */
    private static void draftUploadIsPrivate(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        Pc pc = new Pc();
        String id = Outbox.newId();
        edit(outbox, id, "words", 1);
        piece(outbox, id, 1, 2);
        run(outbox, pc);
        check(pc.uploadIds.size() == 1 && pc.uploadIds.get(0).startsWith("upd_"), "the draft's piece: a draft upload id " + pc.uploadIds);
        outbox.send(id, HERE, "words", "words", List.of(new Outbox.Part("shot.jpg", "image/jpeg", new byte[] { 2 }).as(Outbox.SHOT)), 3);
        run(outbox, pc);
        check(pc.uploadIds.size() == 2 && pc.uploadIds.get(1).startsWith("up_") && !pc.uploadIds.get(1).startsWith("upd_"), "the shot first uploaded at Send: the normal id " + pc.uploadIds);
    }

    private static Outbox.Item piece(Outbox outbox, String id, int value, long now) throws Exception {
        return outbox.add(id, HERE, Outbox.DICTATION, "p" + value + ".wav", "audio/wav", 5000, new byte[] { (byte) value }, null, now);
    }

    private static void edit(Outbox outbox, String id, String words, long now) throws Exception {
        outbox.edit(id, HERE, words, words.length(), "dev_a", "ch_1", true, now);
    }

    /** Both lanes until nothing moves, as TodoButton runs them. */
    private static Outbox.Round run(Outbox outbox, Pc pc) throws Exception {
        Outbox.Round all = outbox.round(pc, HERE);
        for (int i = 0; i < 3; i++) {
            outbox.upload(pc, HERE, null);
            Outbox.Round next = outbox.round(pc, HERE);
            all.sent.addAll(next.sent);
            all.refused.addAll(next.refused);
            all.why.addAll(next.why);
            all.waiting = next.waiting;
        }
        return all;
    }

    private static byte[] bytes(Outbox outbox, String id, Outbox.Item item) throws Exception { return Files.readAllBytes(outbox.file(id, item).toPath()); }

    /** A new process over the same folder reads the words, the version, the id and every file. */
    private static void survivesKill(File folder) throws Exception {
        Outbox first = new Outbox(folder);
        String id = Outbox.newId(), words = "word ".repeat(8488) + "end.";
        edit(first, id, words, 100);
        for (int i = 1; i <= 28; i++) piece(first, id, i, 100 + i);
        long seq = first.get(id).seq;
        Outbox.Entry back = new Outbox(folder).current(HERE);
        check(back != null && back.id.equals(id) && id.equals(back.taskId) && back.seq == seq && words.equals(back.text) && back.caret == words.length(), "id, version, words, caret");
        check(back.files.size() == 28 && back.pieces() == 28, "all 28 pieces: " + back.files.size());
        for (int i = 0; i < 28; i++) check(Arrays.equals(bytes(new Outbox(folder), id, back.files.get(i)), new byte[] { (byte) (i + 1) }), "piece " + (i + 1) + " byte for byte");
        check(new Outbox(folder).isEmpty(), "a draft is nothing to send");
    }

    /** A kill or a failed write between a file and the record that names it loses nothing. */
    private static void nothingLostBetweenFileAndRecord(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        String id = Outbox.newId();
        edit(outbox, id, "words", 1);
        piece(outbox, id, 1, 2);
        File audio = outbox.file(id, outbox.get(id).files.get(0));
        File blocker = new File(new File(folder, id), "entry.json.tmp"); // the next write of the record fails here
        check(blocker.mkdirs(), "blocked");

        File source = new File(folder.getParentFile(), "take.m4a");
        Files.write(source.toPath(), new byte[] { 9 });
        try { outbox.add(id, HERE, TodoPost.AUDIO, "take.m4a", "audio/mp4", 1000, null, source, 3); check(false, "the write fails"); }
        catch (java.io.IOException expected) { check(source.isFile(), "the recording is where it was until the record names its copy"); }
        try { outbox.send(id, HERE, "words", "words", List.of(new Outbox.Part("shot.jpg", "image/jpeg", new byte[] { 2 })), 4); check(false, "the Send fails"); }
        catch (java.io.IOException expected) { check(audio.isFile(), "Send moves no file of the draft"); }
        Outbox.Entry after = new Outbox(folder).current(HERE);
        check(after != null && after.draft && "words".equals(after.text) && after.files.size() == 1, "the draft stands whole");
        check(blocker.delete(), "unblocked");

        // a dictation piece on the disk whose record was never written: its bytes exist nowhere else
        Files.write(new File(new File(folder, id), "d9-4000.bin").toPath(), new byte[] { 7 });
        Outbox.Entry adopted = new Outbox(folder).get(id);
        check(adopted.files.size() == 2 && adopted.pieces() == 2 && adopted.files.get(1).ms == 4000, "the piece written just before the kill is taken in: " + adopted.files.size());
        check(audio.isFile() && outbox.send(id, HERE, "words", "words", new ArrayList<>(), 5).files.size() == 2 && audio.isFile(), "after Send the piece is still the same file");

        File half = new File(folder, "cut");
        check(half.mkdirs(), "a folder");
        Files.write(new File(half, "d1-10.bin").toPath(), new byte[] { 1 });
        new Outbox(folder).all();
        check(new File(half, "d1-10.bin").isFile(), "a folder with audio and no record is never deleted");
    }

    private static void sendOffline(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        Pc pc = new Pc();
        String id = Outbox.newId();
        edit(outbox, id, "hello", 1);
        check(!run(outbox, pc).waiting && "hello".equals(pc.only().get("notes")), "the draft is on the PC");
        piece(outbox, id, 1, 2);
        pc.up = false;
        Outbox.Entry sent = outbox.send(id, HERE, "hello world", "hello world", List.of(new Outbox.Part("shot.jpg", "image/jpeg", new byte[] { 2 }).as(Outbox.SHOT)), 3);
        check(sent.id.equals(id) && !sent.draft && outbox.size() == 1 && new File(folder, id).isDirectory() && folder.list().length == 1, "the same record, its intent changed");
        for (int i = 0; i < 3; i++) {
            Outbox later = new Outbox(folder);
            check(later.round(pc, HERE).waiting && later.upload(pc, HERE, null) && later.size() == 1 && later.get(id).files.size() == 2, "no link: everything kept");
        }
        pc.up = true;
        pc.loseAnswer = false;
        Outbox back = new Outbox(folder);
        back.upload(pc, HERE, null);
        pc.loseAnswer = true; // the Send arrives, the phone hears nothing
        back.round(pc, HERE);
        Outbox.Round round = run(new Outbox(folder), pc);
        check(round.sent.size() == 1 && round.refused.isEmpty() && new Outbox(folder).all().isEmpty(), "sent, nothing left: " + round.why);
        check(pc.tasks == 1 && "open".equals(pc.only().get("status")) && "hello world".equals(pc.only().get("notes")) && pc.files(pc.only()) == 2, "arrived once, whole");
        check(pc.uploaded.size() == 2, "each file up once: " + pc.uploaded);
    }

    private static void refusedSend(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        Pc pc = new Pc();
        String id = Outbox.newId();
        edit(outbox, id, "half", 1);
        piece(outbox, id, 4, 2);
        outbox.send(id, HERE, "all the words", "all the words (locked)", List.of(new Outbox.Part("shot.jpg", "image/jpeg", new byte[] { 6 }).as(Outbox.SHOT)), 3);
        pc.forbid = true;
        Outbox.Round round = run(outbox, pc);
        check(round.refused.size() == 1 && outbox.isEmpty(), "refused: nothing waits to go");
        Outbox.Entry back = new Outbox(folder).current(HERE);
        check(back != null && back.id.equals(id) && "all the words".equals(back.text) && back.files.size() == 2, "the person's words and both files are the draft again");
        check(Arrays.equals(bytes(outbox, id, back.files.get(0)), new byte[] { 4 }) && Arrays.equals(bytes(outbox, id, back.files.get(1)), new byte[] { 6 }), "byte for byte");
        pc.forbid = false;
        outbox.send(id, HERE, back.text, back.text, new ArrayList<>(), 4);
        check(run(outbox, pc).sent.size() == 1 && outbox.all().isEmpty() && pc.files(pc.only()) == 2, "the next Send takes both");
    }

    /** MUST 3: the phone releases only the file ids the answer lists on the task. */
    private static void onlyListedFilesLeave(File folder) throws Exception {
        // the line was sent from the PC's card meanwhile; the phone's Send answers that task, which lacks the phone's shot
        Outbox outbox = new Outbox(new File(folder, "card"));
        Pc pc = new Pc();
        String id = Outbox.newId();
        edit(outbox, id, "from the card", 1);
        run(outbox, pc);
        outbox.send(id, HERE, "from the card", "from the card", List.of(new Outbox.Part("shot.jpg", "image/jpeg", new byte[] { 6 }).as(Outbox.SHOT)), 2);
        pc.only().put("status", "open");
        check(run(outbox, pc).sent.size() == 1 && outbox.all().isEmpty() && pc.files(pc.only()) == 1, "the shot went on the sent task with a later write");

        // a PC that answers without ever listing the file: it stays on the phone, as a draft
        Outbox none = new Outbox(new File(folder, "none"));
        Pc deaf = new Pc();
        deaf.takesNoFiles = true;
        String other = Outbox.newId();
        edit(none, other, "keep my audio", 1);
        piece(none, other, 5, 2);
        none.send(other, HERE, "keep my audio", "keep my audio", new ArrayList<>(), 3);
        Outbox.Round round = run(none, deaf);
        check(round.refused.size() == 1 && none.isEmpty(), "the person is told");
        Outbox.Entry kept = none.current(HERE);
        check(kept != null && !kept.id.equals(other) && kept.files.size() == 1 && Arrays.equals(bytes(none, kept.id, kept.files.get(0)), new byte[] { 5 }), "the audio is still on the phone");
    }

    private static void textFirst(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        Pc pc = new Pc();
        pc.failUpload = true;
        String id = Outbox.newId();
        piece(outbox, id, 1, 1);
        edit(outbox, id, "first", 2);
        check(outbox.upload(pc, HERE, null), "the upload waits");
        outbox.round(pc, HERE);
        check("first".equals(pc.only().get("notes")), "the words go anyway");
        outbox.send(id, HERE, "first and last", "first and last", new ArrayList<>(), 3);
        outbox.put(HERE, "a later task", new ArrayList<>(), 4);
        Outbox.Round round = outbox.round(pc, HERE);
        check(!round.waiting && round.sent.size() == 1 && "a later task".equals(round.sent.get(0).text), "a Send waiting for sound holds nothing behind it");
        check("first and last".equals(pc.rows.get(id).get("notes")) && "draft".equals(pc.rows.get(id).get("status")), "its words are on the PC before its sound");
        pc.failUpload = false;
        run(outbox, pc);
        check("open".equals(pc.rows.get(id).get("status")) && pc.files(pc.rows.get(id)) == 1 && outbox.all().isEmpty(), "then it goes, with the sound");
    }

    /** MUST 5: a shot, a photo, a recording and a picked file are in the record; a closed bubble with them survives. */
    private static void closedWithAttachment(File folder) throws Exception {
        BubbleDraft bubble = new BubbleDraft(new Outbox(folder), Runnable::run, null);
        bubble.add(HERE, Outbox.SHOT, "shot.jpg", "image/jpeg", 0, new byte[] { 1 }, null, 1);
        File picked = new File(folder.getParentFile(), "report.pdf");
        Files.write(picked.toPath(), "pdf".getBytes(StandardCharsets.UTF_8));
        bubble.add(HERE, TodoPost.FILE, "report.pdf", "application/pdf", 0, null, picked, 2);
        check(!picked.exists() && bubble.pickedBytes() == 3, "the record took the picked file over");
        bubble.open(false, 3);
        check(!BubbleDraft.holdsUpdate(false, false), "it holds no update: it is on the disk");
        BubbleDraft restarted = new BubbleDraft(new Outbox(folder), Runnable::run, null);
        Outbox.Entry back = restarted.restore(HERE, 4);
        check(back != null && restarted.all().size() == 2 && !back.open, "both files come back, without a word typed");
    }

    /** MUST 8: the phone makes the task id at the first keystroke; every write and the Send carry it and a growing seq. */
    private static void phoneMadeId(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        BubbleDraft bubble = new BubbleDraft(outbox, Runnable::run, null);
        bubble.changed(HERE, "a", 1, null, null, true);
        String id = bubble.id();
        check(id != null && id.matches("task_[a-z0-9]{24}"), "the id at the first keystroke: " + id);
        Pc pc = new Pc();
        outbox.round(pc, HERE);
        bubble.changed(HERE, "ab", 2, null, null, true);
        outbox.round(pc, HERE);
        outbox.send(id, HERE, "ab", "ab", new ArrayList<>(), 0);
        outbox.round(pc, HERE);
        long last = 0;
        for (Map<String, Object> write : pc.writes) {
            check(id.equals(write.get("taskId")) && id.equals(write.get("clientId")), "every call names the line: " + write);
            long seq = ((Number) write.get("seq")).longValue();
            check(seq >= last, "seq only grows");
            last = seq;
        }
        Map<String, Object> send = pc.writes.get(pc.writes.size() - 1);
        check(!send.containsKey("draft") && pc.writes.get(0).containsKey("draft") && pc.tasks == 1, "one line, the Send without draft");
    }

    private static void olderPc(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        Pc pc = new Pc();
        pc.older = true;
        String id = Outbox.newId();
        edit(outbox, id, "words", 1);
        piece(outbox, id, 1, 2);
        check(!run(outbox, pc).waiting && pc.rows.isEmpty() && outbox.current(HERE) != null, "no drafts there: the draft stays on the phone");
        outbox.send(id, HERE, "words", "words", new ArrayList<>(), 3);
        Outbox.Round round = run(outbox, pc);
        Map<String, Object> send = pc.writes.get(pc.writes.size() - 1);
        check(round.sent.size() == 1 && outbox.all().isEmpty(), "Send goes: " + round.why);
        check(!send.containsKey("taskId") && !send.containsKey("seq") && !send.containsKey("from") && ((List<?>) send.get("attachments")).size() == 1, "as that PC knows it: " + send.keySet());
    }

    /** A piece went up through PC A; the link now goes to PC B, which does not hold that file: the bytes go up again. */
    private static void otherPc(File folder) throws Exception {
        for (boolean send : new boolean[] { false, true }) {
            Outbox outbox = new Outbox(new File(folder, send ? "send" : "write"));
            Pc a = new Pc();
            String id = Outbox.newId();
            edit(outbox, id, "words", 1);
            outbox.round(a, HERE);
            piece(outbox, id, 1, 2);
            outbox.upload(a, HERE, null);
            Pc b = new Pc();
            b.onlyOwnFiles = true;
            b.prefix = "fb_";
            if (send) outbox.send(id, HERE, "words", "words", new ArrayList<>(), 3);
            Outbox.Round round = run(outbox, b);
            check(round.refused.isEmpty() && b.uploaded.equals(List.of("p1.wav")) && b.files(b.only()) == 1, "B holds the piece: " + b.uploaded + round.why);
            check(send ? outbox.all().isEmpty() && "open".equals(b.only().get("status")) : outbox.get(id).files.get(0).attached, send ? "sent" : "the draft is not stuck");
        }
    }

    private static void deletes(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        Pc pc = new Pc();
        String never = Outbox.newId();
        edit(outbox, never, "never sent", 1);
        outbox.delete(never);
        check(outbox.all().isEmpty() && pc.calls.isEmpty(), "never written: gone at once");
        String id = Outbox.newId();
        edit(outbox, id, "written", 2);
        outbox.round(pc, HERE);
        edit(outbox, id, "", 3);
        pc.up = false;
        check(outbox.round(pc, HERE).waiting && new Outbox(folder).get(id).deleted && new Outbox(folder).current(HERE) == null, "offline: the delete waits");
        pc.up = true;
        outbox.round(pc, HERE);
        check(pc.deleted.equals(List.of(id)) && outbox.all().isEmpty(), "tasks.delete, then the record goes");
    }

    /** The PC's card sent the line while the person still wrote: what the task lacks goes on as a new draft. */
    private static void sentElsewhere(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        Pc pc = new Pc();
        BubbleDraft bubble = new BubbleDraft(outbox, Runnable::run, null);
        bubble.changed(HERE, "a", 1, null, null, true);
        String id = bubble.id();
        outbox.round(pc, HERE);
        pc.only().put("status", "open");
        piece(outbox, id, 1, 2);
        bubble.changed(HERE, "a and more", 10, null, null, true);
        run(outbox, pc);
        check("a".equals(pc.rows.get(id).get("notes")), "the sent task's words stay");
        check(!bubble.id().equals(id) && "a and more".equals(outbox.get(bubble.id()).text), "the bubble goes on with a new line");
        check(pc.rows.containsKey(bubble.id()) && "draft".equals(pc.rows.get(bubble.id()).get("status")), "which the PC has as a draft");
    }

    private static void continues(File folder) throws Exception {
        Outbox one = new Outbox(new File(folder, "one")), two = new Outbox(new File(folder, "two"));
        Pc pc = new Pc();
        String id = Outbox.newId();
        edit(one, id, "v2", 10);
        piece(one, id, 1, 11);
        run(one, pc);
        Outbox.Entry joined = two.reconcile(pc, HERE, id, 20);
        check(joined != null && "v2".equals(joined.text) && id.equals(joined.taskId) && id.equals(joined.clientId), "another phone gets the words under the same ids");
        check(joined.files.size() == 1 && Outbox.REMOTE.equals(joined.files.get(0).kind) && joined.files.get(0).attached && !joined.files.get(0).local, "and the PC's file");
        edit(two, id, "v3", 30);
        run(two, pc);
        check("v3".equals(pc.only().get("notes")) && "v3".equals(one.reconcile(pc, HERE, id, 40).text), "newer words win on both");
        check(two.reconcile(pc, HERE, Outbox.newId(), 50) == null, "no line anywhere: nothing");
    }

    /** 28 pieces of a long take plus files: no call carries more than the PC takes, all of them end on the task. */
    private static void manyFiles(File folder) throws Exception {
        for (boolean older : new boolean[] { false, true }) {
            Outbox outbox = new Outbox(new File(folder, "p" + older));
            Pc pc = new Pc();
            pc.older = older;
            String id = Outbox.newId();
            edit(outbox, id, "long", 1);
            for (int i = 1; i <= 45; i++) piece(outbox, id, i, 1 + i);
            outbox.send(id, HERE, "long", "long", new ArrayList<>(), 100);
            Outbox.Round round = run(outbox, pc);
            if (!older) check(outbox.all().isEmpty() && pc.files(pc.only()) == 45, "all 45 on the task: " + round.why);
            else check(outbox.current(HERE) != null && outbox.current(HERE).files.size() == 25, "a PC that takes 20: the rest stays on the phone as a draft");
        }
    }

    /** An entry the released app wrote (no draft, no task id) still goes out as it was. */
    private static void releasedEntry(File folder) throws Exception {
        File dir = new File(folder, "e5-abc");
        check(dir.mkdirs(), "a folder");
        Files.write(new File(dir, "0.bin").toPath(), new byte[] { 1 });
        Files.write(new File(dir, "entry.json").toPath(), ("{\"place\":\"" + HERE + "\",\"clientId\":\"c-old\",\"text\":\"old\",\"at\":5,"
                + "\"files\":[{\"stored\":\"0.bin\",\"name\":\"a.jpg\",\"mime\":\"image/jpeg\"}]}").getBytes(StandardCharsets.UTF_8));
        Outbox outbox = new Outbox(folder);
        Pc pc = new Pc();
        check(outbox.size() == 1, "read as a Send");
        Outbox.Round round = run(outbox, pc);
        Map<String, Object> send = pc.writes.get(0);
        check(round.sent.size() == 1 && outbox.all().isEmpty() && "c-old".equals(send.get("clientId")) && !send.containsKey("taskId") && "old".equals(send.get("text")), "sent as before: " + send);
    }

    private static void deleteAll(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteAll(child);
        file.delete();
    }
}
