// Owns: the bubble's durable outbox (Einfach-Runde 2 point 26, 30.11.2026; the shape of the iPhone's ShareInbox): what the
// person sent from the bubble and Autark has not taken yet, one folder per entry under the app's files – entry.json (the
// company's place it is for, the client id, the words, the files with their file ids once uploaded) and the files beside it (screenshots, photos,
// recordings, picked files, dictation nobody heard) – so neither a dead link nor Android ending the accessibility service
// loses it (20.11.2026: six recordings arrived after 14 hours on a dead socket; 29.11.2026: "nicht connected", the
// recording gone). deliver() sends one entry: every file up once in files.uploadChunk pieces (its file id kept in
// entry.json, so a later try uploads nothing twice), then one tasks.addLine with the entry's client id – Autark answers a
// repeat with the first to-dos (runtime/tasks/line.ts, tasks/quick.ts byClientId), so a resend after a lost answer makes
// nothing twice – and `from: "phone"` (BubbleChat.addLine; rebuild tasks P7: the task's origin). A line
// written into the use bubble (putLine) goes the same way but as one phoneUse.line for the exact run that held the phone when it
// was written (fields {job}; BubbleChat.holdLine). What the person wrote into an opened row of the quick area (kind "chat", fields
// {chat, name, task?}; BubbleNow.to) goes as one messages.send into that chat – a to-do's room is asked for first (chats.thread
// makes it) –, with files, the same client id and the same retries as a task. round()
// is the one send loop's round: oldest first, one at a time, the first that waits ends it; the bubble runs it again
// after Again.againIn(tries, Again.SEND) and whenever a link stands (TodoButton.sendOutbox).
// The draft – written, not sent yet – lives here too (12.12.2026: a 16-minute dictation lived only in memory and died with the
// app three times): one file, draft.json, beside the entries (keepDraft/draft/dropDraft; BubbleDraft writes it as it changes),
// written whole through the same temp-file-and-rename as entry.json; a Forget drops it with the entries. With the words stands what
// the line last agreed on with the PC's (DraftSync.state): one write, so neither is ever newer than the other.
// A file the shared line already has on the PC goes with its id and no upload (Part.fileId); when the PC no longer has it, what
// stands here goes up again once. An entry Autark refuses gives its recordings back to the folder they came from (19.12.2026:
// they were deleted with it).
// From the locked phone (23.12.2026, BubbleLock) an entry is marked in its fields: NOTE puts the note in front of its words as it goes
// out, ASK has the PC read them first (calls.said `locked`), and one it holds – or any in BubbleLock.KEEP – gets WAIT: no round takes
// it, it is no entry on its way (has), and only the owner's tap on the unlocked phone sends it (release: by him then, so without the
// note) or deletes it. An entry never goes unread because the PC did not answer: it stays for the next round.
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
        /** The PC's error code, or null. */
        final String code;
        Refused(String why) { this(why, null); }
        Refused(String why, String code) { super(why); this.code = code; }
    }

    /** A refusal that sending again cannot change (an error code of the PC's WorkforceError); any other waits. */
    static boolean forGood(String code) { return "bad_request".equals(code) || "forbidden".equals(code); }

    /** forGood for a call: `not_found` is final, too, for phoneUse.line (that run no longer holds this phone), for the shared
     *  line (a PC from before it) and for a line into a chat or a to-do that is gone – only there. */
    static boolean forGood(String method, String code) {
        boolean known = BubbleChat.HOLD_LINE.equals(method) || "tasks.draft".equals(method) || "tasks.saveDraft".equals(method)
                || "messages.send".equals(method) || "chats.thread".equals(method) || SAID.equals(method);
        return forGood(code) || (known && "not_found".equals(code));
    }

    /** What goes into an entry: a file's name for the agent, its type, and its bytes, a file of the app's to move in, or (also)
     *  the id it has on the PC already. */
    static final class Part {
        final String name;
        final String mime;
        final byte[] bytes;
        final File file;
        final String fileId;
        Part(String name, String mime, byte[] bytes) { this.name = name; this.mime = mime; this.bytes = bytes; this.file = null; this.fileId = null; }
        Part(String name, String mime, File file) { this(name, mime, file, null); }
        Part(String name, String mime, File file, String fileId) { this.name = name; this.mime = mime; this.bytes = null; this.file = file; this.fileId = fileId; }
    }

    /** One file of an entry: its name in the entry's folder (null: it is on the PC only), its name for the agent, its type, its
     *  file id once uploaded, and where it was moved in from (or null). */
    static final class Item {
        final String stored;
        final String name;
        final String mime;
        final String from;
        volatile String fileId;
        /** This try uploaded it: its id is not the reason for a refusal. */
        private boolean fresh;
        Item(String stored, String name, String mime, String fileId, String from) { this.stored = stored; this.name = name; this.mime = mime; this.fileId = fileId; this.from = from; }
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
        final String text;
        final long at;
        final List<Item> files;
        Entry(String id, String place, String clientId, String text, long at, List<Item> files) {
            this(id, place, clientId, text, at, files, "task", null, null);
        }
        Entry(String id, String place, String clientId, String text, long at, List<Item> files, String kind, String event, Map<String, Object> fields) {
            this.id = id; this.place = place; this.clientId = clientId; this.text = text; this.at = at; this.files = files;
            this.kind = kind; this.event = event; this.fields = fields;
        }

        /** The small line above a waiting entry: whom it is for, when he said so, and how much goes along. */
        String title() {
            String to = fields == null ? null : Json.str(fields, "name");
            return (to == null ? "Not sent" : "Not sent · to " + to) + (files.isEmpty() ? "" : files.size() == 1 ? " · 1 file" : " · " + files.size() + " files");
        }

        /** It waits for the owner's own tap. */
        boolean waits() { return is(WAIT); }

        private boolean is(String mark) { return fields != null && Boolean.TRUE.equals(fields.get(mark)); }

        /** The person wrote it in the panel: refused, its words come back there. */
        boolean written() { return "task".equals(kind) || "chat".equals(kind); }
    }

    /** The marks of an entry from the locked phone (see the header). */
    static final String NOTE = "note", ASK = "ask", WAIT = "wait";
    /** The marks of what is written, recorded or photographed in the bubble now (`choice`: BubbleLock); null: nothing may go. */
    static List<String> marks(String choice, boolean locked) {
        if (!BubbleLock.shows(choice, locked)) return null;
        List<String> out = new ArrayList<>();
        if (BubbleLock.keeps(choice, locked)) out.add(WAIT);
        if (BubbleLock.noted(choice, locked)) { out.add(NOTE); out.add(ASK); }
        return out;
    }

    /** The marks of words whose take still ran at the tap on Send: what held at the tap holds, and what came since (the phone locked) too. */
    static List<String> stricter(List<String> then, List<String> now) {
        if (then == null || now == null) return null;
        List<String> out = new ArrayList<>(then);
        for (String mark : now) if (!out.contains(mark)) out.add(mark);
        return out;
    }

    private static final String SAID = "calls.said";
    /** calls.said takes 20,000 characters; longer words from a locked phone wait unread. */
    private static final int SAID_MAX = 19_900;

    /** What a round did: the entries Autark took (with tasks.addLine's answer), those it refused (with why), those it would not
     *  take from a locked phone, whether one waits for the next round. */
    static final class Round {
        final List<Entry> sent = new ArrayList<>();
        final List<Object> results = new ArrayList<>();
        final List<Entry> refused = new ArrayList<>();
        final List<String> why = new ArrayList<>();
        final List<Entry> held = new ArrayList<>();
        boolean waiting;
    }

    private static final String ENTRY = "entry.json";
    private final File folder;
    // A worker can still hold a draft snapshot from before Send. Do not write its picks back.
    private final java.util.Set<String> claimed = new java.util.HashSet<>();

    Outbox(File folder) { this.folder = folder; }

    /** The folder under the app's files the bubble's outbox lives in (TodoButton; a Forget with no bubble running, UseService). */
    static final String FOLDER = "bubble-outbox";

    synchronized Entry put(String place, String text, List<Part> parts, long now) throws IOException { return put(place, text, parts, now, null); }

    /** Puts an entry for the company at `place`: its files first, entry.json last (an entry never names a file that is not there yet).
     *  `chat`: the chat it goes into (BubbleNow.to), also with `spoken` (BubbleChat.spokenAt) – without a chat, or null: it is a task, with `slotAt` when its time was said. */
    synchronized Entry put(String place, String text, List<Part> parts, long now, Map<String, Object> chat) throws IOException {
        String id = "e" + now + "-" + UUID.randomUUID().toString().substring(0, 8);
        File dir = new File(folder, id);
        if (!dir.mkdirs()) throw new IOException("no outbox folder");
        List<Item> files = new ArrayList<>();
        List<File[]> moved = new ArrayList<>(); // {from, to}: a put that fails moves them back, the draft keeps its files
        try {
            for (Part part : parts) {
                if (part.bytes == null && part.file == null) { files.add(new Item(null, part.name, part.mime, part.fileId, null)); continue; }
                String stored = files.size() + ".bin";
                File target = new File(dir, stored);
                if (part.bytes != null) write(target, part.bytes);
                else if (picked(part.file)) {
                    // Until entry.json commits, even a process kill must leave the draft's one copy intact.
                    try { Files.createLink(target.toPath(), part.file.toPath()); }
                    catch (IOException | UnsupportedOperationException unsupported) { Files.copy(part.file.toPath(), target.toPath()); }
                }
                else if (part.file.renameTo(target)) moved.add(new File[] { part.file, target });
                else Files.copy(part.file.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING);
                files.add(new Item(stored, part.name, part.mime, part.fileId, part.file == null ? null : part.file.getPath()));
            }
            Entry entry = new Entry(id, place == null ? "" : place, UUID.randomUUID().toString(), text == null ? "" : text, now, files,
                    forChat(chat) ? "chat" : "task", null, chat == null ? null : new java.util.LinkedHashMap<>(chat)); // its marks are its own
            save(entry);
            claim(entry);
            for (Part part : parts) if (part.file != null) part.file.delete(); // a copied one; a moved one is gone already
            return entry;
        } catch (IOException | RuntimeException error) {
            for (File[] move : moved) move[1].renameTo(move[0]);
            delete(dir);
            throw error;
        }
    }

    private static boolean forChat(Map<String, Object> fields) { return fields != null && fields.get("chat") != null; }

    synchronized List<Entry> putAll(String place, String text, List<Part> parts, long now) throws IOException { return putAll(place, text, parts, now, null); }

    /** put() for any number of files: Autark takes BubbleChat.FILES_MAX with one line, so more (hours of sound nobody heard)
     *  go in entries of their own right behind it, each saying where it belongs. All of them stand, or none. */
    synchronized List<Entry> putAll(String place, String text, List<Part> parts, long now, Map<String, Object> chat) throws IOException {
        List<Entry> out = new ArrayList<>();
        int from = 0;
        try {
            do {
                int to = Math.min(parts.size(), from + BubbleChat.FILES_MAX);
                out.add(put(place, out.isEmpty() ? text : forChat(chat) ? BubbleChat.MORE_HERE : BubbleChat.MORE, parts.subList(from, to), now + out.size(), chat));
                from = to;
            } while (from < parts.size());
            // Clear the old draft before a round can deliver and remove the last proof of ownership.
            if (parts.stream().anyMatch(part -> part.file != null && picked(part.file))) draft();
            return out;
        } catch (IOException | RuntimeException error) {
            int part = 0;
            for (Entry entry : out) { // the draft gets its files back
                for (Item item : entry.files) {
                    File back = parts.get(part++).file;
                    if (back != null) claimed.remove(back.getPath());
                    if (back != null) Files.move(new File(new File(folder, entry.id), item.stored).toPath(), back.toPath(), StandardCopyOption.REPLACE_EXISTING);
                }
                remove(entry);
            }
            throw error;
        }
    }

    /** The use bubble's line for the run `job` that held the phone: kept and sent again like a task, but it goes as one
     *  phoneUse.line (never a task). */
    synchronized Entry putLine(String place, String job, String words, long now) throws IOException {
        return putPlain(place, "line", words, now, null, Json.map("job", job));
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
            Entry entry = new Entry(id, place == null ? "" : place, UUID.randomUUID().toString(), text, at,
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
        File[] dirs = folder.listFiles(File::isDirectory);
        if (dirs == null) return out;
        for (File dir : dirs) {
            Entry entry = read(dir);
            if (entry == null) delete(dir); else out.add(entry);
        }
        out.sort((a, b) -> a.at != b.at ? Long.compare(a.at, b.at) : a.id.compareTo(b.id));
        return out;
    }

    /** Whether no entry waits (the draft beside them is no entry). */
    synchronized boolean isEmpty() {
        File[] dirs = folder.listFiles(File::isDirectory);
        return dirs == null || dirs.length == 0;
    }

    synchronized int size() { return entries().size(); }

    /** The entries for the company at `place` that wait for the owner's tap, oldest first. */
    synchronized List<Entry> waiting(String place) {
        List<Entry> out = new ArrayList<>();
        if (!isEmpty()) for (Entry entry : entries()) if (entry.waits() && entry.place.equals(place)) out.add(entry);
        return out;
    }

    /** The owner sends it himself: it goes with the next round, as any entry. */
    synchronized void release(Entry entry) throws IOException {
        for (String mark : new String[] { WAIT, NOTE, ASK }) if (entry.fields != null) entry.fields.remove(mark);
        if (entry.fields != null) entry.fields.remove("rejected");
        save(entry);
    }

    /** Whether an entry for the company at `place` is on its way (the dot's clock, the next round). */
    synchronized boolean has(String place) {
        if (isEmpty()) return false;
        for (Entry entry : entries()) if (entry.place.equals(place) && !entry.waits()) return true;
        return false;
    }

    /** Autark took the entry (or refused it for good): its folder goes. */
    synchronized void remove(Entry entry) { delete(new File(folder, entry.id)); }

    /** task_7h78g0xj: the phone forgot the company at `place` – its entries go unsent, so none reaches a company paired later
     *  on the same local origin (Forget's words say so before). */
    synchronized void forget(String place) {
        dropDraft();
        File[] picks = folder.listFiles(file -> pickName(file.getName()));
        if (picks != null) for (File file : picks) file.delete();
        if (place == null) return;
        for (Entry entry : entries()) if (entry.place.equals(place)) remove(entry);
    }

    /** One round (a worker thread) over the link of the company at `place`: its entries oldest first, one at a time, until the
     *  first that waits; another company's entries wait for its link. */
    Round round(Wire wire, String place) throws InterruptedException {
        Round round = new Round();
        for (Entry entry : entries()) {
            if (!entry.place.equals(place) || entry.waits()) continue;
            try {
                if (holds(entry, wire)) { round.held.add(entry); continue; }
                Object result = deliver(entry, wire);
                remove(entry);
                round.sent.add(entry);
                round.results.add(result);
            } catch (Refused refused) {
                // A permanent refusal must not destroy a picked file or put it into a different chat.
                // Keep the entire entry for the existing Send/Delete buttons, without automatic retries.
                if (entry.files.stream().anyMatch(item -> item.from != null && picked(new File(item.from)))) {
                    try {
                        Map<String, Object> fields = new java.util.LinkedHashMap<>();
                        if (entry.fields != null) fields.putAll(entry.fields);
                        fields.put(WAIT, true);
                        fields.put("rejected", true);
                        Entry held = new Entry(entry.id, entry.place, entry.clientId, entry.text, entry.at, entry.files, entry.kind, entry.event, fields);
                        synchronized (this) { save(held); }
                        round.held.add(held);
                    } catch (IOException failed) { round.waiting = true; break; }
                    continue;
                }
                giveBack(entry);
                remove(entry);
                round.refused.add(entry);
                round.why.add(refused.getMessage());
            } catch (Waiting | IOException | RuntimeException waits) {
                round.waiting = true;
                break;
            }
        }
        return round;
    }

    /** Whether an entry from the locked phone waits from now on: the PC did not read its words as something to send (checked), or could not
     *  be asked about all of it – sound without words, a text in a file, a PC that does not know the question. A photo alone goes. Sending is the same as saying the end word, so that is said to it. */
    private boolean holds(Entry entry, Wire wire) throws Waiting, IOException, InterruptedException {
        if (!entry.is(ASK)) return false;
        String words = entry.text.trim();
        boolean hold = words.length() > SAID_MAX || unread(entry);
        if (!hold && !words.isEmpty()) {
            try { hold = !checked(wire.call(SAID, Json.map("words", words + "\n" + SpokenTurn.END_WORD, "final", true, "places", true, "locked", true)), words); }
            catch (Refused older) { hold = true; } // it cannot say what is risky
        }
        synchronized (this) {
            entry.fields.remove(ASK);
            if (hold) entry.fields.put(WAIT, true);
            save(entry);
        }
        return hold;
    }

    /** Whether the PC read these very words as something to send and found nothing in them. All else is no yes: "Call Thomas", which it
     *  reads as a call and never looks at for a risk, a question back, a part of the words, an answer nobody knows. */
    private static boolean checked(Object said, String words) {
        if (!(said instanceof Map)) return false;
        Map<?, ?> read = (Map<?, ?>) said;
        return "send".equals(read.get("kind")) && !SpokenRead.holds(read) && read.get("text") instanceof String && letters((String) read.get("text")).equals(letters(words));
    }

    private static String letters(String text) {
        StringBuilder out = new StringBuilder();
        text.toLowerCase(java.util.Locale.ROOT).codePoints().filter(Character::isLetterOrDigit).forEach(out::appendCodePoint);
        return out.toString();
    }

    /** Whether it brings something its words do not have: a recording or a video nobody heard, a text too long for a line. */
    private static boolean unread(Entry entry) {
        List<Object> heard = new ArrayList<>();
        Object spoken = entry.fields.get("spoken");
        if (spoken instanceof List) for (Object one : (List<?>) spoken) if (one instanceof Map) heard.add(((Map<?, ?>) one).get("name"));
        for (Item item : entry.files) {
            boolean sound = item.mime != null && (item.mime.startsWith("audio/") || item.mime.startsWith("video/"));
            if (sound && !heard.contains(item.name) || BubbleChat.WHOLE.equals(item.name)) return true;
        }
        return false;
    }

    /** The words as they go out: with the note in front when they come from the locked phone. */
    private static String words(Entry entry) { return BubbleLock.body(entry.text, entry.is(NOTE), !"chat".equals(entry.kind)); }

    /** The places of the spoken words (BubbleChat.spokenAt) in `now` instead of in `before`; one that is not there whole goes. */
    static Object moved(Object spoken, String before, String now) {
        if (before.equals(now) || !(spoken instanceof List)) return spoken;
        List<Object> out = new ArrayList<>();
        for (Object one : (List<?>) spoken) {
            if (!(one instanceof Map)) continue;
            Map<?, ?> place = (Map<?, ?>) one;
            if (!(place.get("start") instanceof Number) || !(place.get("end") instanceof Number)) continue;
            int from = ((Number) place.get("start")).intValue(), to = ((Number) place.get("end")).intValue();
            if (from < 0 || to < from || to > before.length()) continue;
            Map<String, Object> there = BubbleChat.spokenAt(now, before.substring(from, to), String.valueOf(place.get("name")));
            if (there != null) out.add(there);
        }
        return out.isEmpty() ? null : out;
    }

    /** A refused entry's recordings back where the draft keeps its own (BubbleSound), so they come back with its words. */
    private synchronized void giveBack(Entry entry) {
        for (Item item : entry.files) {
            if (item.stored == null || item.from == null) continue;
            File to = new File(item.from), home = to.getParentFile();
            if (home == null || !BubbleSound.FOLDER.equals(home.getName()) || to.exists()) continue;
            if (home.isDirectory() || home.mkdirs()) new File(new File(folder, entry.id), item.stored).renameTo(to);
        }
    }

    /** One entry to Autark: every file up once (its id kept), then one tasks.addLine with the entry's client id, from the
     *  phone; its answer. Refused with files whose ids were from before: once more without trusting those. */
    Object deliver(Entry entry, Wire wire) throws Waiting, Refused, IOException, InterruptedException {
        if ("line".equals(entry.kind)) {
            String job = Json.str(entry.fields, "job");
            if (job == null) throw new Refused("This line is from an older app."); // an entry of an app before 0.3.49 (chat only)
            return wire.call(BubbleChat.HOLD_LINE, BubbleChat.holdLine(job, entry.text, entry.clientId));
        }
        if ("log".equals(entry.kind)) {
            return wire.call("phone.log", Json.map("id", entry.clientId, "at", java.time.Instant.ofEpochMilli(entry.at).toString(), "event", entry.event, "fields", entry.fields));
        }
        if ("chat".equals(entry.kind)) return toChat(entry, wire);
        String text = words(entry);
        Object result, spoken = entry.fields == null ? null : moved(entry.fields.get("spoken"), entry.text, text), at = entry.fields == null ? null : entry.fields.get("slotAt");
        try { result = wire.call("tasks.addLine", BubbleChat.addLine(text, entry.clientId, attachments(entry, wire), spoken, at)); }
        catch (Refused refused) { // files of before, or an older Autark that takes no spoken words (before 2.1.114) or no time with a task: its words arrive either way
            if (!staleFiles(refused, entry) && !((spoken != null || at != null) && "bad_request".equals(refused.code))) throw refused;
            result = wire.call("tasks.addLine", BubbleChat.addLine(text, entry.clientId, attachments(entry, wire)));
        }
        if (BubbleChat.allFailed(result)) throw new Refused("Autark could not add the task.");
        return result;
    }

    /** The person's line into the chat of an opened row, or into a to-do's room (made here when the to-do has none yet). */
    private Object toChat(Entry entry, Wire wire) throws Waiting, Refused, IOException, InterruptedException {
        String chat = Json.str(entry.fields, "chat"), text = words(entry);
        Object spoken = moved(entry.fields.get("spoken"), entry.text, text);
        if (Boolean.TRUE.equals(entry.fields.get("task"))) wire.call("chats.thread", Json.map("taskId", chat));
        try { return wire.call("messages.send", BubbleChat.chatLine(chat, text, entry.clientId, attachments(entry, wire), spoken)); }
        catch (Refused refused) {
            if (!staleFiles(refused, entry)) throw refused;
            return wire.call("messages.send", BubbleChat.chatLine(chat, text, entry.clientId, attachments(entry, wire), spoken));
        }
    }

    /** The refusal may come from file ids of before this try: they are renewed, so the call is worth one more. */
    private boolean staleFiles(Refused refused, Entry entry) throws IOException {
        return ("bad_request".equals(refused.code) || "not_found".equals(refused.code)) && renew(entry);
    }

    /** Ids from before this try count no more: what stands here goes up again, what stood only on the PC is gone. False when there was none. */
    private synchronized boolean renew(Entry entry) throws IOException {
        boolean any = false;
        for (Item item : new ArrayList<>(entry.files)) {
            if (item.fileId == null || item.fresh) continue;
            any = true;
            if (item.stored == null) entry.files.remove(item); else item.fileId = null;
        }
        if (any) save(entry);
        return any;
    }

    private List<String[]> attachments(Entry entry, Wire wire) throws Waiting, Refused, IOException, InterruptedException {
        List<String[]> attachments = new ArrayList<>();
        for (Item item : entry.files) {
            if (item.fileId == null) {
                File file = new File(new File(folder, entry.id), item.stored);
                String fileId;
                try (InputStream in = new FileInputStream(file)) {
                    fileId = store((method, piece) -> {
                        if ("chat".equals(entry.kind)) piece.put("conversationId", Json.str(entry.fields, "chat"));
                        return wire.call(method, piece);
                    }, in, file.length(), item.name, item.mime);
                }
                if (fileId == null) throw new Refused("Autark did not take “" + item.name + "”.");
                item.fileId = fileId;
                item.fresh = true;
                synchronized (this) { save(entry); }
            }
            attachments.add(new String[] { item.fileId, item.name });
        }
        return attachments;
    }

    /** One file up in files.uploadChunk pieces of TodoPost.CHUNK (never whole in memory); its file id from the final answer's FileRef, or null. */
    static String store(Wire wire, InputStream in, long size, String name, String mime) throws Waiting, Refused, IOException, InterruptedException {
        int count = TodoPost.chunks(size);
        String uploadId = TodoPost.uploadId();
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
            Map<String, Object> one = Json.map("name", item.name, "mime", item.mime);
            if (item.stored != null) one.put("stored", item.stored);
            if (item.from != null) one.put("from", item.from);
            if (item.fileId != null) one.put("fileId", item.fileId);
            files.add(one);
        }
        File dir = new File(folder, entry.id);
        File temp = new File(dir, ENTRY + ".tmp");
        Map<String, Object> json = Json.map("place", entry.place, "clientId", entry.clientId, "text", entry.text, "at", entry.at, "files", files);
        if (!"task".equals(entry.kind)) {
            json.put("kind", entry.kind); json.put("fields", entry.fields);
            if (entry.event != null) json.put("event", entry.event);
        } else if (entry.fields != null) json.put("fields", entry.fields);
        commit(temp, new File(dir, ENTRY), Json.write(json).getBytes(StandardCharsets.UTF_8));
    }

    /** `bytes` whole into `target` or not at all: written to `temp`, then renamed over it in one step. */
    private static void commit(File temp, File target, byte[] bytes) throws IOException {
        write(temp, bytes);
        Files.move(temp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    // ------------------------------------------------------------------ the draft: written, not sent yet

    /** The bubble's draft: its words, the caret, the company's link (its device id, may be null), the call recipient the
     *  draft keeps (BubbleTarget: a draft keeps its recipient; may be null) and its agreement with the PC's line (DraftSync.state; may be null). */
    static final class Draft {
        final String text;
        final int caret;
        final String device;
        final String recipient;
        final Map<String, Object> sync;
        Draft(String text, int caret, String device, String recipient, Map<String, Object> sync) {
            this.text = text == null ? "" : text; this.caret = caret; this.device = device; this.recipient = recipient; this.sync = sync;
        }
    }

    static final String DRAFT = "draft.json";

    /** Adopt the picker's cache copy, never the original, in one rename. Only the generated basename
     *  is kept in draft.json, never an address supplied by a picker or a PC. */
    File pick(File cached) throws IOException {
        if (!folder.isDirectory() && !folder.mkdirs() && !folder.isDirectory()) throw new IOException("no outbox folder");
        File file = new File(folder, "pick-" + UUID.randomUUID() + ".bin");
        if (!cached.renameTo(file)) throw new IOException("cannot keep attachment");
        return file;
    }

    private static boolean pickName(String name) { return name != null && name.matches("pick-[0-9a-f-]{36}\\.bin"); }

    private boolean picked(File file) { return folder.equals(file.getParentFile()) && pickName(file.getName()); }

    /** Restore only this store's own complete files. A file already moved to a queued Send is not a second draft. */
    synchronized File picked(String name, long size) {
        if (!pickName(name)) return null;
        File file = new File(folder, name);
        if (claimed.contains(file.getPath())) return null;
        return file.isFile() && file.length() == size ? file : null;
    }

    /** The draft on the disk now, whole (temp file and rename); one without words and agreement removes it. */
    synchronized void keepDraft(Draft draft) throws IOException {
        draft = withoutSent(draft);
        if (draft == null || (draft.text.isEmpty() && draft.sync == null)) { dropDraft(); return; }
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("no outbox folder");
        Map<String, Object> json = Json.map("text", draft.text, "caret", draft.caret);
        if (draft.device != null) json.put("device", draft.device);
        if (draft.recipient != null) json.put("recipient", draft.recipient);
        if (draft.sync != null) json.put("sync", draft.sync);
        commit(new File(folder, DRAFT + ".tmp"), new File(folder, DRAFT), Json.write(json).getBytes(StandardCharsets.UTF_8));
    }

    /** Only an entry with its own complete copy can claim a generated path inside this store. */
    private void claim(Entry entry) {
        for (Item item : entry.files) {
            if (item.from != null && item.stored != null && picked(new File(item.from))) claimed.add(item.from);
        }
    }

    /** The entry owns the words too, even if the process died between its rename and unlinking
     *  the source. Keep other parked picks and the sync base (the PC must still learn the clear). */
    private Draft withoutSent(Draft draft) {
        if (draft == null || draft.sync == null || claimed.isEmpty() || !(draft.sync.get("picks") instanceof List)) return draft;
        List<Object> left = new ArrayList<>();
        boolean sent = false;
        for (Object value : (List<?>) draft.sync.get("picks")) {
            Object name = value instanceof Map ? ((Map<?, ?>) value).get("file") : null;
            if (name instanceof String && pickName((String) name)) {
                File file = new File(folder, (String) name);
                if (claimed.contains(file.getPath())) {
                    sent = true;
                    file.delete();
                    continue;
                }
            }
            left.add(value);
        }
        if (!sent) return draft;
        Map<String, Object> sync = new java.util.LinkedHashMap<>(draft.sync);
        sync.remove("up");
        sync.remove("here");
        if (left.isEmpty()) sync.remove("picks"); else sync.put("picks", left);
        return new Draft("", -1, null, null, sync);
    }

    /** The draft kept on the disk, or null (none, or unreadable). */
    synchronized Draft draft() {
        File file = new File(folder, DRAFT);
        if (!file.isFile()) return null;
        try {
            Map<String, Object> json = Json.object(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
            String text = Json.str(json, "text");
            @SuppressWarnings("unchecked") Map<String, Object> sync = json.get("sync") instanceof Map ? (Map<String, Object>) json.get("sync") : null;
            if (text == null || (text.isEmpty() && sync == null)) return null;
            Draft before = new Draft(text, (int) Math.max(-1, Math.min(Integer.MAX_VALUE, Json.num(json, "caret", -1))), Json.str(json, "device"), Json.str(json, "recipient"), sync);
            if (sync == null || !sync.containsKey("picks")) return before;
            for (Entry entry : entries()) claim(entry);
            Draft now = withoutSent(before);
            if (now != before) {
                try { keepDraft(now); } catch (IOException failed) { /* still never restore the queued copy */ }
            }
            return now;
        } catch (IOException | RuntimeException unreadable) {
            return null;
        }
    }

    /** The draft went out or was cleared: its file goes. */
    synchronized void dropDraft() {
        new File(folder, DRAFT).delete();
        new File(folder, DRAFT + ".tmp").delete();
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
                    String stored = Json.str(one, "stored"), fileId = Json.str(one, "fileId");
                    if (stored == null ? fileId == null : !stored.matches("[0-9]{1,3}\\.bin") || !new File(dir, stored).isFile()) return null;
                    files.add(new Item(stored, String.valueOf(Json.str(one, "name")), String.valueOf(Json.str(one, "mime")), fileId, Json.str(one, "from")));
                }
            }
            String text = Json.str(json, "text");
            String place = Json.str(json, "place");
            String kind = Json.str(json, "kind");
            if (kind != null && !"task".equals(kind) && !"log".equals(kind) && !"line".equals(kind) && !"chat".equals(kind)) return null;
            @SuppressWarnings("unchecked") Map<String, Object> fields = json.get("fields") instanceof Map ? (Map<String, Object>) json.get("fields") : null;
            if ("log".equals(kind) && (Json.str(json, "event") == null || fields == null)) return null;
            if ("line".equals(kind) && (fields == null || (Json.str(fields, "chat") == null && Json.str(fields, "job") == null))) return null;
            if ("chat".equals(kind) && (fields == null || Json.str(fields, "chat") == null)) return null;
            return new Entry(dir.getName(), place == null ? "" : place, clientId, text == null ? "" : text, Json.num(json, "at", 0), files,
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
