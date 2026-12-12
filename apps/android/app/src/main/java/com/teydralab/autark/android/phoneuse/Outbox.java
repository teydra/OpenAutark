// Owns: the bubble's durable outbox (Einfach-Runde 2 point 26, 30.11.2026; the shape of the iPhone's ShareInbox): what the
// person sent from the bubble and Autark has not taken yet, one folder per entry under the app's files – entry.json (the
// company's place it is for, the client id, the words, the files with their file ids once uploaded) and the files beside it (screenshots, photos,
// recordings, picked files, dictation nobody heard) – so neither a dead link nor Android ending the accessibility service
// loses it (20.11.2026: six recordings arrived after 14 hours on a dead socket; 29.11.2026: "nicht connected", the
// recording gone). deliver() sends one entry: every file up once in files.uploadChunk pieces (its file id kept in
// entry.json, so a later try uploads nothing twice), then one tasks.addLine with the entry's client id – Autark answers a
// repeat with the first to-dos (runtime/tasks/line.ts, tasks/quick.ts byClientId), so a resend after a lost answer makes
// nothing twice – and `from: "phone"` (BubbleChat.addLine; rebuild tasks P7: the task's origin), which a PC from before
// P7 refuses: the same send goes once more without it (BubbleChat.olderPc), the entry is not refused for that. A line
// written into the use bubble (putLine) goes the same way but as one phoneUse.line for the exact run that held the phone when it
// was written (fields {job, chat}; BubbleChat.holdLine); a PC from before phoneUse.line answers "Unknown method.", so the line goes
// as the messages.send into `chat` it always was – as does an entry of an older app (fields {chat}). round()
// is the one send loop's round: oldest first, one at a time, the first that waits ends it; the bubble runs it again
// after Again.againIn(tries, Again.SEND) and whenever a link stands (TodoButton.sendOutbox).
// The draft – written, not sent yet – lives here too (12.12.2026: a 16-minute dictation lived only in memory and died with the
// app three times) as the task line it becomes: DraftLines, one d-<clientId> folder per bubble session beside the entries – the
// queued writes of that line (newest wins) and every file it holds, synced as tasks.addLine {draft: true} (lines().write/upload,
// two loops: words never wait behind audio). Send is sendDraft: the same line's non-draft addLine with the same client id and
// the PC's task id, carrying only what the PC does not have yet; a Forget drops the lines with the entries. The hotfix's draft.json
// is read once into a line and removed (migrate).
// Pure Java (relay/Json), so a host test pins it (test/phoneuse/OutboxTest.java).
// Never: Android classes, logs the words, keeps an entry Autark took, or names an entry whose files are not all there.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

final class Outbox {
    /** One call to Autark over the link standing now. */
    interface Wire { Object call(String method, Map<String, Object> params) throws Waiting, Refused, InterruptedException; }

    /** No link, no answer in time, or a passing refusal: the entry waits for the next round. */
    static final class Waiting extends Exception {
        private static final long serialVersionUID = 1L;
        Waiting() { super(null, null, false, false); }
    }

    /** Autark answered that it never takes this (a bad request, not allowed): the entry leaves the outbox. */
    static final class Refused extends Exception {
        private static final long serialVersionUID = 1L;
        Refused(String why) { super(why); }
    }

    /** A refusal that sending again cannot change (an error code of the PC's WorkforceError); any other waits. */
    static boolean forGood(String code) { return "bad_request".equals(code) || "forbidden".equals(code); }

    /** forGood for a call: phoneUse.line's `not_found` (that run no longer holds this phone) is final too – only there. */
    static boolean forGood(String method, String code) {
        return forGood(code) || ((BubbleChat.HOLD_LINE.equals(method) || BubbleChat.DELETE.equals(method)) && "not_found".equals(code));
    }

