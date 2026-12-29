// Owns: one line the person is putting together in the bubble (TodoButton) – its screenshots (JPEG bytes, at most MAX,
// each with the file id once a call's line took it), the client id of the call's line (a Send's entry in the Outbox has
// its own, made once and the same on every retry until Autark took it – Einfach-Runde 2 point 26; it becomes the task's
// own client id – tasks.addLine keeps line n under `<id>:n` – so a resend answers the first task, never a second one –
// rebuild tasks P7) and the upload frames. Since the attach menu (owner 24.11.2026, task_r0y9wcex: "Foto
// aufnehmen … Ton aufnehmen und das direkt mitschicken, also nicht transkribieren … Dateien vom Handy anhängen") also its
// files – a photo from the camera app, an audio recording sent as audio (never heard by a recognizer) and files from the
// phone's picker – each a file in the app's private storage (Outbox; recordings: BubbleSound) with its name for the agent; they go up in
// files.uploadChunk pieces of CHUNK bytes (a whole file never sits in memory or in one socket frame). A recording or file of the
// old line shared with the Tasks page that this phone does not have is an Item without a path (onPc, DraftHandover): its id goes along.
// Pure, so a host test pins it.
// Never: Android classes, or the person's text (that goes only in BubbleChat's tasks.addLine frame).
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.FutureTask;

final class TodoPost {
    static final int MAX = 6;
    /** Files besides the screenshots: at most this many, each at most FILE_MAX_BYTES, together at most FILES_MAX_BYTES. */
    static final int FILES_MAX = 8;
    static final long FILE_MAX_BYTES = 50L * 1024 * 1024;
    static final long FILES_MAX_BYTES = 100L * 1024 * 1024;
    /** One files.uploadChunk piece (the PC takes up to 4 MB; one minute of dictation WAV, 1.9 MB, is one frame today). */
    static final int CHUNK = 1024 * 1024;
    /** Why attach refused a file. */
    static final String TOO_MANY = "too many", TOO_BIG = "too big", TOO_MUCH = "too much";

    /** One screenshot: its JPEG, and its file id on the PC once uploaded. */
    static final class Shot {
        final byte[] jpeg;
        volatile String fileId;
        Shot(byte[] jpeg) { this.jpeg = jpeg; }
    }

    /** One Send, including its final dictation. A failed capture is never a request to omit it. */
    static final class Page {
        final FutureTask<Shot> capture;
        private Page(FutureTask<Shot> capture) { this.capture = capture; }
        static Page required(FutureTask<Shot> capture) { return new Page(java.util.Objects.requireNonNull(capture)); }
        /** Another person reads there: no picture of the screen of its own accord. */
        static Page none() { return new Page(null); }
        boolean omitted() { return capture == null; }
        void cancel() { if (!omitted()) capture.cancel(true); }
    }

    /** Offer the action for this draft. Only an explicit tap creates an omitted Page, never the offer itself. */
    private boolean missingPage;
    boolean missingPage() { return missingPage; }
    void missingPage(boolean missing) { missingPage = missing; }
    Page withoutScreenshot() { return missingPage ? new Page(null) : null; }

    /** One file of the line: what it is, where the phone keeps it (empty: on the PC only), its name for the agent, its type and size;
     *  its file on the PC {fileId, name …} once the PC has it, or null. */
    static final class Item {
        static final String PHOTO = "photo", AUDIO = "audio", FILE = "file";
        final String kind;
        final String path;
        final String name;
        final String mime;
        final long bytes;
        /** An audio recording's length (ms), else 0. */
        final long durationMs;
        /** A local pick is for this chat only (empty: a new task; null: not a pick). */
        final String pickChat;
        final String pickRef, pickPublished;
        final boolean pickTask;
        final String pickTitle;
        // Only a camera opened during this lock session can contribute a shot on the lock screen.
        // Never serialized: even that shot becomes private on restart.
        final Object lockSession;

        boolean fits(BubbleNow.Row row, boolean locked, Object session) {
            return pickChat == null || fits(row == null ? "" : row.id, row != null && row.task, locked, session)
                    && java.util.Objects.equals(pickRef, row == null ? null : row.chatRef)
                    && java.util.Objects.equals(pickPublished, row == null ? null : row.roomPublished);
        }

