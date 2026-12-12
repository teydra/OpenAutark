// Owns: the bubble's draft as the task line it becomes (12.12.2026, Vera's design B; a 16-minute dictation died with the app
// three times). The PC's line – tasks.addLine {draft: true} – is the truth; this is only its TRANSPORT inside the Outbox: one
// folder per bubble session, d-<clientId>, with line.json (the newest text and its version `seq`, the caret, the recipient, whether
// the bubble is open, the PC's task id once it answered, what the PC has: `synced`, `syncedOpen`, `syncedPieces`) and the
// attachments beside it (a<n>.bin: every dictation piece, screenshot, photo, recording and picked file – each stored the moment
// it exists). There is no second store: a write that changes the line replaces the one queued state (newest wins per clientId),
// and the state is read back whole when the bubble starts again (a crash, an OS kill, an update).
// Two loops, so words are never behind audio: write() sends the small writes (the text, the counts, `open`, the attachments
// already uploaded – the first in the order they were made), upload() sends the files one after another through the Outbox's one
// uploader (Outbox.store, files.uploadChunk) and attaches each by a write of its own. A failed upload ends only upload(); the next
// try goes on with the pieces not yet up (their file ids are kept). A file leaves the phone only after the write that attached it
// was answered ok (a dictation piece at once, a shot, photo or picked file when the line is sent or deleted – the bubble shows them).
// The first write's answer gives the task's id (view.id); every later write, Send (Outbox.sendDraft) and delete carry it – the
// client id only dedupes the first create. A line the PC says was sent already (view.status != 'draft') ends here once that
// task has all its pieces; words or files it does not have go on as a new draft (rehome). A PC that
// refuses the draft write for good (an older PC) leaves the line local: its words and files go with Send as before (`stuck`).
// A Forget or an emptied bubble is tasks.delete, queued like any write.
// Pure Java (relay/Json), so a host test pins it (test/phoneuse/DraftLinesTest.java).
// Never: Android classes, logs the words, deletes a file before the PC has it, or keeps a copy of the draft anywhere else.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiConsumer;

final class DraftLines {
    static final String PREFIX = "d-";
    private static final String STATE = "line.json";
    /** What an attachment is (its kind): a dictation piece, a screenshot, and the plus menu's three kinds (TodoPost.Item). */
    static final String DICTATION = "dictation", SHOT = "shot", REMOTE = "remote";

    /** One attachment of the line: made on the phone (its file a<id>.bin while `local`) or only on the PC (kind REMOTE). */
    static final class Att {
        final int id;
        final String kind;
        final String name;
        final String mime;
        final long ms;
        /** Whether the phone's file stays until the line is sent or deleted (it is shown: a shot, a photo). */
        final boolean keep;
        String fileId;
        boolean attached;
        boolean local;
        Att(int id, String kind, String name, String mime, long ms, boolean keep) {
            this.id = id; this.kind = kind; this.name = name; this.mime = mime; this.ms = ms; this.keep = keep;
        }
    }

    /** The line as the disk holds it (a fresh copy at every read). */
    static final class Line {
        final String clientId;
        String place;
        String text = "";
        int caret = -1;
        String device;
        String recipient;
        /** The text's version (a counter that only grows) and the newest the PC answered ok. */
        long seq;
        long synced;
        boolean open;
        boolean syncedOpen;
        int syncedPieces = -1;
        String taskId;
        /** A write was tried (the PC may hold the line though no answer came back). */
        boolean tried;
        boolean deleted;
        long touched;
        int next;
        final List<Att> atts = new ArrayList<>();
        Line(String clientId, String place) { this.clientId = clientId; this.place = place == null ? "" : place; }

        /** Attachments the PC has not got yet, oldest first. */
        List<Att> waiting() {
            List<Att> out = new ArrayList<>();
            for (Att att : atts) if (!att.attached) out.add(att);
            return out;
        }

        int count() { return atts.size(); }

        Att att(int id) {
            for (Att att : atts) if (att.id == id) return att;
            return null;
        }
    }