    /** What goes into an entry: a file's name for the agent, its type, and its bytes or a file of the app's to move in. */
    static final class Part {
        final String name;
        final String mime;
        final byte[] bytes;
        final File file;
        /** Its file id when the PC has the file already (a draft line's file that went up): it is not uploaded again. */
        final String fileId;
        /** What it is (DraftLines' kinds; "file" for anything else): a refused Send puts it back into the draft as that. */
        String kind = "file";
        Part(String name, String mime, byte[] bytes) { this.name = name; this.mime = mime; this.bytes = bytes; this.file = null; this.fileId = null; }
        Part as(String kind) { this.kind = kind; return this; }
        Part(String name, String mime, File file) { this.name = name; this.mime = mime; this.bytes = null; this.file = file; this.fileId = null; }
        Part(String name, String mime, File file, String fileId) { this.name = name; this.mime = mime; this.bytes = null; this.file = file; this.fileId = fileId; }
    }

    /** One file of an entry: its name in the entry's folder, its name for the agent, its type, its file id once uploaded. */
    static final class Item {
        final String stored;
        final String name;
        final String mime;
        volatile String fileId;
        String kind = "file";
        Item(String stored, String name, String mime, String fileId) { this.stored = stored; this.name = name; this.mime = mime; this.fileId = fileId; }
    }

    /** One entry: its folder's name, the company it is for (its link's place, UseLink.origin – another company's link never
     *  takes it), the client id it goes out with every time, the words, when it was put, its files. */
    static final class Entry {
        final String id;
        final String kind;
        final String event;
        final Map<String, Object> fields;
        final String place;
        final String clientId;
        /** The PC's task id of the draft line this Send turns into a line (null: none – the first create by client id). */
        final String taskId;
        final String text;
        final long at;
        final List<Item> files;
        Entry(String id, String place, String clientId, String text, long at, List<Item> files) {
            this(id, place, clientId, null, text, at, files, "task", null, null);
        }
        Entry(String id, String place, String clientId, String taskId, String text, long at, List<Item> files, String kind, String event, Map<String, Object> fields) {
            this.id = id; this.place = place; this.clientId = clientId; this.taskId = taskId; this.text = text; this.at = at; this.files = files;
            this.kind = kind; this.event = event; this.fields = fields;
        }
    }

    /** What a round did: the entries Autark took (with tasks.addLine's answer), those it refused (with why), whether one waits. */
    static final class Round {
        final List<Entry> sent = new ArrayList<>();
        final List<Object> results = new ArrayList<>();
        final List<Entry> refused = new ArrayList<>();
        final List<String> why = new ArrayList<>();
        boolean waiting;
    }

    private static final String ENTRY = "entry.json";
    private final File folder;

    private final DraftLines lines;

    Outbox(File folder) {
        this.folder = folder;
        this.lines = new DraftLines(folder);
    }

    /** The draft lines (the bubble's draft: their writes and files, see DraftLines). */
    DraftLines lines() { return lines; }

    /** The folder under the app's files the bubble's outbox lives in (TodoButton; a Forget with no bubble running, UseService). */
    static final String FOLDER = "bubble-outbox";

    /** Puts an entry for the company at `place`: its files first, entry.json last (an entry never names a file that is not there yet). */
    synchronized Entry put(String place, String text, List<Part> parts, long now) throws IOException {
        return put(place, null, null, text, parts, now);
    }

    /** Send of the bubble's draft line `clientId` (null: no line was written): the entry carries the line's client id and task id and
     *  the files the PC does not have yet (moved in from the line, with their file ids when they went up), then `parts` (a
     *  screenshot taken at Send); the line goes locally once the entry stands – the entry's addLine turns the PC's row into the task. */
    synchronized Entry sendDraft(String place, String clientId, String text, List<Part> parts, long now) throws IOException {
        DraftLines.Line line = lines.get(clientId);
        List<Part> all = new ArrayList<>();
        if (line != null) {
            for (DraftLines.Att att : line.waiting()) {
                if (att.local) all.add(new Part(att.name, att.mime, lines.file(clientId, att), att.fileId).as(att.kind));
            }
        }
        all.addAll(parts);
        Entry entry = put(place, clientId, line == null ? null : line.taskId, text, all, now);
        if (line != null) lines.remove(clientId);
        return entry;
    }

