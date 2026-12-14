// Owns: what one line from the bubble may carry and how its files go up: the plus menu's limits (owner 24.11.2026,
// task_r0y9wcex: "Foto aufnehmen … Ton aufnehmen und das direkt mitschicken, also nicht transkribieren … Dateien vom Handy
// anhängen" – a photo from the camera app, an audio recording sent as audio, files from the phone's picker), the screenshots
// (at most MAX) and the files.uploadChunk frames (pieces of CHUNK bytes: a whole file never sits in memory or in one socket
// frame). The files themselves are the draft's record (Outbox).
// Pure, so a host test pins it.
// Never: Android classes, or the person's text (that goes only in BubbleChat's tasks.addLine frame).
package com.teydralab.autark.android.phoneuse;

import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

final class TodoPost {
    static final int MAX = 6;
    /** Files besides the screenshots: at most this many, each at most FILE_MAX_BYTES, together at most FILES_MAX_BYTES. */
    static final int FILES_MAX = 8;
    static final long FILE_MAX_BYTES = 50L * 1024 * 1024;
    static final long FILES_MAX_BYTES = 100L * 1024 * 1024;
    /** One files.uploadChunk piece (the PC takes up to 4 MB; one minute of dictation WAV, 1.9 MB, is one frame today). */
    static final int CHUNK = 1024 * 1024;
    /** Why a file is refused. */
    static final String TOO_MANY = "too many", TOO_BIG = "too big", TOO_MUCH = "too much";
    /** The plus menu's kinds. */
    static final String PHOTO = "photo", AUDIO = "audio", FILE = "file";

    private TodoPost() {}

    /** Whether `kind` is a file of the plus menu (they share its limits; shots, dictation and the PC's own files do not). */
    static boolean picked(String kind) { return PHOTO.equals(kind) || AUDIO.equals(kind) || FILE.equals(kind); }

    /** How many files of this kind are there (the next one's number in its name). */
    static int count(List<Outbox.Item> files, String kind) {
        int count = 0;
        for (Outbox.Item file : files) if (file.kind.equals(kind)) count++;
        return count;
    }

    /** How many files of the plus menu are there. */
    static int picked(List<Outbox.Item> files) { return count(files, PHOTO) + count(files, AUDIO) + count(files, FILE); }

    /** Why one more file of the plus menu with `bytes` does not fit (`there`: the bytes of those there), or null. */
    static String refuses(List<Outbox.Item> files, long there, long bytes) {
        if (picked(files) >= FILES_MAX) return TOO_MANY;
        if (bytes > FILE_MAX_BYTES) return TOO_BIG;
        return there + bytes > FILES_MAX_BYTES ? TOO_MUCH : null;
    }

    /** A new upload id for files.uploadChunk (the PC's id form: "up_" and 8–40 of [0-9a-z]). */
    static String uploadId() { return uploadId(false); }
    // Older PCs accept only up_. They refuse a draft piece before storing it; a normal Send still uses up_.
    static String uploadId(boolean draft) { return (draft ? "upd_" : "up_") + UUID.randomUUID().toString().replace("-", ""); }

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
     *  answer {received, file: FileRef} (30.11.2026: that one was read at its top, so every file of the plus menu came back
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