    private final File folder;
    /** One draft write on the wire at a time (the text loop's and the upload loop's). */
    private final Object writer = new Object();
    private final Set<String> stuck = new HashSet<>();
    /** Attachments sent up a second time because a PC did not hold them (`<clientId>/<id>`): once each. */
    private final Set<String> again = new HashSet<>();

    DraftLines(File folder) { this.folder = folder; }

    // ------------------------------------------------------------------ the store

    private File dir(String clientId) { return new File(folder, PREFIX + clientId.replaceAll("[^A-Za-z0-9_-]", "_")); }

    /** The file of an attachment on the phone. */
    File file(String clientId, Att att) { return new File(dir(clientId), "a" + att.id + ".bin"); }

    synchronized Line get(String clientId) {
        return clientId == null ? null : load(dir(clientId));
    }

    /** The line the bubble opens with for the company at `place`: its newest that is not deleted (one without a place fits any). */
    synchronized Line current(String place) {
        Line best = null;
        for (Line line : all()) {
            if (line.deleted || !fits(line, place)) continue;
            if (best == null || line.touched >= best.touched) best = line;
        }
        return best;
    }

    /** Every line, oldest first. */
    synchronized List<Line> all() {
        List<Line> out = new ArrayList<>();
        File[] dirs = folder.listFiles((dir) -> dir.isDirectory() && dir.getName().startsWith(PREFIX));
        if (dirs == null) return out;
        for (File dir : dirs) {
            Line line = load(dir);
            if (line == null) delete(dir); else out.add(line);
        }
        out.sort((a, b) -> Long.compare(a.touched, b.touched));
        return out;
    }

    private static boolean fits(Line line, String place) { return line.place.isEmpty() || line.place.equals(place == null ? "" : place); }

    /**
     * The words, the caret, the recipient and whether the bubble is open (null: unchanged) of the line `clientId`, made at its
     * first words. Newest wins: this replaces the queued state. An emptied line (no words, no attachment) is deleted – on the
     * PC too, when a write was tried. Null: nothing stands now.
     */
    synchronized Line edit(String clientId, String place, String text, int caret, String device, String recipient, Boolean open, long now) throws IOException {
        Line line = get(clientId);
        String words = text == null ? "" : text;
        if (line == null) {
            if (words.isEmpty()) return null;
            line = new Line(clientId, place);
        }
        if (line.deleted) return null;
        if (!words.equals(line.text)) { line.text = words; line.seq++; }
        if (line.place.isEmpty() && place != null) line.place = place;
        line.caret = caret;
        line.device = device;
        line.recipient = recipient;
        if (open != null) line.open = open;
        line.touched = now;
        if (words.isEmpty() && line.atts.isEmpty()) { end(line); return null; }
        save(line);
        return line;
    }

    /** Only whether the bubble is open (the bubble closing must not touch the words). */
    synchronized void open(String clientId, boolean open, long now) throws IOException {
        Line line = get(clientId);
        if (line == null || line.deleted || line.open == open) return;
        line.open = open;
        line.touched = now;
        save(line);
    }

    /** A file for the line (made at its first attachment): `bytes`, or `source` moved in (copied when it cannot move). */
    synchronized Att add(String clientId, String place, String kind, String name, String mime, long ms, byte[] bytes, File source, boolean keep, long now) throws IOException {
        Line line = get(clientId);
        if (line == null) line = new Line(clientId, place);
        if (line.deleted) throw new IOException("line deleted");
        File dir = dir(clientId);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no outbox folder");
        Att att = new Att(++line.next, kind, name, mime, ms, keep);
        File target = file(clientId, att);
        if (bytes != null) write(target, bytes);
        else if (!source.renameTo(target)) { Files.copy(source.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING); source.delete(); }
        att.local = true;
        line.atts.add(att);
        line.touched = now;
        save(line);
        return att;
    }

    /** The person took attachment `id` out: its file goes; the PC is told when it had it. */
    synchronized void drop(String clientId, int id) throws IOException {
        Line line = get(clientId);
        Att att = line == null ? null : line.att(id);
        if (att == null) return;
        file(clientId, att).delete();
        line.atts.remove(att);
        if (line.text.isEmpty() && line.atts.isEmpty()) { end(line); return; }
        save(line);
    }