        boolean fits(String chat, boolean task, boolean locked, Object session) {
            return pickChat == null || pickChat.equals(chat) && pickTask == task
                    && (!locked || chat.isEmpty() && lockSession != null && lockSession == session);
        }
        volatile Map<String, Object> pc;
        Item(String kind, String path, String name, String mime, long bytes, long durationMs) {
            this(kind, path, name, mime, bytes, durationMs, null);
        }
        Item(String kind, String path, String name, String mime, long bytes, long durationMs, String pickChat) {
            this(kind, path, name, mime, bytes, durationMs, pickChat, false, "", null);
        }
        Item(String kind, String path, String name, String mime, long bytes, long durationMs,
             String pickChat, boolean pickTask, String pickTitle, Object lockSession) {
            this(kind, path, name, mime, bytes, durationMs, pickChat, pickTask, pickTitle, lockSession, null);
        }
        Item(String kind, String path, String name, String mime, long bytes, long durationMs,
             String pickChat, boolean pickTask, String pickTitle, Object lockSession, String pickRef) {
            this(kind, path, name, mime, bytes, durationMs, pickChat, pickTask, pickTitle, lockSession, pickRef, null);
        }
        Item(String kind, String path, String name, String mime, long bytes, long durationMs,
             String pickChat, boolean pickTask, String pickTitle, Object lockSession, String pickRef, String pickPublished) {
            this.pickPublished = pickPublished;
            this.pickRef = pickRef;
            this.pickChat = pickChat;
            this.pickTask = pickTask;
            this.pickTitle = pickTitle;
            this.lockSession = lockSession;
            this.kind = kind;
            this.path = path;
            this.name = name;
            this.mime = mime == null || mime.isEmpty() ? "application/octet-stream" : mime;
            this.bytes = bytes;
            this.durationMs = durationMs;
        }

        /** A file of the shared line that is on the PC only: it takes none of this phone's space or limits. */
        static Item onPc(Map<String, Object> file) {
            String name = Json.str(file, "name"), mime = Json.str(file, "mime");
            Object ms = file.get("durationMs");
            Item item = new Item(mime != null && mime.startsWith("audio/") ? AUDIO : FILE, "", name == null || name.isEmpty() ? "File" : name, mime, 0,
                    ms instanceof Number ? ((Number) ms).longValue() : 0);
            item.pc = file;
            return item;
        }

        /** The id of its file on the PC, or null. */
        String onPc() { Map<String, Object> file = pc; return file == null ? null : Json.str(file, "fileId"); }

        /** Whether its bytes are on this phone. */
        boolean here() { return !path.isEmpty(); }
    }

    /** 2.1.114: a take whose words stand in the draft: its sound goes along with them, unseen, as long as they stand there. */
    static final class Spoken {
        final BubbleSound.Kept sound;
        final String words;
        Spoken(BubbleSound.Kept sound, String words) { this.sound = sound; this.words = words.trim(); }
    }

    private final List<Shot> shots = new ArrayList<>();
    private final List<Item> files = new ArrayList<>();
    private final List<Spoken> spoken = new ArrayList<>();

    /** Keeps a take's sound for the words it gave. */
    synchronized void spoken(BubbleSound.Kept sound, String words) { if (sound != null && !words.trim().isEmpty()) spoken.add(new Spoken(sound, words)); }

    /** The takes whose words still stand in `text`. */
    synchronized List<Spoken> spokenIn(String text) {
        List<Spoken> out = new ArrayList<>();
        for (Spoken one : spoken) if (text.contains(one.words)) out.add(one);
        return out;
    }
    private String clientId;

    /** Adds a shot; false when MAX are there already. */
    synchronized boolean add(byte[] jpeg) {
        if (shots.size() >= MAX) return false;
        shots.add(new Shot(jpeg));
        return true;
    }

    synchronized boolean full() { return shots.size() >= MAX; }

    synchronized void remove(Shot shot) { shots.remove(shot); }

    synchronized List<Shot> shots() { return Collections.unmodifiableList(new ArrayList<>(shots)); }

