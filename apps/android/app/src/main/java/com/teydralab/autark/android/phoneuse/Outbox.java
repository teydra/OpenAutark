// Owns: the bubble's ONE durable transport (Einfach-Runde 2 point 26, 30.11.2026; one record per draft since 12.12.2026):
// what the person writes, attaches or sends in the bubble and Autark has not taken yet – one folder per record under the
// app's files, entry.json and its files beside it, so neither a dead link nor Android ending the accessibility service loses
// it (20.11.2026: six recordings arrived after 14 hours on a dead socket; 12.12.2026: a long dictation lived only in memory
// and died with the app). A record is a DRAFT while the person writes (tasks.addLine {draft: true}: the PC's line in state
// 'draft' is what other screens see) and Send changes its intent in place – nothing moves to a second queue, and a refusal
// changes it back. The folder of a task record is its task id, made on the phone at the first keystroke (newId), so every
// write and the Send name the same line on any PC; `seq` only grows. A record of the use bubble (putLine) is one
// phoneUse.line for the exact run that held the phone (a PC from before it: the messages.send into `chat`), a log one phone.log.
// Two lanes, each one call at a time (TodoButton runs them): round() is the text lane – every tasks.addLine: the drafts' words
// first, then what is to go out, oldest first, the first that waits ends it; upload() is the file lane – each file on its own
// in files.uploadChunk pieces (the dictation pieces while drafting, all of them once sent), so words never wait behind audio.
// A file leaves the phone only after an answer lists its file id on the task; a Send whose task did not take one (it was sent
// from the PC before) attaches it with a later write. A refused Send, a line that was not added and words a sent task does not
// have are a draft again. An older PC (no drafts) gets the Send without the new keys.
// Pure Java (relay/Json), so a host test pins it (test/phoneuse/OutboxTest.java, DraftTest.java).
// Never: Android classes, logs the words, deletes a file the PC has not confirmed, or keeps a second copy of a draft.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class Outbox {
    /** One call to Autark over the link standing now. */
    interface Wire { Object call(String method, Map<String, Object> params) throws Waiting, Refused, InterruptedException; }

    /** No link, no answer in time, or a passing refusal: the record waits for the next round. */
    static final class Waiting extends Exception {
        private static final long serialVersionUID = 1L;
        Waiting() { super(null, null, false, false); }
    }

    /** Autark answered that it never takes this (a bad request, not allowed). */
    static final class Refused extends Exception {
        private static final long serialVersionUID = 1L;
        Refused(String why) { super(why); }
    }

    /** A refusal that sending again cannot change (an error code of the PC's WorkforceError); any other waits. */
    static boolean forGood(String code) { return "bad_request".equals(code) || "forbidden".equals(code); }

    /** forGood for a call: phoneUse.line's `not_found` (that run no longer holds this phone) is final too, as tasks.delete's. */
    static boolean forGood(String method, String code) {
        return forGood(code) || ((BubbleChat.HOLD_LINE.equals(method) || BubbleChat.DELETE.equals(method)) && "not_found".equals(code));
    }

    /** What a file of a record is: a dictation piece, a screenshot, a file only the PC has; else one of TodoPost's kinds. */
    static final String DICTATION = "dictation", SHOT = "shot", REMOTE = "remote";
    /** tasks.addLine takes this many attachments in one call (the PC's limit). */
    static final int ATTACH_MAX = 20;
    /** The folder under the app's files the records live in (TodoButton; a Forget with no bubble running, UseService). */
    static final String FOLDER = "bubble-outbox";

    /** A file a Send brings beside the record's own (the screenshot at Send, the hold's recording). */
    static final class Part {
        final String name;
        final String mime;
        final byte[] bytes;
        final File file;
        String kind = "file";
        Part(String name, String mime, byte[] bytes) { this.name = name; this.mime = mime; this.bytes = bytes; this.file = null; }
        Part(String name, String mime, File file) { this.name = name; this.mime = mime; this.bytes = null; this.file = file; }
        Part as(String kind) { this.kind = kind; return this; }
    }

    /** One file of a record: its number, its name in the folder, for the agent, its type, what it is, its length (audio). */
    static final class Item {
        final int n;
        final String stored;
        final String name;
        final String mime;
        final String kind;
        final long ms;
        /** Its file id once uploaded; whether the PC's task lists it; whether the phone still has its bytes. */
        String fileId;
        boolean attached;
        boolean local = true;
        Item(int n, String stored, String name, String mime, String kind, long ms) {
            this.n = n; this.stored = stored; this.name = name; this.mime = mime; this.kind = kind; this.ms = ms;
        }
    }

    /** One record as the disk holds it (a fresh copy at every read). */
    static final class Entry {
        /** Its folder's name; of a task record also its task id and client id (older records: a name of their own). */
        String id;
        /** "task", "line" (the use bubble's) or "log". */
        final String kind;
        /** The company it is for (its link's place, UseLink.origin): another company's link never takes it. */
        String place = "";
        String clientId;
        String taskId;
        /** The intent: a draft being written, else it goes out. A draft no more wanted is `deleted` until the PC knows. */
        boolean draft;
        boolean deleted;
        /** A draft write was tried (the PC may hold the line). */
        boolean written;
        /** The PC's line is a task already: what it has not got goes to it with later writes. */
        boolean late;
        /** The Send itself was on the wire: from now on only it is repeated (the PC answers a repeat with the first). */
        boolean tried;
        /** The person's words; `body`: the words as the Send says them (with a note for the agent). */
        String text = "";
        String body;
        int caret = -1;
        String device;
        String recipient;
        boolean open;
        /** When it was last written (a draft) or sent: the order. */
        long at;
        /** The record's version on the PC's line (only grows), the version that last changed the words, the newest the PC has. */
        long seq;
        long textSeq;
        long synced;
        final List<Item> files = new ArrayList<>();
        int next;
        String event;
        Map<String, Object> fields;
        /** The file lane's refusal of a sent record, for the text lane to take back. */
        String refusal;

        Entry(String id, String kind) { this.id = id; this.kind = kind; }

        String words() { return body == null ? text : body; }

        Item item(int n) {
            for (Item item : files) if (item.n == n) return item;
            return null;
        }

        /** How many dictation pieces it holds, on the phone or the PC. */
        int pieces() {
            int count = 0;
            for (Item item : files) if (DICTATION.equals(item.kind)) count++;
            return count;
        }

        /** Whether a file is not up yet. */
        boolean uploading() {
            for (Item item : files) if (item.local && item.fileId == null) return true;
            return false;
        }

        /** Files the PC's task does not list yet. */
        List<Item> unattached() {
            List<Item> out = new ArrayList<>();
            for (Item item : files) if (!item.attached) out.add(item);
            return out;
        }
    }

    /** What a round did: the records Autark took (with tasks.addLine's answer), those that are back (with why), whether one waits. */
    static final class Round {
        final List<Entry> sent = new ArrayList<>();
        final List<Object> results = new ArrayList<>();
        final List<Entry> refused = new ArrayList<>();
        final List<String> why = new ArrayList<>();
        boolean waiting;

        private void sent(Entry entry, Object result) { sent.add(entry); results.add(result); }
        private void refused(Entry entry, String reason) { refused.add(entry); why.add(reason); }
    }

    private static final String ENTRY = "entry.json";
    private static final Pattern PIECE = Pattern.compile("d([0-9]{1,6})-([0-9]{1,9})\\.bin");
    private static final SecureRandom RANDOM = new SecureRandom();
    private final File folder;
    /** Drafts the PC refuses for good (an older PC): they stay on the phone until Send. */
    private final Set<String> stuck = new HashSet<>();
    /** Files whose refused id was uploaded anew once (`<record>/<n>`). */
    private final Set<String> reuploaded = new HashSet<>();
    /** Ids whose record went on under a new one (rehome). */
    private final Map<String, String> moved = new HashMap<>();

    Outbox(File folder) { this.folder = folder; }

    /** A task id made on the phone: `task_` and 24 of [a-z0-9]. */
    static String newId() {
        StringBuilder id = new StringBuilder("task_");
        for (int i = 0; i < 24; i++) id.append(Character.forDigit(RANDOM.nextInt(36), 36));
        return id.toString();
    }

    // ------------------------------------------------------------------ the store

    private File dir(String id) { return new File(folder, id); }

    /** A record's file on the phone. */
    File file(String id, Item item) { return new File(dir(id), item.stored); }

    /** The id the record of `id` stands under now. */
    synchronized String follow(String id) {
        String now = id;
        while (now != null && moved.containsKey(now)) now = moved.get(now);
        return now;
    }

    synchronized Entry get(String id) {
        String now = follow(id);
        return now == null || !now.matches("[A-Za-z0-9_-]+") ? null : load(dir(now));
    }

    /** Every record, oldest first. */
    synchronized List<Entry> all() {
        List<Entry> out = new ArrayList<>();
        File[] dirs = folder.listFiles(File::isDirectory);
        if (dirs == null) return out;
        for (File dir : dirs) {
            Entry entry = load(dir);
            if (entry != null) out.add(entry);
        }
        out.sort((a, b) -> a.at != b.at ? Long.compare(a.at, b.at) : a.id.compareTo(b.id));
        return out;
    }

    /** What is to go out (not the drafts), oldest first. */
    synchronized List<Entry> entries() {
        List<Entry> out = all();
        out.removeIf((entry) -> entry.draft);
        return out;
    }

    synchronized boolean isEmpty() { return entries().isEmpty(); }

    synchronized int size() { return entries().size(); }

    /** Whether something sent waits for the company at `place` (the dot's clock). */
    synchronized boolean has(String place) {
        for (Entry entry : entries()) if (entry.place.equals(place)) return true;
        return false;
    }

    /** The draft the bubble opens with for the company at `place`: its newest (one without a place fits any). */
    synchronized Entry current(String place) {
        Entry best = null;
        for (Entry entry : all()) if (entry.draft && !entry.deleted && fits(entry, place)) best = entry;
        return best;
    }

    private static boolean fits(Entry entry, String place) {
        return entry.place.equals(place == null ? "" : place) || (entry.draft && entry.place.isEmpty());
    }

    private Entry create(String id, String kind, String place) throws IOException {
        File dir = dir(id);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no outbox folder");
        Entry entry = new Entry(id, kind);
        entry.place = place == null ? "" : place;
        return entry;
    }

    /** A new draft record under `id` (its task id), on the disk before anything goes into its folder. */
    private Entry draft(String id, String place, long now) throws IOException {
        Entry entry = create(id, "task", place);
        entry.clientId = entry.taskId = id;
        entry.draft = true;
        entry.at = now;
        save(entry);
        return entry;
    }

    private static long after(long seq, long now) { return Math.max(seq + 1, now); }

    /**
     * The words, the caret, the recipient and whether the bubble is open (null: unchanged) of the draft `id`, made at its first
     * words. Newest wins. An emptied draft (no words, no file) is deleted – on the PC too, when a write was tried. Null:
     * nothing stands now (or the record was sent).
     */
    synchronized Entry edit(String id, String place, String text, int caret, String device, String recipient, Boolean open, long now) throws IOException {
        String at = follow(id);
        Entry entry = get(at);
        String words = text == null ? "" : text;
        if (entry == null) {
            if (words.isEmpty()) return null;
            entry = draft(at, place, now);
        }
        if (!entry.draft || entry.deleted) return null;
        if (!words.equals(entry.text)) {
            entry.text = words;
            entry.seq = entry.textSeq = after(entry.seq, now);
        } else if (open != null && open != entry.open) entry.seq = after(entry.seq, now);
        if (entry.place.isEmpty() && place != null) entry.place = place;
        entry.caret = caret;
        entry.device = device;
        entry.recipient = recipient;
        if (open != null) entry.open = open;
        entry.at = now;
        if (words.isEmpty() && entry.files.isEmpty()) { end(entry); return null; }
        save(entry);
        return entry;
    }

    /** Only whether the bubble is open (the bubble closing must not touch the words). */
    synchronized void open(String id, boolean open, long now) throws IOException {
        Entry entry = get(id);
        if (entry == null || !entry.draft || entry.deleted || entry.open == open) return;
        entry.open = open;
        entry.seq = after(entry.seq, now);
        entry.at = now;
        save(entry);
    }

    /** A file's bytes into the record's folder (the caller saves the record after: a kill between loses nothing). */
    private Item store(Entry entry, String kind, String name, String mime, long ms, byte[] bytes, File source) throws IOException {
        int n = ++entry.next;
        // a dictation piece names itself: its bytes exist nowhere else, so load() takes in one the record did not get to
        Item item = new Item(n, (DICTATION.equals(kind) ? "d" + n + "-" + ms : "a" + n) + ".bin", name, mime, kind, ms);
        File target = file(entry.id, item);
        if (bytes != null) commit(target, bytes);
        else Files.copy(source.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING);
        entry.files.add(item);
        return item;
    }

    /** A file for the draft `id` (made at its first one): `bytes`, or `source`, which goes only once the record names the copy. */
    synchronized Item add(String id, String place, String kind, String name, String mime, long ms, byte[] bytes, File source, long now) throws IOException {
        String at = follow(id);
        Entry entry = get(at);
        if (entry == null) entry = draft(at, place, now);
        if (!entry.draft || entry.deleted) throw new IOException("record sent or deleted");
        Item item = store(entry, kind, name, mime, ms, bytes, source);
        entry.seq = after(entry.seq, now);
        entry.at = now;
        save(entry);
        if (source != null) source.delete();
        return item;
    }

    /** The person took file `n` out of the draft. */
    synchronized void drop(String id, int n, long now) throws IOException {
        Entry entry = get(id);
        Item item = entry == null || !entry.draft ? null : entry.item(n);
        if (item == null) return;
        entry.files.remove(item);
        entry.seq = after(entry.seq, now);
        if (entry.text.isEmpty() && entry.files.isEmpty()) end(entry);
        else save(entry);
        file(entry.id, item).delete();
    }

    /** The draft is no more wanted (Forget, an emptied bubble): deleted on the PC too when a write was tried, else at once. */
    synchronized void delete(String id) {
        Entry entry = get(id);
        if (entry != null && entry.draft) end(entry);
    }

    private void end(Entry entry) {
        if (!entry.written) { remove(entry.id); return; }
        entry.deleted = true;
        try { save(entry); } catch (IOException failed) { /* the next change writes again */ }
    }

    /**
     * Send: the draft `id` (null, or none there: a record of its own – the dot's hold) goes out from now on: the person's
     * `words` as `body` says them, with `parts` beside its own files. One write of entry.json turns it: before it the draft
     * stands whole, after it the send does.
     */
    synchronized Entry send(String id, String place, String words, String body, List<Part> parts, long now) throws IOException {
        Entry entry = id == null ? null : get(id);
        if (entry != null && (!entry.draft || entry.deleted)) entry = null;
        boolean fresh = entry == null;
        if (fresh) {
            entry = create(newId(), "task", place);
            entry.clientId = entry.taskId = entry.id;
        }
        try {
            for (Part part : parts) store(entry, part.kind, part.name, part.mime, 0, part.bytes, part.file);
            entry.draft = false;
            entry.body = body == null ? "" : body;
            entry.place = place == null ? "" : place;
            entry.at = now;
            entry.seq = after(entry.seq, now);
            String said = words == null ? "" : words;
            if (fresh || !said.equals(entry.text)) { // the field is ahead of the last write: a refusal gives back exactly these
                entry.text = said;
                entry.textSeq = entry.seq;
            }
            save(entry);
        } catch (IOException | RuntimeException failed) {
            if (fresh) remove(entry.id);
            throw failed;
        }
        for (Part part : parts) if (part.file != null) part.file.delete();
        return entry;
    }

    /** Words and files that go out at once, no draft before them. */
    Entry put(String place, String text, List<Part> parts, long now) throws IOException { return send(null, place, text, text, parts, now); }

    /** The use bubble's line for the run `job` that held the phone: kept and sent again like a task, but it goes as one
     *  phoneUse.line (never a task); `chat` (the person's 1:1 with the agent, may be null) is for a PC that does not know it yet. */
    synchronized Entry putLine(String place, String job, String chat, String words, long now) throws IOException {
        return putPlain(place, "line", words, now, null, chat == null ? Json.map("job", job) : Json.map("job", job, "chat", chat));
    }

    /** Queue a diagnostic durably, even when the PC is unreachable. */
    synchronized Entry putLog(String place, long at, String event, Map<String, Object> fields) throws IOException {
        return putPlain(place, "log", "", at, event, fields);
    }

    private Entry putPlain(String place, String kind, String text, long at, String event, Map<String, Object> fields) throws IOException {
        Entry entry = create("e" + at + "-" + UUID.randomUUID().toString().substring(0, 8), kind, place);
        entry.clientId = UUID.randomUUID().toString();
        entry.text = text;
        entry.at = at;
        entry.event = event;
        entry.fields = fields;
        try { save(entry); } catch (IOException | RuntimeException error) { remove(entry.id); throw error; }
        return entry;
    }

    /** The record goes, files and all (Autark has it, or nobody wants it). */
    synchronized void remove(String id) {
        File dir = dir(id);
        new File(dir, ENTRY).delete(); // first: a folder half deleted is no record
        File[] files = dir.listFiles();
        if (files != null) for (File file : files) file.delete();
        dir.delete();
    }

    /** task_7h78g0xj: the phone forgot the company at `place` (null: any) – its drafts and what waits for it go unsent, so none
     *  reaches a company paired later on the same local origin (Forget's words say so before). */
    synchronized void forget(String place) {
        for (Entry entry : all()) if (place == null ? entry.draft : fits(entry, place)) remove(entry.id);
    }

    /** The files of the draft `from` join the draft `into` (a refused Send while the bubble holds another); `from` ends. */
    synchronized void join(String from, String into, long now) throws IOException {
        Entry source = get(from);
        Entry target = get(into);
        if (source == null || follow(from).equals(follow(into))) return;
        if (target == null) target = draft(follow(into), source.place, now);
        for (Item item : source.files) {
            Item copy;
            if (item.local) copy = store(target, item.kind, item.name, item.mime, item.ms, null, file(source.id, item));
            else {
                target.files.add(copy = new Item(++target.next, item.stored, item.name, item.mime, item.kind, item.ms));
                copy.local = false;
            }
            copy.fileId = item.fileId;
        }
        target.seq = after(target.seq, now);
        save(target);
        end(source);
    }

    /** The record goes on as a draft of its own, under a new id: the old line is a task already. */
    private synchronized Entry rehome(Entry entry) throws IOException {
        String from = entry.id, to = newId();
        if (!dir(from).renameTo(dir(to))) throw new IOException("no outbox folder");
        entry.id = entry.clientId = entry.taskId = to;
        entry.draft = true;
        entry.written = entry.late = entry.open = entry.tried = false;
        entry.body = entry.refusal = null;
        entry.synced = 0;
        entry.seq = entry.textSeq = Math.max(1, entry.seq);
        save(entry);
        moved.put(from, to);
        return entry;
    }

    // ------------------------------------------------------------------ the text lane

    private static final int WRITES_MAX = 100;

    /** One round (the text lane) over the link of the company at `place`: the drafts' words first, then what is to go out,
     *  oldest first, until the first that waits; another company's records wait for its link. */
    Round round(Wire wire, String place) throws InterruptedException {
        Round round = new Round();
        for (Entry entry : all()) {
            if (!entry.draft || !fits(entry, place)) continue;
            try {
                if (entry.deleted) erase(wire, entry); else write(wire, entry.id);
            } catch (Refused refused) {
                stick(entry.id);
            } catch (Waiting | IOException | RuntimeException waits) {
                round.waiting = true;
                break;
            }
        }
        for (Entry entry : entries()) {
            if (!entry.place.equals(place)) continue;
            try {
                deliver(wire, entry, round);
            } catch (Refused refused) {
                try { takeBack(entry, refused.getMessage(), round); }
                catch (IOException | RuntimeException noRoom) { round.waiting = true; break; } // the record stays as it is
            } catch (Waiting | IOException | RuntimeException waits) {
                round.waiting = true;
                break;
            }
        }
        return round;
    }

    /** Refused for good: a log or a bubble line ends; a task is a draft again, words and files where they were. */
    private synchronized void takeBack(Entry sent, String why, Round round) throws IOException {
        Entry entry = get(sent.id);
        if (entry == null) return;
        if (!"task".equals(entry.kind)) remove(entry.id);
        else {
            entry.draft = true;
            entry.body = entry.refusal = null;
            entry.open = entry.tried = false;
            entry.seq = entry.textSeq = after(entry.seq, 0);
            save(entry);
        }
        round.refused(sent, why);
    }

    /** One record that is to go out: its draft line gets the words first, then – every file up – the Send itself. */
    private void deliver(Wire wire, Entry queued, Round round) throws Waiting, Refused, IOException, InterruptedException {
        if (!"task".equals(queued.kind)) {
            Object result = plain(wire, queued);
            remove(queued.id);
            round.sent(queued, result);
            return;
        }
        if (queued.refusal != null) throw new Refused(queued.refusal);
        // never once the Send itself went out: a write would read "sent" as someone else's Send and fork the words
        if (queued.taskId != null && (queued.late || (!queued.tried && (queued.written || queued.uploading())))) {
            try { write(wire, queued.id); } catch (Refused refused) { stick(queued.id); } // an older PC: the Send alone
        }
        Entry entry = get(queued.id);
        if (entry == null || entry.draft || entry.uploading()) return; // forgotten, sent from the PC, or the file lane is at work
        if (entry.late) { settle(entry, queued, null, round); return; }

        List<Item> carried = entry.unattached();
        carried.sort((a, b) -> Boolean.compare(DICTATION.equals(a.kind), DICTATION.equals(b.kind)));
        if (carried.size() > ATTACH_MAX) carried = carried.subList(0, ATTACH_MAX);
        Map<String, Object> params = BubbleChat.addLine(entry.words(), entry.clientId, entry.taskId, refs(carried));
        if (entry.taskId != null) params.put("seq", entry.seq);
        synchronized (this) {
            Entry now = get(entry.id);
            if (now == null) return;
            now.tried = true;
            save(now);
        }
        Object result;
        while (true) {
            try { result = wire.call(BubbleChat.ADD_LINE, new LinkedHashMap<>(params)); break; }
            catch (Refused refused) {
                if (reupload(entry.id, refused)) return;
                if (!BubbleChat.dropUnknown(params, refused.getMessage())) throw refused; // an older PC: without what it does not know
            }
        }
        if (BubbleChat.allFailed(result)) throw new Refused("Autark could not add the task.");
        entry = get(queued.id);
        if (entry == null) return;
        List<String> left = BubbleChat.failedLines(result);
        if (!left.isEmpty()) { // the lines the PC did not add come back as a draft of their own, with the files
            entry.text = String.join("\n", left);
            for (Item item : entry.files) item.attached = false;
            round.refused(rehome(entry), "Autark could not add every line.");
            round.sent(queued, result);
            return;
        }
        // a PC that knows the task id lists what the task has; only that leaves the phone (an older one takes what was sent)
        boolean listing = params.containsKey("taskId");
        Set<String> listed = BubbleChat.fileIds(result);
        synchronized (this) {
            entry = get(queued.id);
            if (entry == null) return;
            List<Item> confirmed = new ArrayList<>();
            for (Item sent : carried) if (!listing || listed.contains(sent.fileId)) confirmed.add(entry.item(sent.n));
            entry.synced = entry.seq;
            entry.late = true;
            confirm(entry, confirmed);
        }
        if (listing) write(wire, entry.id); // what the task did not take goes on it now
        entry = get(queued.id);
        if (entry != null) settle(entry, queued, result, round);
    }

    /** A sent record whose line is a task: done when the task has every file and the words; what it cannot get stays a draft. */
    private void settle(Entry entry, Entry queued, Object result, Round round) throws Waiting, IOException {
        boolean files = !entry.unattached().isEmpty();
        boolean words = entry.textSeq > entry.synced;
        if (files && entry.taskId != null && result == null && !stuck(entry.id)) throw new Waiting(); // attached by a later write
        if (!files && !words) {
            remove(entry.id);
            round.sent(queued, result);
            return;
        }
        if (!words) entry.text = ""; // the task has them
        entry.files.removeIf((item) -> item.attached);
        round.refused(rehome(entry), files ? "Autark did not take every file." : "This was sent from your computer before these words.");
        round.sent(queued, result);
    }

    /** A bubble line or a log. */
    private Object plain(Wire wire, Entry entry) throws Waiting, Refused, InterruptedException {
        if ("log".equals(entry.kind)) {
            return wire.call("phone.log", Json.map("id", entry.clientId, "at", java.time.Instant.ofEpochMilli(entry.at).toString(), "event", entry.event, "fields", entry.fields));
        }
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

    /** The draft line's small writes (the words, the counts, `open`, the pieces that are up) until the PC has the newest. */
    private void write(Wire wire, String id) throws Waiting, Refused, IOException, InterruptedException {
        for (int i = 0; i < WRITES_MAX; i++) {
            Write write = next(id);
            if (write == null) return;
            Object answer;
            try { answer = wire.call(BubbleChat.ADD_LINE, write.params); }
            catch (Refused refused) {
                if (reupload(id, refused)) return;
                throw refused;
            }
            if (!taken(id, write, answer)) return;
        }
    }

    private static final class Write {
        Map<String, Object> params;
        final List<Integer> attach = new ArrayList<>();
        long seq;
    }

    /** The write the PC still needs, or null. A draft attaches its dictation pieces; a line that is a task, every file. */
    private synchronized Write next(String id) throws IOException {
        Entry entry = get(id);
        if (entry == null || entry.deleted || entry.taskId == null || stuck.contains(entry.id)) return null;
        Write write = new Write();
        List<Item> files = new ArrayList<>();
        for (Item item : entry.unattached()) {
            if (!entry.late && !DICTATION.equals(item.kind)) continue; // a shot or a picked file can still be taken out
            if (item.fileId == null) { if (entry.late) continue; else break; } // pieces in the order they were made
            if (files.size() == ATTACH_MAX) break;
            files.add(item);
            write.attach.add(item.n);
        }
        if (files.isEmpty() && (entry.late || entry.seq <= entry.synced)) return null;
        // a draft of nothing but a picture stays on the phone: the PC's line would show nothing
        if (files.isEmpty() && !entry.written && entry.text.isEmpty() && entry.pieces() == 0) return null;
        write.seq = entry.seq;
        String words = !entry.late && entry.textSeq > entry.synced ? entry.text : null;
        write.params = BubbleChat.draftWrite(entry.clientId, entry.taskId, words, entry.seq, entry.pieces(), entry.open, refs(files));
        if (!entry.written) { entry.written = true; save(entry); }
        return write;
    }

    /** The PC's answer to a write; true when more may follow. */
    private boolean taken(String id, Write write, Object answer) throws Refused, IOException {
        Map<?, ?> view = BubbleChat.firstView(answer);
        if (view == null) throw new Refused("Autark did not take the draft.");
        synchronized (this) {
            Entry entry = get(id);
            if (entry == null) return false; // forgotten meanwhile
            Object status = view.get("status");
            boolean sent = status instanceof String && !"draft".equals(status); // the line was sent already (the PC's card)
            Set<String> listed = BubbleChat.fileIds(answer);
            List<Item> confirmed = new ArrayList<>();
            for (int n : write.attach) {
                Item item = entry.item(n);
                if (item != null && listed.contains(item.fileId)) confirmed.add(item);
            }
            if (sent) entry.late = true;
            else entry.synced = Math.max(entry.synced, write.seq);
            confirm(entry, confirmed);
            if (sent && entry.draft) { // sent while the person still wrote: what the task does not have goes on as a new draft
                boolean own = entry.textSeq > entry.synced;
                for (Item item : entry.unattached()) if (!DICTATION.equals(item.kind)) own = true;
                if (own) {
                    entry.files.removeIf((item) -> item.attached);
                    rehome(entry);
                    return false;
                }
                if (entry.unattached().isEmpty()) { remove(entry.id); return false; }
            }
            return sent || write.attach.isEmpty() || !confirmed.isEmpty();
        }
    }

    /** The task has these: the record says so first, then the phone's copies go. */
    private synchronized void confirm(Entry entry, List<Item> confirmed) throws IOException {
        for (Item item : confirmed) { item.attached = true; item.local = false; }
        save(entry);
        for (Item item : confirmed) file(entry.id, item).delete();
    }

    /** A PC that refuses a file id it does not hold (it went up through another PC, BubbleChat.unknownFile): the bytes go up
     *  again, once each – never a refused Send for that. False when none is left to try. */
    private synchronized boolean reupload(String id, Refused refused) throws IOException {
        if (!BubbleChat.unknownFile(refused.getMessage())) return false;
        Entry entry = get(id);
        if (entry == null) return false;
        boolean any = false;
        for (Item item : entry.unattached()) {
            if (!item.local || item.fileId == null || !reuploaded.add(entry.id + "/" + item.n)) continue;
            item.fileId = null;
            any = true;
        }
        if (any) save(entry);
        return any;
    }

    /** tasks.delete for a draft the PC still has as one (never a line that was sent meanwhile); the record goes after. */
    private void erase(Wire wire, Entry entry) throws Waiting, InterruptedException {
        try {
            if (view(wire, entry.taskId) != null) wire.call(BubbleChat.DELETE, BubbleChat.delete(entry.taskId));
        } catch (Refused refused) { /* the PC will not (or it is gone): nothing more to do */ }
        remove(entry.id);
    }

    private synchronized void stick(String id) { stuck.add(follow(id)); }

    private synchronized boolean stuck(String id) { return stuck.contains(id); }

    private static List<String[]> refs(List<Item> items) {
        List<String[]> out = new ArrayList<>();
        for (Item item : items) out.add(new String[] { item.fileId, item.name });
        return out;
    }

    // ------------------------------------------------------------------ the file lane

    /**
     * The files of the company's records not up yet, one after another (what is sent first): the dictation pieces of a draft,
     * every file of a record that goes out. Each file id is kept at once and `uploaded` runs (the text lane attaches it). True
     * when one waits: the next pass goes on with it, never from the first.
     */
    boolean upload(Wire wire, String place, Runnable uploaded) throws InterruptedException {
        List<Entry> records = all();
        records.sort((a, b) -> Boolean.compare(a.draft, b.draft));
        for (Entry entry : records) {
            if (entry.deleted || !"task".equals(entry.kind) || !fits(entry, place)) continue;
            for (Item item : entry.files) {
                if (item.fileId != null || !item.local || (entry.draft && (!DICTATION.equals(item.kind) || stuck(entry.id)))) continue;
                File file = file(entry.id, item);
                String fileId;
                try (InputStream in = new FileInputStream(file)) {
                    fileId = store(wire, in, file.length(), item.name, item.mime, entry.draft); // a draft's piece is private from storage (upd_), also before the next call attaches it
                } catch (FileNotFoundException gone) {
                    continue; // taken out or forgotten meanwhile
                } catch (Refused refused) {
                    refuse(entry.id, refused.getMessage());
                    if (uploaded != null) uploaded.run();
                    break;
                } catch (Waiting | IOException | RuntimeException waits) {
                    return true;
                }
                if (fileId == null) { refuse(entry.id, "Autark did not take “" + item.name + "”."); if (uploaded != null) uploaded.run(); break; }
                uploaded(entry.id, item.n, fileId);
                if (uploaded != null) uploaded.run();
            }
        }
        return false;
    }

    private synchronized void uploaded(String id, int n, String fileId) {
        Entry entry = get(id);
        Item item = entry == null ? null : entry.item(n);
        if (item == null) return;
        item.fileId = fileId;
        try { save(entry); } catch (IOException failed) { /* uploaded again next time */ }
    }

    private synchronized void refuse(String id, String why) {
        Entry entry = get(id);
        if (entry == null) return;
        if (entry.draft) { stick(id); return; }
        entry.refusal = why;
        try { save(entry); } catch (IOException failed) { /* refused again next time */ }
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

    /** store() for bytes in memory. */
    static String store(Wire wire, byte[] bytes, String name, String mime) throws Waiting, Refused, InterruptedException {
        try { return store(wire, new ByteArrayInputStream(bytes), bytes.length, name, mime); }
        catch (IOException never) { throw new IllegalStateException(never); }
    }

    // ------------------------------------------------------------------ the PC's line (a reopened bubble, Continue)

    /** The draft line `id` among the PC's drafts (tasks.list {status: ['draft']}), or null. */
    private static Map<?, ?> view(Wire wire, String id) throws Waiting, Refused, InterruptedException {
        for (Map<?, ?> view : BubbleChat.views(wire.call(BubbleChat.LIST, BubbleChat.draftList()))) if (id != null && id.equals(view.get("id"))) return view;
        return null;
    }

    /**
     * Reads the draft line `id` from the PC and joins it with the phone's record: the newer version (seq) wins, a file the PC has
     * and the phone does not shows as a REMOTE file. The phone has none yet: the record is made from the PC's. Null when neither
     * has it.
     */
    Entry reconcile(Wire wire, String place, String id, long now) throws Waiting, Refused, IOException, InterruptedException {
        Map<?, ?> view = view(wire, follow(id));
        synchronized (this) {
            Entry entry = get(id);
            if (view == null || (entry != null && (!entry.draft || entry.deleted))) return entry;
            Map<?, ?> meta = BubbleChat.draftMeta(view);
            long seq = meta != null && meta.get("seq") instanceof Number ? ((Number) meta.get("seq")).longValue() : 0;
            String words = view.get("notes") instanceof String ? (String) view.get("notes") : "";
            boolean fresh = entry == null;
            if (fresh) {
                entry = draft(follow(id), place, now);
                // a line written under another client id keeps it: the PC matches a write by both
                if (meta != null && meta.get("clientId") instanceof String) entry.clientId = (String) meta.get("clientId");
            }
            if (fresh || seq > entry.seq) {
                entry.text = words;
                entry.seq = entry.textSeq = entry.synced = seq;
            }
            entry.written = true;
            if (view.get("files") instanceof List) {
                for (Object one : (List<?>) view.get("files")) {
                    if (!(one instanceof Map)) continue;
                    Object fileId = ((Map<?, ?>) one).get("fileId");
                    if (!(fileId instanceof String) || has(entry, (String) fileId)) continue;
                    Object name = ((Map<?, ?>) one).get("name");
                    Object mime = ((Map<?, ?>) one).get("mime");
                    Item item = new Item(++entry.next, "a" + entry.next + ".bin", name instanceof String ? (String) name : "File",
                            mime instanceof String ? (String) mime : "application/octet-stream", REMOTE, 0);
                    item.fileId = (String) fileId;
                    item.attached = true;
                    item.local = false;
                    entry.files.add(item);
                }
            }
            entry.at = now;
            save(entry);
            return entry;
        }
    }

    private static boolean has(Entry entry, String fileId) {
        for (Item item : entry.files) if (fileId.equals(item.fileId)) return true;
        return false;
    }

    // ------------------------------------------------------------------ the disk

    private void save(Entry entry) throws IOException {
        List<Object> files = new ArrayList<>();
        for (Item item : entry.files) {
            Map<String, Object> one = Json.map("n", item.n, "stored", item.stored, "name", item.name, "mime", item.mime, "kind", item.kind, "ms", item.ms,
                    "attached", item.attached, "local", item.local);
            if (item.fileId != null) one.put("fileId", item.fileId);
            files.add(one);
        }
        Map<String, Object> json = Json.map("place", entry.place, "clientId", entry.clientId, "text", entry.text, "at", entry.at, "files", files,
                "draft", entry.draft, "deleted", entry.deleted, "written", entry.written, "late", entry.late, "tried", entry.tried, "open", entry.open, "caret", entry.caret,
                "seq", entry.seq, "textSeq", entry.textSeq, "synced", entry.synced, "next", entry.next);
        if (entry.taskId != null) json.put("taskId", entry.taskId);
        if (entry.body != null) json.put("body", entry.body);
        if (entry.device != null) json.put("device", entry.device);
        if (entry.recipient != null) json.put("recipient", entry.recipient);
        if (entry.refusal != null) json.put("refusal", entry.refusal);
        if (!"task".equals(entry.kind)) json.put("kind", entry.kind);
        if (entry.event != null) json.put("event", entry.event);
        if (entry.fields != null) json.put("fields", entry.fields);
        commit(new File(dir(entry.id), ENTRY), Json.write(json).getBytes(StandardCharsets.UTF_8));
    }

    /** `bytes` whole into `target` or not at all: written beside it, on the disk, then renamed over it in one step. */
    private static void commit(File target, byte[] bytes) throws IOException {
        File temp = new File(target.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(temp)) {
            out.write(bytes);
            out.getFD().sync();
        }
        Files.move(temp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    /** The record in `dir`, or null. A folder without one goes unless it holds bytes; an unreadable one stays where it is. */
    private static Entry load(File dir) {
        File state = new File(dir, ENTRY);
        if (!state.isFile()) {
            File[] left = dir.listFiles((file) -> file.getName().endsWith(".bin"));
            if (left != null && left.length == 0) {
                File[] rest = dir.listFiles();
                if (rest != null) for (File file : rest) file.delete();
                dir.delete();
            }
            return null;
        }
        try {
            Map<String, Object> json = Json.object(new String(Files.readAllBytes(state.toPath()), StandardCharsets.UTF_8));
            String kind = Json.str(json, "kind") == null ? "task" : Json.str(json, "kind");
            if (!"task".equals(kind) && !"log".equals(kind) && !"line".equals(kind)) return null;
            Entry entry = new Entry(dir.getName(), kind);
            entry.clientId = Json.str(json, "clientId");
            entry.taskId = Json.str(json, "taskId");
            if (entry.taskId != null && entry.id.startsWith("task_") && !entry.id.equals(entry.taskId)) entry.clientId = entry.taskId = entry.id; // a rehome cut off after its rename
            if (entry.clientId == null || entry.clientId.isEmpty()) return null;
            entry.place = Json.str(json, "place") == null ? "" : Json.str(json, "place");
            entry.text = Json.str(json, "text") == null ? "" : Json.str(json, "text");
            entry.body = Json.str(json, "body");
            entry.draft = Boolean.TRUE.equals(json.get("draft"));
            entry.deleted = Boolean.TRUE.equals(json.get("deleted"));
            entry.written = Boolean.TRUE.equals(json.get("written"));
            entry.late = Boolean.TRUE.equals(json.get("late"));
            entry.tried = Boolean.TRUE.equals(json.get("tried"));
            entry.open = Boolean.TRUE.equals(json.get("open"));
            entry.caret = (int) Math.max(-1, Math.min(Integer.MAX_VALUE, Json.num(json, "caret", -1)));
            entry.device = Json.str(json, "device");
            entry.recipient = Json.str(json, "recipient");
            entry.at = Json.num(json, "at", 0);
            entry.seq = Json.num(json, "seq", 0);
            entry.textSeq = Json.num(json, "textSeq", 0);
            entry.synced = Json.num(json, "synced", 0);
            entry.next = (int) Json.num(json, "next", 0);
            entry.event = Json.str(json, "event");
            entry.refusal = Json.str(json, "refusal");
            if (json.get("fields") instanceof Map) {
                @SuppressWarnings("unchecked") Map<String, Object> fields = (Map<String, Object>) json.get("fields");
                entry.fields = fields;
            }
            if ("log".equals(kind) && (entry.event == null || entry.fields == null)) return null;
            if ("line".equals(kind) && (entry.fields == null || (Json.str(entry.fields, "chat") == null && Json.str(entry.fields, "job") == null))) return null;
            if (json.get("files") instanceof List) {
                for (Object value : (List<?>) json.get("files")) {
                    if (!(value instanceof Map)) return null;
                    @SuppressWarnings("unchecked") Map<String, Object> one = (Map<String, Object>) value;
                    String stored = Json.str(one, "stored");
                    if (stored == null || !stored.matches("[ad]?[0-9]{1,6}(-[0-9]{1,9})?\\.bin")) return null;
                    Item item = new Item((int) Json.num(one, "n", entry.files.size() + 1), stored, String.valueOf(Json.str(one, "name")),
                            String.valueOf(Json.str(one, "mime")), Json.str(one, "kind") == null ? "file" : Json.str(one, "kind"), Json.num(one, "ms", 0));
                    item.fileId = Json.str(one, "fileId");
                    item.attached = Boolean.TRUE.equals(one.get("attached"));
                    item.local = !Boolean.FALSE.equals(one.get("local")) && new File(dir, stored).isFile();
                    entry.next = Math.max(entry.next, item.n);
                    if (item.local || item.fileId != null) entry.files.add(item); // else its bytes are gone and the PC never had them
                }
            }
            adopt(dir, entry);
            return entry;
        } catch (IOException | RuntimeException unreadable) {
            return null;
        }
    }

    /** A dictation piece written just before the process ended, which entry.json does not name yet. */
    private static void adopt(File dir, Entry entry) {
        if (!"task".equals(entry.kind)) return;
        String[] names = dir.list();
        if (names == null) return;
        int known = entry.next;
        java.util.Arrays.sort(names);
        for (String name : names) {
            Matcher piece = PIECE.matcher(name);
            if (!piece.matches() || Integer.parseInt(piece.group(1)) <= known) continue;
            int n = Integer.parseInt(piece.group(1));
            long ms = Long.parseLong(piece.group(2));
            entry.files.add(new Item(n, name, BubbleChat.dictationName(ms, entry.pieces() + 1), "audio/wav", DICTATION, ms));
            entry.next = Math.max(entry.next, n);
        }
    }

    // ------------------------------------------------------------------ the hotfix's draft.json

    /** The hotfix build (12.12.2026, 0.3.56) kept the draft as one file, draft.json: it is read once into a draft record for the
     *  company at `place` and removed. Null: none was there. */
    synchronized Entry migrate(String place, long now) {
        File file = new File(folder, "draft.json");
        new File(folder, "draft.json.tmp").delete();
        if (!file.isFile()) return null;
        Entry entry = null;
        try {
            Map<String, Object> json = Json.object(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
            String text = Json.str(json, "text");
            if (text != null && !text.isEmpty()) {
                entry = edit(newId(), place, text, (int) Math.max(-1, Math.min(Integer.MAX_VALUE, Json.num(json, "caret", -1))),
                        Json.str(json, "device"), Json.str(json, "recipient"), false, now);
            }
        } catch (IOException | RuntimeException unreadable) {
            return null; // a broken file stays for the next start; it is no draft
        }
        file.delete();
        return entry;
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
}