    /** The line is no more wanted (Forget, an emptied bubble): deleted on the PC too when a write was tried, else at once. */
    synchronized void markDeleted(String clientId) {
        Line line = get(clientId);
        if (line != null) end(line);
    }

    private void end(Line line) {
        if (!line.tried) { delete(dir(line.clientId)); return; }
        line.deleted = true;
        try { save(line); } catch (IOException failed) { /* the next change writes again */ }
    }

    /** The line goes locally, files and all (sent, or its delete answered). */
    synchronized void remove(String clientId) {
        if (clientId == null) return;
        delete(dir(clientId));
        stuck.remove(clientId);
    }

    /** The phone forgot the company at `place` (null: any): its lines go locally – nothing reaches a company paired later. */
    synchronized void forget(String place) {
        for (Line line : all()) if (place == null || fits(line, place)) remove(line.clientId);
    }

    synchronized boolean stuck(String clientId) { return stuck.contains(clientId); }

    /** How many dictation pieces the line holds (on the phone or the PC): the card's "n/m", and the draft's "not empty". */
    synchronized int pieces(String clientId) {
        Line line = get(clientId);
        int count = 0;
        if (line != null && !line.deleted) for (Att att : line.atts) if (DICTATION.equals(att.kind)) count++;
        return count;
    }

    /** Whether a small write of a line of the company at `place` waits (the text, the counts, `open`, an attach, a delete). */
    synchronized boolean needsWrite(String place) {
        for (Line line : all()) {
            if (!fits(line, place) || stuck.contains(line.clientId)) continue;
            if (line.deleted || line.taskId == null || line.seq > line.synced || line.open != line.syncedOpen || line.count() != line.syncedPieces) return true;
            for (Att att : line.atts) if (!att.attached && att.fileId != null && DICTATION.equals(att.kind)) return true;
        }
        return false;
    }

    /** Whether a dictation piece of a line of the company at `place` is not up yet. */
    synchronized boolean needsUpload(String place) {
        for (Line line : all()) {
            if (line.deleted || !fits(line, place) || stuck.contains(line.clientId)) continue;
            for (Att att : line.atts) if (!att.attached && att.fileId == null && att.local && DICTATION.equals(att.kind)) return true;
        }
        return false;
    }

    private synchronized void stick(String clientId) { stuck.add(clientId); }

    // ------------------------------------------------------------------ nothing is lost: a refused Send, a line sent elsewhere

    /** How many attachments the line holds (on the phone or the PC). */
    synchronized int files(String clientId) {
        Line line = get(clientId);
        return line == null || line.deleted ? 0 : line.atts.size();
    }

    /** A refused Send comes back (Outbox): these are the line's words again, newer than any version the PC's row holds. */
    synchronized void takeBack(String clientId, String place, String taskId, String text, long now) throws IOException {
        Line line = get(clientId);
        if (line == null) line = new Line(clientId, place);
        line.deleted = false;
        line.text = text;
        line.seq = Math.max(line.seq + 1, now);
        line.taskId = taskId;
        line.tried = taskId != null;
        line.synced = 0;
        line.open = false;
        line.syncedOpen = false;
        line.syncedPieces = -1;
        line.touched = now;
        save(line);
        stuck.remove(clientId);
    }

    /** The files of the line `from` join the line `into` (a refused Send while the bubble holds another draft); `from` goes once they stand there. */
    synchronized void join(String from, String into, long now) throws IOException {
        Line source = get(from);
        if (source == null || from.equals(into)) return;
        for (Att att : source.atts) {
            if (!att.local) continue; // the PC has it, on the row it stays on
            File copy = new File(dir(from), att.id + ".join");
            Files.copy(file(from, att).toPath(), copy.toPath(), StandardCopyOption.REPLACE_EXISTING);
            add(into, source.place, att.kind, att.name, att.mime, att.ms, null, copy, att.keep, now);
        }
        remove(from);
    }

    /** Told (old id, new id) when a line's words go on under a new client id. Set by the bubble (BubbleDraft). */
    private volatile BiConsumer<String, String> moved;

    void onMoved(BiConsumer<String, String> listener) { moved = listener; }