    private Entry put(String place, String clientId, String taskId, String text, List<Part> parts, long now) throws IOException {
        String id = "e" + now + "-" + UUID.randomUUID().toString().substring(0, 8);
        File dir = new File(folder, id);
        if (!dir.mkdirs()) throw new IOException("no outbox folder");
        List<Item> files = new ArrayList<>();
        List<File[]> moved = new ArrayList<>(); // {from, to}: a put that fails moves them back, the draft keeps its files
        try {
            for (Part part : parts) {
                String stored = files.size() + ".bin";
                File target = new File(dir, stored);
                if (part.bytes != null) write(target, part.bytes);
                else if (part.file.renameTo(target)) moved.add(new File[] { part.file, target });
                else Files.copy(part.file.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING);
                Item item = new Item(stored, part.name, part.mime, part.fileId);
                item.kind = part.kind;
                files.add(item);
            }
            Entry entry = new Entry(id, place == null ? "" : place, clientId == null ? UUID.randomUUID().toString() : clientId, taskId,
                    text == null ? "" : text, now, files, "task", null, null);
            save(entry);
            for (Part part : parts) if (part.file != null) part.file.delete(); // a copied one; a moved one is gone already
            return entry;
        } catch (IOException | RuntimeException error) {
            for (File[] move : moved) move[1].renameTo(move[0]);
            delete(dir);
            throw error;
        }
    }

    /** The use bubble's line for the run `job` that held the phone: kept and sent again like a task, but it goes as one
     *  phoneUse.line (never a task); `chat` (the person's 1:1 with the agent, may be null) is for a PC that does not know it yet. */
    synchronized Entry putLine(String place, String job, String chat, String words, long now) throws IOException {
        return putPlain(place, "line", words, now, null, chat == null ? Json.map("job", job) : Json.map("job", job, "chat", chat));
    }

    /** Queue a diagnostic durably, even when the PC is unreachable. */
    synchronized Entry putLog(String place, long at, String event, Map<String, Object> fields) throws IOException {
        return putPlain(place, "log", "", at, event, fields);
    }

    /** An entry without files. */
    private Entry putPlain(String place, String kind, String text, long at, String event, Map<String, Object> fields) throws IOException {
        String id = "e" + at + "-" + UUID.randomUUID().toString().substring(0, 8);
        File dir = new File(folder, id);
        if (!dir.mkdirs()) throw new IOException("no outbox folder");
        try {
            Entry entry = new Entry(id, place == null ? "" : place, UUID.randomUUID().toString(), null, text, at,
                    new ArrayList<>(), kind, event, fields);
            save(entry);
            return entry;
        } catch (IOException | RuntimeException error) {
            delete(dir);
            throw error;
        }
    }

    /** The entries, oldest first; a folder without entry.json (a put cut off midway) goes. */
    synchronized List<Entry> entries() {
        List<Entry> out = new ArrayList<>();
        File[] dirs = folder.listFiles(Outbox::isEntryDir);
        if (dirs == null) return out;
        for (File dir : dirs) {
            Entry entry = read(dir);
            if (entry == null) delete(dir); else out.add(entry);
        }
        out.sort((a, b) -> a.at != b.at ? Long.compare(a.at, b.at) : a.id.compareTo(b.id));
        return out;
    }

    /** An entry's folder: any but a draft line's (DraftLines.PREFIX). */
    private static boolean isEntryDir(File dir) { return dir.isDirectory() && !dir.getName().startsWith(DraftLines.PREFIX); }

    /** Whether no entry waits (the draft lines beside them are no entries). */
    synchronized boolean isEmpty() {
        File[] dirs = folder.listFiles(Outbox::isEntryDir);
        return dirs == null || dirs.length == 0;
    }

    synchronized int size() { return entries().size(); }

    /** Whether an entry for the company at `place` waits (the dot's clock, the next round). */
    synchronized boolean has(String place) {
        if (isEmpty()) return false;
        for (Entry entry : entries()) if (entry.place.equals(place)) return true;
        return false;
    }