    /** Adds a file of the attach menu: null, or why not (TOO_MANY, TOO_BIG, TOO_MUCH) – then nothing changed. */
    synchronized String attach(Item item) {
        if (files.size() >= FILES_MAX) return TOO_MANY;
        if (item.bytes > FILE_MAX_BYTES) return TOO_BIG;
        long total = item.bytes;
        for (Item file : files) total += file.bytes;
        if (total > FILES_MAX_BYTES) return TOO_MUCH;
        files.add(item);
        return null;
    }

    /** A recording of the person's: it is there already and goes with the words, whatever the attach menu's limits say. */
    synchronized void keep(Item item) { files.add(item); }

    synchronized void detach(Item item) { files.remove(item); }

    synchronized List<Item> files() { return Collections.unmodifiableList(new ArrayList<>(files)); }

    /** How many files of this kind are there (the next one's number in its name). */
    synchronized int count(String kind) {
        int count = 0;
        for (Item file : files) if (file.kind.equals(kind)) count++;
        return count;
    }

    /** Whether nothing goes with the words: no shot and no file. */
    synchronized boolean bare() { return shots.isEmpty() && files.isEmpty(); }

    /** A shot, or a file that is neither a kept pick nor one of the recordings on disk. */
    synchronized boolean unsaved(BubbleSound sound) {
        if (!shots.isEmpty()) return true;
        for (Item file : files) if (file.here() && file.pickChat == null && !sound.holds(new File(file.path))) return true;
        return false;
    }

    /** Fresh Send image is not draft state: don't change the draft's retry id or show a stale automatic shot. */
    synchronized List<Shot> shotsWith(Shot currentPage) {
        List<Shot> result = new ArrayList<>(shots);
        if (currentPage != null) result.add(currentPage);
        return result;
    }

    /** The client id of the call's line with the draft's shots (TodoButton.route): made once, the same on every retry until clear().
     *  A Send needs none: its outbox entry gets its own (Outbox.put). */
    synchronized String clientId() {
        if (clientId == null) clientId = UUID.randomUUID().toString();
        return clientId;
    }

    /** The draft went out (into the outbox, or with a call): no shots, no files, a new client id. */
    synchronized void clear() {
        for (Spoken one : spoken) one.sound.file.delete(); // one that went out was moved into the outbox
        shots.clear(); files.clear(); spoken.clear(); clientId = null; missingPage = false;
    }

    /** The upload's file name: screen-1.jpg, screen-2.jpg … in the order they go up. */
    synchronized String name(Shot shot) { return "screen-" + (shots.indexOf(shot) + 1) + ".jpg"; }

    /** A new upload id for files.uploadChunk (the PC's id form: "up_" and 8–40 of [0-9a-z]). */
    static String uploadId() { return "up_" + UUID.randomUUID().toString().replace("-", ""); }

    /** How many files.uploadChunk calls a file of `bytes` takes (an empty file: one, the final). */
    static int chunks(long bytes) { return (int) Math.max(1, (bytes + CHUNK - 1) / CHUNK); }

    /** One files.uploadChunk frame: `length` bytes of `data` as piece `index`; the last one stores the file (its answer: {received, file: FileRef}). */
    static Map<String, Object> chunk(String uploadId, int index, byte[] data, int length, boolean last, String name, String mime) {
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("uploadId", uploadId);
        params.put("index", index);
        params.put("dataBase64", Base64.getEncoder().encodeToString(length == data.length ? data : java.util.Arrays.copyOf(data, length)));
        if (last) params.put("final", true);
        params.put("name", name);
        params.put("mime", mime);
        return params;
    }

    /** The file id in files.upload's answer – the stored file's `id` (FileRef), or `fileId` – or in the final files.uploadChunk
     *  answer {received, file: FileRef} (30.11.2026: that one was read at its top, so every file of the attach menu came back
     *  "not taken"); null when none is there. */
    static String fileId(Object result) {
        if (!(result instanceof Map)) return null;
        Object file = ((Map<?, ?>) result).get("file");
        if (file instanceof Map) return fileId(file);
        Object id = ((Map<?, ?>) result).get("id");
        if (!(id instanceof String)) id = ((Map<?, ?>) result).get("fileId");
        return id instanceof String && !((String) id).isEmpty() ? (String) id : null;
    }
}