    /** The line `old` was sent elsewhere while the phone held words or files the task does not have: they go on as a draft of
     *  their own, under a new client id (the attachments the PC has stay on the sent task). */
    private String rehome(Line old) throws IOException {
        Line line = new Line(UUID.randomUUID().toString(), old.place);
        if (!dir(old.clientId).renameTo(dir(line.clientId))) throw new IOException("no outbox folder");
        line.text = old.text; line.caret = old.caret; line.device = old.device; line.recipient = old.recipient;
        line.seq = old.seq; line.open = old.open; line.touched = old.touched; line.next = old.next;
        for (Att att : old.atts) {
            if (!att.attached) line.atts.add(att);
            else if (att.local) file(line.clientId, att).delete();
        }
        save(line);
        stuck.remove(old.clientId);
        return line.clientId;
    }

    // ------------------------------------------------------------------ the writes (the text loop)

    private static final int WRITES_MAX = 100;

    /**
     * The small writes of every line of the company at `place`, oldest first, each until the PC has its newest state; false when
     * all stand, true when one waits for the next try (no link, no answer in time). A line the PC refuses for good stays local.
     */
    boolean write(Outbox.Wire wire, String place) throws InterruptedException {
        for (Line line : all()) {
            if (!fits(line, place) || stuck(line.clientId)) continue;
            try {
                for (int i = 0; i < WRITES_MAX && writeOnce(wire, line.clientId); i++) { /* until it stands */ }
            } catch (Outbox.Waiting waits) {
                return true;
            } catch (Outbox.Refused refused) {
                stick(line.clientId);
            }
        }
        return false;
    }

    /** What one pass of writeOnce does: nothing to send, or the params of one call. */
    private static final class Plan {
        String method;
        Map<String, Object> params;
        Line line;
        List<Integer> attach = new ArrayList<>();
        /** Set by the answer: the line's new client id (rehome). */
        String rehomed;
        long seq;
        boolean open;
        int pieces;
    }

    /** One call of the line `clientId` to the PC (a delete, or a write of what it does not have yet); true when more may follow. */
    private boolean writeOnce(Outbox.Wire wire, String clientId) throws Outbox.Waiting, Outbox.Refused, InterruptedException {
        synchronized (writer) {
            Plan plan = plan(clientId);
            if (plan == null) return false;
            if (plan.method == null) return delete(wire, plan.line);
            Object answer;
            try { answer = wire.call(plan.method, plan.params); }
            catch (Outbox.Refused refused) {
                if (!BubbleChat.unknownFile(refused.getMessage()) || !uploadAgain(clientId, plan.attach)) throw refused;
                throw new Outbox.Waiting(); // the file loop takes them up again, to the PC that is linked now
            }
            boolean more = acked(clientId, plan, answer);
            BiConsumer<String, String> listener = moved;
            if (plan.rehomed != null && listener != null) listener.accept(clientId, plan.rehomed); // outside this object's lock
            return more;
        }
    }

    private synchronized Plan plan(String clientId) {
        Line line = get(clientId);
        if (line == null) return null;
        Plan plan = new Plan();
        plan.line = line;
        if (line.deleted) return plan; // method null: the delete
        for (Att att : line.atts) {
            if (att.attached || !DICTATION.equals(att.kind)) continue; // shots, photos and picked files go with Send
            if (att.fileId == null) break; // in the order they were made: the first not up yet ends the run
            plan.attach.add(att.id);
        }
        plan.seq = line.seq;
        plan.open = line.open;
        plan.pieces = line.count();
        boolean text = line.seq > line.synced;
        if (line.taskId != null && !text && plan.attach.isEmpty() && line.open == line.syncedOpen && plan.pieces == line.syncedPieces) return null;
        List<String[]> files = new ArrayList<>();
        for (int id : plan.attach) { Att att = line.att(id); files.add(new String[] { att.fileId, att.name }); }
        plan.method = BubbleChat.ADD_LINE;
        plan.params = BubbleChat.draftWrite(clientId, line.taskId, text ? line.text : null, line.seq, plan.pieces, line.open, files);
        if (!line.tried) { line.tried = true; try { save(line); } catch (IOException failed) { /* tried again with the next write */ } }
        return plan;
    }