    /** Autark took the entry (a "line" or "log" entry: or refused it for good): its folder goes. */
    synchronized void remove(Entry entry) { delete(new File(folder, entry.id)); }

    /** A Send Autark refused for good (or some of whose lines it did not add) deletes nothing (owner 12.12.2026: words and audio
     *  stay on the phone until the PC has them): the words and every file are a draft line again, under the entry's client id
     *  and task id, and the entry goes once that line stands. The files go up anew with the next Send. */
    private synchronized void takeBack(Entry entry, long now) throws IOException {
        File dir = new File(folder, entry.id);
        for (Item item : entry.files) {
            File file = new File(dir, item.stored);
            if (!file.isFile()) continue;
            File copy = new File(dir, item.stored + ".back"); // the entry stays whole until the line has everything
            Files.copy(file.toPath(), copy.toPath(), StandardCopyOption.REPLACE_EXISTING);
            lines.add(entry.clientId, entry.place, item.kind, item.name, item.mime, 0, null, copy, !DraftLines.DICTATION.equals(item.kind), now);
        }
        lines.takeBack(entry.clientId, entry.place, entry.taskId, entry.text, now);
        remove(entry);
    }

    /** task_7h78g0xj: the phone forgot the company at `place` – its entries go unsent, so none reaches a company paired later
     *  on the same local origin (Forget's words say so before). */
    synchronized void forget(String place) {
        lines.forget(place); // the draft lines go with any Forget, as the bubble's own draft does (TodoButton.forgetDraft)
        if (place == null) return;
        for (Entry entry : entries()) if (entry.place.equals(place)) remove(entry);
    }

    /** One round (a worker thread) over the link of the company at `place`: its entries oldest first, one at a time, until the
     *  first that waits; another company's entries wait for its link. */
    Round round(Wire wire, String place) throws InterruptedException {
        Round round = new Round();
        for (Entry entry : entries()) {
            if (!entry.place.equals(place)) continue;
            try {
                Object result = deliver(entry, wire);
                List<String> left = "task".equals(entry.kind) ? BubbleChat.failedLines(result) : new ArrayList<>();
                if (left.isEmpty()) remove(entry);
                else { // the lines the PC did not add come back as a draft of their own, with the files
                    Entry rest = new Entry(entry.id, entry.place, UUID.randomUUID().toString(), null, String.join("\n", left), entry.at, entry.files, "task", null, null);
                    takeBack(rest, System.currentTimeMillis());
                    round.refused.add(rest);
                    round.why.add("Autark could not add every line.");
                }
                round.sent.add(entry);
                round.results.add(result);
            } catch (Refused refused) {
                try {
                    if ("task".equals(entry.kind)) takeBack(entry, System.currentTimeMillis());
                    else remove(entry);
                } catch (IOException | RuntimeException noRoom) { // the entry stays as it is
                    round.waiting = true;
                    break;
                }
                round.refused.add(entry);
                round.why.add(refused.getMessage());
            } catch (Waiting | IOException | RuntimeException waits) {
                round.waiting = true;
                break;
            }
        }
        return round;
    }

