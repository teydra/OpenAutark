// Owns: host checks for the bubble's draft as a task line (DraftLines, 12.12.2026, Vera's design B; a 28-minute dictation was lost
// with the app). Against a fake PC that answers like tasks.addLine {draft}, files.uploadChunk, tasks.delete and tasks.list: a
// draft survives the process and comes back with its task id; the first write has the client id only, every later write, piece
// upload and Send carry the task id; writes made offline wait and go out once the link stands; the words are never behind the
// audio; a piece leaves the phone only after the PC confirmed it, a broken upload resends only that piece; Send turns the same
// line into the task and sends no attachment the row has; a delete reaches the PC; an older PC leaves the line local; a line
// the PC says was sent ends; a reopened line (Continue) is joined with the PC's by the newer words.
// Never: a device test – that Android ends the process and a link drops needs a phone.
package com.teydralab.autark.android.phoneuse;

import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class DraftLinesTest {
    private static final String HERE = "http://127.0.0.1:47920";
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** The PC as the phone sees it: draft rows by task id, uploaded files, every call. */
    private static final class Pc implements Outbox.Wire {
        boolean up = true;
        boolean failUpload;
        boolean failAddLine;
        boolean refuseDraft;
        /** A second PC of the same company: its own file ids, and an attachment it does not hold is refused (its files door). */
        boolean onlyOwnFiles;
        String prefix = "fi_";
        final List<String> calls = new ArrayList<>();
        final List<Map<String, Object>> writes = new ArrayList<>();
        final List<String> uploaded = new ArrayList<>();
        final List<String> deleted = new ArrayList<>();
        final Map<String, Map<String, Object>> rows = new LinkedHashMap<>();
        int tasks, stored;

        final List<String> uploadIds = new ArrayList<>();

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
                    boolean draft = Boolean.TRUE.equals(params.get("draft"));
                    if (draft && refuseDraft) throw new Outbox.Refused("Invalid parameter \"params.draft\"");
                    if (onlyOwnFiles && params.get("attachments") instanceof List) for (Object one : (List<?>) params.get("attachments")) {
                        if (!((String) ((Map<?, ?>) one).get("fileId")).startsWith(prefix)) throw new Outbox.Refused("Invalid parameter \"attachments\": expected files uploaded with files.upload.");
                    }
                    writes.add(new LinkedHashMap<>(params));
                    Map<String, Object> row = null;
                    Object id = params.get("taskId");
                    if (id != null) row = rows.get(id);
                    if (row == null) for (Map<String, Object> one : rows.values()) if (params.get("clientId").equals(((Map<String, Object>) ((Map<String, Object>) one.get("ledger")).get("draft")).get("clientId"))) row = one;
                    if (row == null) {
                        row = new LinkedHashMap<>();
                        row.put("id", "ta_" + (++tasks));
                        row.put("status", draft ? "draft" : "open");
                        row.put("notes", "");
                        row.put("files", new ArrayList<Object>());
                        row.put("ledger", new LinkedHashMap<String, Object>(Map.of("draft", new LinkedHashMap<String, Object>(Map.of("clientId", params.get("clientId"), "seq", 0L)))));
                        rows.put((String) row.get("id"), row);
                    }
                    if (!"draft".equals(row.get("status")) && draft) { // sent already: only late files are added
                        if (params.get("attachments") instanceof List) ((List<Object>) row.get("files")).addAll((List<?>) params.get("attachments"));
                        return Map.of("tasks", List.of(row));
                    }
                    Map<String, Object> meta = (Map<String, Object>) ((Map<String, Object>) row.get("ledger")).get("draft");
                    long seq = params.get("seq") instanceof Number ? ((Number) params.get("seq")).longValue() : 0;
                    if (params.get("text") != null && seq >= ((Number) meta.get("seq")).longValue()) { row.put("notes", params.get("text")); meta.put("seq", seq); }
                    if (params.get("pieces") != null) meta.put("pieces", params.get("pieces"));
                    if (params.get("open") != null) meta.put("open", params.get("open"));
                    if (!draft) row.put("status", "open");
                    if (params.get("attachments") instanceof List) {
                        List<Object> files = (List<Object>) row.get("files");
                        for (Object one : (List<?>) params.get("attachments")) {
                            boolean have = false;
                            for (Object f : files) if (((Map<?, ?>) f).get("fileId").equals(((Map<?, ?>) one).get("fileId"))) have = true;
                            if (!have) files.add(one);
                        }
                    }
                    return Map.of("tasks", List.of(row));
                }
                case "tasks.delete": {
                    deleted.add((String) params.get("id"));
                    rows.remove(params.get("id"));
                    return Map.of("ok", true);
                }
                case "tasks.list": return Map.of("tasks", new ArrayList<Object>(rows.values()));
                default: return null;
            }
        }

        Map<String, Object> only() { return rows.values().iterator().next(); }
        int files(Map<String, Object> row) { return ((List<?>) row.get("files")).size(); }
    }

    public static void main(String[] args) throws Exception {
        File root = Files.createTempDirectory("draft-lines-test").toFile();
        try {
            survivesKill(new File(root, "kill"));
            offline(new File(root, "offline"));
            wordsNotBehindAudio(new File(root, "lanes"));
            pieces(new File(root, "pieces"));
            send(new File(root, "send"));
            deletes(new File(root, "delete"));
            olderPc(new File(root, "older"));
            sentMeanwhile(new File(root, "sent"));
            sentWithPiecesWaiting(new File(root, "late"));
            continues(new File(root, "continue"));
            otherPc(new File(root, "other"));
        } finally {
            deleteAll(root);
        }
        System.out.println("DraftLinesTest: " + assertions + " assertions passed");
    }

    /** A draft survives a process kill and is restored with its task id; the first write has the client id only, the later ones the task id. */
    private static void survivesKill(File folder) throws Exception {
        String words = "word ".repeat(8488) + "end.";
        DraftLines first = new DraftLines(folder);
        Pc pc = new Pc();
        first.edit("c1", HERE, words, 42_442, "dev_a", "ch_1", true, 1L);
        check(!first.write(pc, HERE), "the write went through");
        Map<String, Object> one = pc.writes.get(0);
        check(pc.writes.size() == 1 && "c1".equals(one.get("clientId")) && !one.containsKey("taskId") && Boolean.TRUE.equals(one.get("draft")), "the first write: the client id, draft, no task id");
        check(words.equals(one.get("text")), "the whole words, not cut: " + String.valueOf(one.get("text")).length());
        String id = (String) pc.only().get("id");
        check(id.equals(first.get("c1").taskId), "the PC's task id is kept");
        // the process dies; a new one over the same folder
        DraftLines second = new DraftLines(folder);
        DraftLines.Line back = second.current(HERE);
        check(back != null && words.equals(back.text) && back.caret == 42_442 && id.equals(back.taskId) && "dev_a".equals(back.device), "restored: the words, the caret, the company, the task id");
        second.edit("c1", HERE, words + " more", 42_447, "dev_a", "ch_1", true, 2L);
        check(!second.write(pc, HERE) && pc.writes.size() == 2 && id.equals(pc.writes.get(1).get("taskId")) && (words + " more").equals(pc.only().get("notes")), "a later write carries the task id and the newest words");
        int calls = pc.calls.size();
        check(!second.write(pc, HERE) && pc.calls.size() == calls, "nothing changed: nothing is sent");
        check(pc.rows.size() == 1, "one row for the whole draft");
    }

    /** Writes made offline wait; once the link stands the newest state goes (the first write by client id), then the piece with the task id. */
    private static void offline(File folder) throws Exception {
        DraftLines lines = new DraftLines(folder);
        Pc pc = new Pc();
        pc.up = false;
        lines.edit("c2", HERE, "one", 3, null, null, true, 1L);
        lines.add("c2", HERE, DraftLines.DICTATION, "p1.wav", "audio/wav", 5000, new byte[] { 1, 2, 3 }, null, false, 2L);
        check(lines.write(pc, HERE) && lines.upload(pc, HERE), "offline: both loops wait");
        lines.edit("c2", HERE, "one two", 7, null, null, true, 3L);
        check(pc.calls.isEmpty() && lines.get("c2").taskId == null, "nothing went out, no task id yet");
        pc.up = true;
        check(!lines.write(pc, HERE), "the link stands: the words go");
        check(pc.writes.size() == 1 && !pc.writes.get(0).containsKey("taskId") && "one two".equals(pc.writes.get(0).get("text")) && Integer.valueOf(1).equals(pc.writes.get(0).get("pieces")),
                "one write of the newest words, by client id");
        check(!lines.upload(pc, HERE), "then the piece");
        check(pc.writes.size() == 2 && pc.only().get("id").equals(pc.writes.get(1).get("taskId")) && pc.files(pc.only()) == 1, "the piece is attached with the task id");
        check(!lines.file("c2", lines.get("c2").atts.get(0)).exists(), "the PC has it: the phone's copy goes");
    }

    /** The words have their own lane: a broken audio upload never holds them. */
    private static void wordsNotBehindAudio(File folder) throws Exception {
        DraftLines lines = new DraftLines(folder);
        Pc pc = new Pc();
        pc.failUpload = true;
        lines.edit("c3", HERE, "first", 5, null, null, true, 1L);
        lines.add("c3", HERE, DraftLines.DICTATION, "p1.wav", "audio/wav", 5000, new byte[] { 1 }, null, false, 2L);
        check(lines.upload(pc, HERE), "the upload waits");
        check(!lines.write(pc, HERE) && "first".equals(pc.only().get("notes")), "the words go anyway");
        lines.edit("c3", HERE, "first second", 12, null, null, true, 3L);
        check(!lines.write(pc, HERE) && "first second".equals(pc.only().get("notes")) && pc.files(pc.only()) == 0, "and again, the piece still not up");
        check(lines.file("c3", lines.get("c3").atts.get(0)).isFile(), "the piece stays on the phone");
    }

    /** A piece leaves the phone only after the PC confirmed it; a broken upload resends only that piece. */
    private static void pieces(File folder) throws Exception {
        DraftLines lines = new DraftLines(folder);
        Pc pc = new Pc();
        lines.edit("c4", HERE, "w", 1, null, null, true, 1L);
        check(!lines.write(pc, HERE), "the line is on the PC");
        for (int i = 1; i <= 3; i++) lines.add("c4", HERE, DraftLines.DICTATION, "p" + i + ".wav", "audio/wav", 5000, new byte[] { (byte) i }, null, false, 1L + i);
        List<DraftLines.Att> atts = lines.get("c4").atts;
        File p1 = lines.file("c4", atts.get(0)), p2 = lines.file("c4", atts.get(1)), p3 = lines.file("c4", atts.get(2));
        // the attach is not answered: the file is up but the phone keeps its copy
        pc.failAddLine = true;
        check(lines.upload(pc, HERE), "the attach did not get through");
        check(p1.isFile() && !lines.get("c4").atts.get(0).attached && lines.get("c4").atts.get(0).fileId != null, "not confirmed: the phone keeps the piece, remembers its file id");
        pc.failAddLine = false;
        check(!lines.write(pc, HERE) && pc.files(pc.only()) == 1 && !p1.exists() && p2.isFile(), "confirmed: the piece goes, the others stay");
        check(pc.uploaded.equals(List.of("p1.wav")), "it was never uploaded twice: " + pc.uploaded);
        // the second piece breaks once: only it is sent again
        pc.failUpload = true;
        check(lines.upload(pc, HERE) && p2.isFile() && p3.isFile(), "a broken upload keeps its piece");
        pc.failUpload = false;
        check(!lines.upload(pc, HERE), "the next try goes on");
        check(pc.uploaded.equals(List.of("p1.wav", "p2.wav", "p3.wav")), "each piece up exactly once: " + pc.uploaded);
        check(pc.files(pc.only()) == 3 && !p2.exists() && !p3.exists(), "all attached, all confirmed, the phone holds none");
    }

    /** Send turns the same line into the task with its task id and sends no attachment the row has. */
    private static void send(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        DraftLines lines = outbox.lines();
        Pc pc = new Pc();
        lines.edit("c5", HERE, "draft", 5, null, null, true, 1L);
        check(!lines.write(pc, HERE), "written");
        String id = (String) pc.only().get("id");
        lines.add("c5", HERE, DraftLines.DICTATION, "p1.wav", "audio/wav", 5000, new byte[] { 1 }, null, false, 2L);
        check(!lines.upload(pc, HERE), "p1 is on the row");
        lines.add("c5", HERE, DraftLines.DICTATION, "p2.wav", "audio/wav", 5000, new byte[] { 2 }, null, false, 3L);
        pc.failAddLine = true;
        check(lines.upload(pc, HERE), "p2 is up, not attached");
        pc.failAddLine = false;
        lines.add("c5", HERE, DraftLines.DICTATION, "p3.wav", "audio/wav", 5000, new byte[] { 3 }, null, false, 4L);
        Outbox.Entry entry = outbox.sendDraft(HERE, "c5", "final words", new ArrayList<>(), 10L);
        check(id.equals(entry.taskId) && "c5".equals(entry.clientId) && lines.get("c5") == null, "the entry carries the line's task id and client id; the line is gone locally");
        pc.calls.clear();
        Outbox.Round round = outbox.round(pc, HERE);
        check(round.sent.size() == 1 && !round.waiting, "sent");
        check(pc.calls.equals(List.of("files.uploadChunk", "tasks.addLine")), "only p3 goes up, then one addLine: " + pc.calls);
        Map<String, Object> last = pc.writes.get(pc.writes.size() - 1);
        check(!last.containsKey("draft") && id.equals(last.get("taskId")) && "final words".equals(last.get("text")), "Send is the same call without draft, with the task id");
        List<?> attached = (List<?>) last.get("attachments");
        check(attached.size() == 2 && "p2.wav".equals(((Map<?, ?>) attached.get(0)).get("name")) && "p3.wav".equals(((Map<?, ?>) attached.get(1)).get("name")), "p1 (on the row) is not sent again: " + attached);
        check(pc.rows.size() == 1 && "open".equals(pc.only().get("status")) && pc.files(pc.only()) == 3, "one row, now a task, with all three pieces");
        check(pc.uploaded.equals(List.of("p1.wav", "p2.wav", "p3.wav")), "no piece up twice: " + pc.uploaded);
        check(pc.uploadIds.get(0).startsWith("upd_") && pc.uploadIds.get(1).startsWith("upd_") && pc.uploadIds.get(2).startsWith("up_"),
            "draft uploads opt in to privacy; the piece first uploaded at Send uses the legacy-safe session");
    }

    /** A delete reaches the PC with the task id; a line the PC never heard of leaves no call. */
    private static void deletes(File folder) throws Exception {
        DraftLines lines = new DraftLines(folder);
        Pc pc = new Pc();
        lines.edit("c6", HERE, "never sent", 1, null, null, true, 1L);
        lines.markDeleted("c6");
        check(lines.get("c6") == null && !lines.needsWrite(HERE), "never written: gone at once, nothing to tell the PC");
        lines.edit("c7", HERE, "written", 1, null, null, true, 2L);
        check(!lines.write(pc, HERE), "written");
        String id = (String) pc.only().get("id");
        lines.edit("c7", HERE, "", -1, null, null, true, 3L); // the field was emptied
        check(lines.get("c7") != null && lines.get("c7").deleted, "emptied: marked for the delete");
        pc.up = false;
        check(lines.write(pc, HERE) && lines.get("c7") != null, "offline: the delete waits on the phone");
        pc.up = true;
        check(!lines.write(pc, HERE) && pc.deleted.equals(List.of(id)) && pc.rows.isEmpty() && lines.get("c7") == null, "tasks.delete with the task id, then the line goes");
    }

    /** An older PC refuses the draft write for good: the line stays local and Send is as before (no task id). */
    private static void olderPc(File folder) throws Exception {
        Outbox outbox = new Outbox(folder);
        DraftLines lines = outbox.lines();
        Pc pc = new Pc();
        pc.refuseDraft = true;
        lines.edit("c8", HERE, "words", 5, null, null, true, 1L);
        check(!lines.write(pc, HERE) && lines.stuck("c8") && pc.rows.isEmpty(), "refused: the line is local");
        check(!lines.needsWrite(HERE), "no more tries");
        Outbox.Entry entry = outbox.sendDraft(HERE, "c8", "words", new ArrayList<>(), 5L);
        check(entry.taskId == null, "Send as before: no task id");
    }

    /** The PC says the line was sent already (its page sent it): the queued writes end. */
    private static void sentMeanwhile(File folder) throws Exception {
        DraftLines lines = new DraftLines(folder);
        Pc pc = new Pc();
        lines.edit("c9", HERE, "a", 1, null, null, true, 1L);
        lines.write(pc, HERE);
        pc.only().put("status", "open");
        List<String> moves = new ArrayList<>();
        lines.onMoved((from, to) -> { moves.add(from); moves.add(to); });
        lines.edit("c9", HERE, "ab", 2, null, null, true, 2L);
        lines.add("c9", HERE, DraftLines.DICTATION, "p1.wav", "audio/wav", 5000, new byte[] { 7 }, null, false, 3L);
        lines.write(pc, HERE);
        check(lines.get("c9") == null && "a".equals(pc.only().get("notes")), "a sent line is not written again");
        check(moves.size() == 2 && "c9".equals(moves.get(0)), "the bubble is told the new id");
        DraftLines.Line fresh = lines.get(moves.get(1));
        check(fresh != null && "ab".equals(fresh.text) && fresh.taskId == null && fresh.atts.size() == 1 && lines.file(fresh.clientId, fresh.atts.get(0)).isFile(),
                "the words and the piece the task does not have go on as a new draft");
    }

    /** Sent elsewhere with all words, but a piece still on the phone: it joins the sent task, then the line ends. */
    private static void sentWithPiecesWaiting(File folder) throws Exception {
        DraftLines lines = new DraftLines(folder);
        Pc pc = new Pc();
        lines.edit("c11", HERE, "a", 1, null, null, true, 1L);
        lines.write(pc, HERE);
        pc.only().put("status", "open");
        lines.add("c11", HERE, DraftLines.DICTATION, "p1.wav", "audio/wav", 5000, new byte[] { 1 }, null, false, 2L);
        lines.add("c11", HERE, DraftLines.DICTATION, "p2.wav", "audio/wav", 5000, new byte[] { 2 }, null, false, 3L);
        File second = lines.file("c11", lines.get("c11").atts.get(1));
        pc.failUpload = true;
        lines.write(pc, HERE);
        check(lines.upload(pc, HERE) && second.isFile() && lines.get("c11") != null, "the phone keeps the line while a piece waits");
        pc.failUpload = false;
        check(!lines.upload(pc, HERE) && pc.files(pc.only()) == 2 && lines.get("c11") == null && pc.rows.size() == 1, "both pieces are on the sent task, then the line goes");
    }

    /** Continue: the PC's line is joined with the phone's; the newer words win; the PC's files show as remote ones. */
    private static void continues(File folder) throws Exception {
        DraftLines one = new DraftLines(new File(folder, "one"));
        DraftLines two = new DraftLines(new File(folder, "two"));
        Pc pc = new Pc();
        one.edit("c10", HERE, "v1", 2, null, null, false, 1L);
        one.edit("c10", HERE, "v2", 2, null, null, false, 2L);
        one.add("c10", HERE, DraftLines.DICTATION, "p1.wav", "audio/wav", 5000, new byte[] { 1 }, null, false, 3L);
        one.write(pc, HERE);
        one.upload(pc, HERE);
        String id = (String) pc.only().get("id");
        DraftLines.Line joined = two.reconcile(pc, HERE, "c10", id, 4L);
        check(joined != null && "v2".equals(joined.text) && id.equals(joined.taskId) && joined.seq == 2, "another phone gets the PC's words and task id");
        check(joined.atts.size() == 1 && DraftLines.REMOTE.equals(joined.atts.get(0).kind) && joined.atts.get(0).attached, "and the piece as a remote attachment");
        two.edit("c10", HERE, "v3", 2, null, null, true, 5L);
        check(!two.write(pc, HERE) && "v3".equals(pc.only().get("notes")), "its newer words go to the PC with the task id");
        DraftLines.Line stale = one.reconcile(pc, HERE, "c10", id, 6L);
        check("v3".equals(stale.text), "the stale phone takes the newer words");
        two.edit("c10", HERE, "v3 + phone", 2, null, null, true, 7L);
        check("v3 + phone".equals(two.reconcile(pc, HERE, "c10", id, 8L).text), "the phone's newer words are kept over the PC's");
        check(two.reconcile(pc, HERE, "none", "ta_nope", 9L) == null, "no line anywhere: nothing");
    }

    /** A piece went up through PC A, the attach did not; the link now goes to PC B, which does not hold that file: the phone's
     *  bytes go up again – for a draft write and for Send, nothing refused, nothing asked of the person. */
    private static void otherPc(File folder) throws Exception {
        for (boolean send : new boolean[] { false, true }) {
            Outbox outbox = new Outbox(new File(folder, send ? "send" : "write"));
            DraftLines lines = outbox.lines();
            Pc a = new Pc();
            lines.edit("c11", HERE, "words", 5, null, null, true, 1L);
            check(!lines.write(a, HERE), "the draft stands on A");
            lines.add("c11", HERE, DraftLines.DICTATION, "p1.wav", "audio/wav", 5000, new byte[] { 1 }, null, false, 2L);
            a.failAddLine = true;
            check(lines.upload(a, HERE), "p1 is up on A, not attached");
            Pc b = new Pc();
            b.onlyOwnFiles = true;
            b.prefix = "fb_";
            if (send) {
                outbox.sendDraft(HERE, "c11", "words", new ArrayList<>(), 3L);
                Outbox.Round round = outbox.round(b, HERE);
                check(round.sent.size() == 1 && round.refused.isEmpty() && outbox.isEmpty(), "Send through B goes out: " + round.why);
                check("words".equals(b.only().get("notes")) && "open".equals(b.only().get("status")), "with its words");
            } else {
                check(lines.write(b, HERE), "refused once: the file loop takes the piece up again");
                check(!lines.upload(b, HERE) && !lines.write(b, HERE), "then it stands on B");
                check(!lines.stuck("c11") && lines.get("c11").atts.get(0).attached, "the line is not stuck");
            }
            check(b.uploaded.equals(List.of("p1.wav")) && b.files(b.only()) == 1, "B holds the piece: " + b.uploaded);
        }
    }

    private static void deleteAll(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteAll(child);
        file.delete();
    }
}