    /** The uploaded, not yet attached files `ids` count as not up again (BubbleChat.unknownFile); false when none is left to try. */
    private synchronized boolean uploadAgain(String clientId, List<Integer> ids) {
        Line line = get(clientId);
        boolean any = false;
        for (int id : ids) {
            Att att = line == null ? null : line.att(id);
            if (att == null || !again.add(clientId + "/" + id)) continue;
            att.fileId = null;
            any = true;
        }
        if (any) try { save(line); } catch (IOException failed) { return false; }
        return any;
    }

    private synchronized boolean acked(String clientId, Plan plan, Object answer) throws Outbox.Refused {
        Map<?, ?> view = BubbleChat.firstView(answer);
        if (view == null) throw new Outbox.Refused("Autark did not take the draft.");
        Line now = get(clientId);
        if (now == null) return false; // sent or deleted meanwhile
        Object status = view.get("status");
        boolean sent = status instanceof String && !"draft".equals(status); // the line was sent already (its page, another phone)
        boolean wordsLeft = now.seq > now.synced; // and these words it did not take
        Object id = view.get("id");
        if (!(id instanceof String) || ((String) id).isEmpty()) throw new Outbox.Refused("Autark gave the draft no id.");
        now.taskId = (String) id;
        if (!sent) now.synced = Math.max(now.synced, plan.seq);
        now.syncedOpen = plan.open;
        now.syncedPieces = plan.pieces;
        for (int attId : plan.attach) {
            Att att = now.att(attId);
            if (att == null) continue;
            att.attached = true;
            if (!att.keep) { file(clientId, att).delete(); att.local = false; } // the PC has it: the phone's copy goes
        }
        try {
            if (!sent) { save(now); return true; }
            boolean others = wordsLeft;
            for (Att att : now.waiting()) if (!DICTATION.equals(att.kind)) others = true;
            if (others) plan.rehomed = rehome(now);
            else if (now.waiting().isEmpty()) remove(clientId);
            else save(now); // pieces still to go up: they join the sent task, then the line ends
        } catch (IOException failed) { return false; }
        return false;
    }

    /** The line's delete: tasks.delete with the task's id (asked for first when no answer ever came); the line goes locally after. */
    private boolean delete(Outbox.Wire wire, Line line) throws Outbox.Waiting, InterruptedException {
        try {
            String id = line.taskId != null ? line.taskId : find(wire, line.clientId, null);
            if (id != null) wire.call(BubbleChat.DELETE, BubbleChat.delete(id));
        } catch (Outbox.Refused refused) { /* the PC will not delete it (or it is gone): nothing more to do */ }
        remove(line.clientId);
        return false;
    }

    /** The task id of the draft line of `clientId` on the PC, or null when none stands. */
    private String find(Outbox.Wire wire, String clientId, String taskId) throws Outbox.Waiting, Outbox.Refused, InterruptedException {
        Map<?, ?> view = view(wire, clientId, taskId);
        return view == null ? null : (String) view.get("id");
    }

    /** The draft line of `clientId` (or the task `taskId`) as tasks.list {status: ['draft']} gives it; null when none stands. */
    private Map<?, ?> view(Outbox.Wire wire, String clientId, String taskId) throws Outbox.Waiting, Outbox.Refused, InterruptedException {
        for (Map<?, ?> view : BubbleChat.views(wire.call(BubbleChat.LIST, BubbleChat.draftList()))) {
            Object id = view.get("id");
            Map<?, ?> meta = BubbleChat.draftMeta(view);
            if (meta != null && clientId != null && clientId.equals(meta.get("clientId")) && id instanceof String) return view;
            if (taskId != null && taskId.equals(id)) return view;
        }
        return null;
    }

    // ------------------------------------------------------------------ the uploads (the file loop)