    /** One entry to Autark: every file up once (its id kept), then one tasks.addLine with the entry's client id, from the
     *  phone (a PC from before rebuild tasks P7 refuses `from` for good – then the same send once more without it, never the
     *  entry refused for that); its answer. */
    Object deliver(Entry entry, Wire wire) throws Waiting, Refused, IOException, InterruptedException {
        if ("line".equals(entry.kind)) {
            String job = Json.str(entry.fields, "job");
            String chat = Json.str(entry.fields, "chat");
            if (job != null) {
                try { return wire.call(BubbleChat.HOLD_LINE, BubbleChat.holdLine(job, entry.text, entry.clientId)); }
                catch (Refused refused) { // a PC from before phoneUse.line: not_found "Unknown method." – the line goes into the chat as before
                    if (chat == null || !BubbleChat.unknownMethod(refused.getMessage())) throw refused;
                }
            }
            // goes with the first phone-use minApp ≥ 0.3.49 (one release later): this chat path for an older PC or an entry an older app wrote
            return wire.call("messages.send", BubbleChat.line(chat, entry.text, entry.clientId));
        }
        if ("log".equals(entry.kind)) {
            return wire.call("phone.log", Json.map("id", entry.clientId, "at", java.time.Instant.ofEpochMilli(entry.at).toString(), "event", entry.event, "fields", entry.fields));
        }
        List<String[]> attachments = new ArrayList<>();
        boolean reused = entry.files.stream().anyMatch((item) -> item.fileId != null); // uploaded before this try
        for (Item item : entry.files) {
            if (item.fileId == null) {
                File file = new File(new File(folder, entry.id), item.stored);
                String fileId;
                try (InputStream in = new FileInputStream(file)) { fileId = store(wire, in, file.length(), item.name, item.mime); }
                if (fileId == null) throw new Refused("Autark did not take “" + item.name + "”.");
                item.fileId = fileId;
                synchronized (this) { save(entry); }
            }
            attachments.add(new String[] { item.fileId, item.name });
        }
        Object result;
        try { result = wire.call("tasks.addLine", BubbleChat.addLine(entry.text, entry.clientId, entry.taskId, attachments)); }
        catch (Refused refused) {
            if (reused && BubbleChat.unknownFile(refused.getMessage())) { // another PC than the one they went up to: up again
                for (Item item : entry.files) item.fileId = null;
                synchronized (this) { save(entry); }
                return deliver(entry, wire);
            }
            // bad_request "Invalid parameter "params.from"": the PC does not know `from` yet
            if (!BubbleChat.olderPc(refused.getMessage())) throw refused;
            result = wire.call("tasks.addLine", BubbleChat.addLineAsBefore(entry.text, entry.clientId, entry.taskId, attachments));
        }
        if (BubbleChat.allFailed(result)) throw new Refused("Autark could not add the task.");
        return result;
    }

    /** One file up in files.uploadChunk pieces of TodoPost.CHUNK (never whole in memory); its file id from the final answer's FileRef, or null. */
    static String store(Wire wire, InputStream in, long size, String name, String mime) throws Waiting, Refused, IOException, InterruptedException {
        return store(wire, in, size, name, mime, false);
    }

    /** Draft files are private from storage, even before the next RPC attaches them to their draft row. */
    static String store(Wire wire, InputStream in, long size, String name, String mime, boolean draft) throws Waiting, Refused, IOException, InterruptedException {
        int count = TodoPost.chunks(size);
        String uploadId = TodoPost.uploadId(draft);
        byte[] piece = new byte[(int) Math.max(1, Math.min(TodoPost.CHUNK, size))];
        Object stored = null;
        for (int index = 0; index < count; index++) {
            int length = readFully(in, piece);
            stored = wire.call("files.uploadChunk", TodoPost.chunk(uploadId, index, piece, length, index == count - 1, name, mime));
        }
        return TodoPost.fileId(stored);
    }

    /** store() for bytes in memory (a screenshot of the call's draft). */
    static String store(Wire wire, byte[] bytes, String name, String mime) throws Waiting, Refused, InterruptedException {
        try { return store(wire, new ByteArrayInputStream(bytes), bytes.length, name, mime); }
        catch (IOException never) { throw new IllegalStateException(never); }
    }

    // ------------------------------------------------------------------ entry.json

    private void save(Entry entry) throws IOException {
        List<Map<String, Object>> files = new ArrayList<>();
        for (Item item : entry.files) {
            Map<String, Object> one = Json.map("stored", item.stored, "name", item.name, "mime", item.mime);
            if (item.fileId != null) one.put("fileId", item.fileId);
            one.put("kind", item.kind);
            files.add(one);
        }
        File dir = new File(folder, entry.id);
        File temp = new File(dir, ENTRY + ".tmp");
        Map<String, Object> json = Json.map("place", entry.place, "clientId", entry.clientId, "text", entry.text, "at", entry.at, "files", files);
        if (entry.taskId != null) json.put("taskId", entry.taskId);
        if (!"task".equals(entry.kind)) {
            json.put("kind", entry.kind); json.put("fields", entry.fields);
            if (entry.event != null) json.put("event", entry.event);
        }
        commit(temp, new File(dir, ENTRY), Json.write(json).getBytes(StandardCharsets.UTF_8));
    }