    /**
     * The attachments of the company's lines not up yet, one after another in the order they were made: each through the one
     * uploader (files.uploadChunk) and then attached by a write of its own. A failed upload ends this pass (true: it waits); the
     * next one goes on with the file after the last that is up – never from the first, and the text loop is never behind it.
     */
    boolean upload(Outbox.Wire wire, String place) throws InterruptedException {
        for (Line line : all()) {
            if (line.deleted || !fits(line, place) || stuck(line.clientId)) continue;
            for (Att att : line.waiting()) {
                if (att.fileId != null || !DICTATION.equals(att.kind)) continue;
                File file = file(line.clientId, att);
                String fileId;
                try (InputStream in = new FileInputStream(file)) {
                    fileId = Outbox.store(wire, in, file.length(), att.name, att.mime, true);
                } catch (FileNotFoundException gone) {
                    try { drop(line.clientId, att.id); } catch (IOException ignored) { /* seen again */ }
                    continue;
                } catch (Outbox.Waiting | IOException waits) {
                    return true;
                } catch (Outbox.Refused refused) {
                    stick(line.clientId);
                    break;
                }
                if (fileId == null) { stick(line.clientId); break; }
                uploaded(line.clientId, att.id, fileId);
                try {
                    for (int i = 0; i < WRITES_MAX && writeOnce(wire, line.clientId); i++) { /* attached */ }
                } catch (Outbox.Waiting waits) {
                    return true;
                } catch (Outbox.Refused refused) {
                    stick(line.clientId);
                    break;
                }
            }
        }
        return false;
    }

    private synchronized void uploaded(String clientId, int id, String fileId) {
        Line line = get(clientId);
        Att att = line == null ? null : line.att(id);
        if (att == null) return;
        att.fileId = fileId;
        try { save(line); } catch (IOException failed) { /* uploaded again next time */ }
    }

    // ------------------------------------------------------------------ the PC's line (a reopened bubble, Continue)

    /**
     * Reads the draft line of `clientId` (or the task `taskId`) from the PC and joins it with the phone's state: the newer text
     * version (seq) wins, a file the PC has and the phone does not shows as a REMOTE attachment. The phone has none yet: the
     * line is made from the PC's. Null when the PC has no such line and the phone none.
     */
    Line reconcile(Outbox.Wire wire, String place, String clientId, String taskId, long now) throws Outbox.Waiting, Outbox.Refused, IOException, InterruptedException {
        Map<?, ?> view;
        synchronized (writer) { view = view(wire, clientId, taskId); }
        synchronized (this) {
            Line line = get(clientId);
            if (view == null) return line;
            Map<?, ?> meta = BubbleChat.draftMeta(view);
            long seq = meta != null && meta.get("seq") instanceof Number ? ((Number) meta.get("seq")).longValue() : 0;
            Object notes = view.get("notes");
            String words = notes instanceof String ? (String) notes : "";
            if (line == null) { line = new Line(clientId, place); line.seq = seq; line.text = words; line.synced = seq; line.tried = true; }
            else if (seq > line.seq) { line.text = words; line.seq = seq; line.synced = Math.max(line.synced, seq); }
            if (line.deleted) return null;
            line.taskId = (String) view.get("id");
            if (meta != null) line.syncedOpen = Boolean.TRUE.equals(meta.get("open"));
            if (view.get("files") instanceof List) {
                for (Object one : (List<?>) view.get("files")) {
                    if (!(one instanceof Map)) continue;
                    Object fileId = ((Map<?, ?>) one).get("fileId");
                    if (!(fileId instanceof String) || has(line, (String) fileId)) continue;
                    Object name = ((Map<?, ?>) one).get("name");
                    Object mime = ((Map<?, ?>) one).get("mime");
                    Att att = new Att(++line.next, REMOTE, name instanceof String ? (String) name : "File", mime instanceof String ? (String) mime : "application/octet-stream", 0, false);
                    att.fileId = (String) fileId;
                    att.attached = true;
                    line.atts.add(att);
                }
            }
            line.syncedPieces = Math.max(line.syncedPieces, line.count());
            line.touched = now;
            save(line);
            return line;
        }
    }

    private static boolean has(Line line, String fileId) {
        for (Att att : line.atts) if (fileId.equals(att.fileId)) return true;
        return false;
    }

    // ------------------------------------------------------------------ the disk

    private void save(Line line) throws IOException {
        List<Object> atts = new ArrayList<>();
        for (Att att : line.atts) {
            Map<String, Object> one = Json.map("id", att.id, "kind", att.kind, "name", att.name, "mime", att.mime, "ms", att.ms, "keep", att.keep,
                    "attached", att.attached, "local", att.local);
            if (att.fileId != null) one.put("fileId", att.fileId);
            atts.add(one);
        }
        Map<String, Object> json = Json.map("clientId", line.clientId, "place", line.place, "text", line.text, "caret", line.caret, "seq", line.seq,
                "synced", line.synced, "open", line.open, "syncedOpen", line.syncedOpen, "syncedPieces", line.syncedPieces, "tried", line.tried,
                "deleted", line.deleted, "touched", line.touched, "next", line.next, "atts", atts);
        if (line.device != null) json.put("device", line.device);
        if (line.recipient != null) json.put("recipient", line.recipient);
        if (line.taskId != null) json.put("taskId", line.taskId);
        File dir = dir(line.clientId);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no outbox folder");
        File temp = new File(dir, STATE + ".tmp");
        write(temp, Json.write(json).getBytes(StandardCharsets.UTF_8));
        Files.move(temp.toPath(), new File(dir, STATE).toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    private static Line load(File dir) {
        File state = new File(dir, STATE);
        if (!state.isFile()) return null;
        try {
            Map<String, Object> json = Json.object(new String(Files.readAllBytes(state.toPath()), StandardCharsets.UTF_8));
            String clientId = Json.str(json, "clientId");
            if (clientId == null || clientId.isEmpty()) return null;
            String folderId = dir.getName().substring(PREFIX.length()); // a rehome cut off after its rename: the folder names the line
            if (!clientId.replaceAll("[^A-Za-z0-9_-]", "_").equals(folderId)) clientId = folderId;
            Line line = new Line(clientId, Json.str(json, "place"));
            String text = Json.str(json, "text");
            line.text = text == null ? "" : text;
            line.caret = (int) Math.max(-1, Math.min(Integer.MAX_VALUE, Json.num(json, "caret", -1)));
            line.device = Json.str(json, "device");
            line.recipient = Json.str(json, "recipient");
            line.seq = Json.num(json, "seq", 0);
            line.synced = Json.num(json, "synced", 0);
            line.open = Boolean.TRUE.equals(json.get("open"));
            line.syncedOpen = Boolean.TRUE.equals(json.get("syncedOpen"));
            line.syncedPieces = (int) Json.num(json, "syncedPieces", -1);
            line.taskId = Json.str(json, "taskId");
            line.tried = Boolean.TRUE.equals(json.get("tried"));
            line.deleted = Boolean.TRUE.equals(json.get("deleted"));
            line.touched = Json.num(json, "touched", 0);
            line.next = (int) Json.num(json, "next", 0);
            if (json.get("atts") instanceof List) {
                for (Object value : (List<?>) json.get("atts")) {
                    if (!(value instanceof Map)) continue;
                    @SuppressWarnings("unchecked") Map<String, Object> one = (Map<String, Object>) value;
                    Att att = new Att((int) Json.num(one, "id", 0), String.valueOf(Json.str(one, "kind")), String.valueOf(Json.str(one, "name")),
                            String.valueOf(Json.str(one, "mime")), Json.num(one, "ms", 0), Boolean.TRUE.equals(one.get("keep")));
                    att.fileId = Json.str(one, "fileId");
                    att.attached = Boolean.TRUE.equals(one.get("attached"));
                    att.local = Boolean.TRUE.equals(one.get("local")) && new File(dir, "a" + att.id + ".bin").isFile();
                    line.next = Math.max(line.next, att.id);
                    if (!att.local && !att.attached && att.fileId == null) continue; // its file is gone and the PC never had it: nothing to keep
                    line.atts.add(att);
                }
            }
            return line;
        } catch (IOException | RuntimeException unreadable) {
            return null;
        }
    }

    private static void write(File file, byte[] bytes) throws IOException {
        try (OutputStream out = new FileOutputStream(file)) { out.write(bytes); }
    }

    private static void delete(File dir) {
        File[] files = dir.listFiles();
        if (files != null) for (File file : files) file.delete();
        dir.delete();
    }
}