    /** `bytes` whole into `target` or not at all: written to `temp`, then renamed over it in one step. */
    private static void commit(File temp, File target, byte[] bytes) throws IOException {
        write(temp, bytes);
        Files.move(temp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    // ------------------------------------------------------------------ the hotfix's draft.json

    /** The hotfix build (12.12.2026, before the draft was a line) kept the draft as one file, draft.json: it is read once into a
     *  draft line for the company at `place` and removed – there is no second store beside the lines. Null: none was there. */
    synchronized DraftLines.Line migrate(String place, long now) {
        File file = new File(folder, "draft.json");
        File temp = new File(folder, "draft.json.tmp");
        temp.delete();
        if (!file.isFile()) return null;
        DraftLines.Line line = null;
        try {
            Map<String, Object> json = Json.object(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
            String text = Json.str(json, "text");
            if (text != null && !text.isEmpty()) {
                line = lines.edit(UUID.randomUUID().toString(), place, text, (int) Math.max(-1, Math.min(Integer.MAX_VALUE, Json.num(json, "caret", -1))),
                        Json.str(json, "device"), Json.str(json, "recipient"), false, now);
            }
        } catch (IOException | RuntimeException unreadable) {
            return null; // a broken file stays for the next start; it is no draft
        }
        file.delete();
        return line;
    }

    private static Entry read(File dir) {
        try {
            Map<String, Object> json = Json.object(new String(Files.readAllBytes(new File(dir, ENTRY).toPath()), StandardCharsets.UTF_8));
            String clientId = Json.str(json, "clientId");
            if (clientId == null || clientId.isEmpty()) return null;
            List<Item> files = new ArrayList<>();
            if (json.get("files") instanceof List) {
                for (Object value : (List<?>) json.get("files")) {
                    if (!(value instanceof Map)) return null;
                    @SuppressWarnings("unchecked") Map<String, Object> one = (Map<String, Object>) value;
                    String stored = Json.str(one, "stored");
                    if (stored == null || !stored.matches("[0-9]{1,3}\\.bin") || !new File(dir, stored).isFile()) return null;
                    Item item = new Item(stored, String.valueOf(Json.str(one, "name")), String.valueOf(Json.str(one, "mime")), Json.str(one, "fileId"));
                    if (Json.str(one, "kind") != null) item.kind = Json.str(one, "kind");
                    files.add(item);
                }
            }
            String text = Json.str(json, "text");
            String place = Json.str(json, "place");
            String kind = Json.str(json, "kind");
            if (kind != null && !"task".equals(kind) && !"log".equals(kind) && !"line".equals(kind)) return null;
            @SuppressWarnings("unchecked") Map<String, Object> fields = json.get("fields") instanceof Map ? (Map<String, Object>) json.get("fields") : null;
            if ("log".equals(kind) && (Json.str(json, "event") == null || fields == null)) return null;
            if ("line".equals(kind) && (fields == null || (Json.str(fields, "chat") == null && Json.str(fields, "job") == null))) return null;
            return new Entry(dir.getName(), place == null ? "" : place, clientId, Json.str(json, "taskId"), text == null ? "" : text, Json.num(json, "at", 0), files,
                    kind == null ? "task" : kind, Json.str(json, "event"), fields);
        } catch (IOException | RuntimeException unreadable) {
            return null;
        }
    }

    private static void write(File file, byte[] bytes) throws IOException {
        try (OutputStream out = new FileOutputStream(file)) { out.write(bytes); }
    }

    private static int readFully(InputStream in, byte[] into) throws IOException {
        int filled = 0;
        while (filled < into.length) {
            int read = in.read(into, filled, into.length - filled);
            if (read < 0) break;
            filled += read;
        }
        return filled;
    }

    private static void delete(File dir) {
        File[] files = dir.listFiles();
        if (files != null) for (File file : files) file.delete();
        dir.delete();
    }
}
