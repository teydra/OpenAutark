// What this phone keeps of My ID (24.12.2026), as the desktop's runtime/person/record.ts, in one file instead of a database: the person's
// key, sealed; the key it is about to join with; every entry of every My ID it was ever in, each with the day this phone first saw it.
// Whoever holds this key is this device to all others, so a record must never look emptier than it was:
// - Each look reads the whole file anew and checks every entry; what is remembered counts only for the very same bytes.
// - One change is one new file, on the disk before it takes the old one's place and before anyone hears of it. After a stop or on a
//   full disk the old state stands.
// - The marker `made` says that there was a record. The marker without the record is LOST, never "none".
// - A file that is damaged, or was written by a newer version, is left as it is. Nothing is mended by itself.
// The file: a line "autark-my-id <version> <SHA-256 of the rest>", then one JSON object. A newer version keeps the first two words.
// Owns: that file and its marker. Never: opens a sealed key, decides who may be in (DeviceList), or writes a key to a log.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.person.RecordError.Unusable;
import com.teydralab.autark.android.person.Snapshot.Kept;
import com.teydralab.autark.android.person.Snapshot.Seen;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

final class PersonRecord {
    private static final String NAME = "autark-my-id";
    private static final int VERSION = 1;
    static final String FILE = "list";
    /** The next state until it is whole; one that a stopped app left counts for nothing. */
    static final String NEXT = FILE + ".new";
    static final String MARKER = "made";

    private final Disk disk;
    private final Verify verify;
    /** Entries whose signatures held, by their text: a look must not check hundreds of them again each time. */
    private final Map<String, Entry> good = new HashMap<>();
    private byte[] readBytes;
    private Snapshot readOf;

    PersonRecord(Disk disk, Verify verify) { this.disk = disk; this.verify = verify; }

    /** Exactly one of the two is there, or neither: there never was a record. */
    static final class Looked {
        final Snapshot here;
        final Unusable why;
        private Looked(Snapshot here, Unusable why) { this.here = here; this.why = why; }
    }

    /** What is there now. Throws UncheckedIOException, which says nothing about the record, when it cannot be read at the moment. */
    synchronized Looked look() {
        try {
            byte[] file = file();
            return file == null ? new Looked(null, wasMade() ? Unusable.LOST : null) : new Looked(read(file), null);
        } catch (RecordError unusable) {
            return new Looked(null, unusable.is);
        } catch (IOException unreadableNow) { throw new UncheckedIOException(unreadableNow); }
    }

    interface Work<T> { T on(Snapshot now, Change change); }

    /** One change, whole or not at all; begins the record when there was none. Throws RecordError when it cannot be used. */
    synchronized <T> T change(Work<T> work) {
        try {
            byte[] file = file();
            if (file == null && wasMade()) throw new RecordError(Unusable.LOST);
            Snapshot now = file == null ? Snapshot.EMPTY : read(file);
            Change change = new Change(now);
            T result = work.on(now, change);
            if (change.isOne) write(change);
            if (file != null || change.isOne) mark();
            return result;
        } catch (IOException notWritten) { throw new UncheckedIOException(notWritten); }
    }

    /** Puts a lost or damaged record aside, whole, so that a new one can begin. Only on the person's word. */
    synchronized void putAside(String name) {
        try {
            // The file first: a stop in between leaves the marker, so the record is LOST, and the person is asked again.
            if (disk.read(FILE) != null) disk.move(FILE, FILE + "." + name);
            disk.delete(MARKER);
        } catch (IOException stays) { throw new UncheckedIOException(stays); }
    }

    // ------------------------------------------------------------------ the file

    /** An empty file is as good as none. */
    private byte[] file() throws IOException {
        byte[] file = disk.read(FILE);
        return file == null || file.length == 0 ? null : file;
    }

    private boolean wasMade() throws IOException { return disk.read(MARKER) != null; }

    /** After each good change: a marker that could not be written, or was removed, comes back. */
    private void mark() {
        try { if (!wasMade()) disk.write(MARKER, new byte[0]); } catch (IOException later) { /* the record stands; the next change tries again */ }
    }

    private void write(Change change) throws IOException {
        byte[] body = Crypto.utf8(Json.write(change.map()));
        byte[] file = Crypto.concat(Crypto.utf8(NAME + " " + VERSION + " " + Crypto.hex(Crypto.sha256(body)) + "\n"), body);
        try { read(file); } catch (RecordError wrong) { throw new IllegalStateException("a change of My ID that could not be read again is not written"); }
        disk.write(NEXT, file);
        disk.move(NEXT, FILE);
    }

    private Snapshot read(byte[] file) {
        if (Arrays.equals(file, readBytes)) return readOf;
        int end = 0;
        while (end < file.length && file[end] != '\n') end++;
        String[] head = new String(file, 0, end, StandardCharsets.US_ASCII).split(" ", -1);
        int version = head.length > 1 && head[0].equals(NAME) ? versionIn(head[1]) : 0;
        if (version > VERSION) throw new RecordError(Unusable.NEWER);
        if (version != VERSION || head.length != 3 || end == file.length) throw damaged();
        byte[] body = Arrays.copyOfRange(file, end + 1, file.length);
        if (!Crypto.hex(Crypto.sha256(body)).equals(head[2])) throw damaged();
        Object value;
        try { value = Json.parse(new String(body, StandardCharsets.UTF_8)); } catch (RuntimeException noJson) { throw damaged(); }
        Snapshot found = snapshotIn(value);
        readBytes = file;
        readOf = found;
        return found;
    }

    /** 0: no version. More digits than a version ever had are one of the future. */
    private static int versionIn(String word) {
        if (word.isEmpty()) return 0;
        for (char c : word.toCharArray()) if (c < '0' || c > '9') return 0;
        return word.length() > 6 ? Integer.MAX_VALUE : Integer.parseInt(word);
    }

    private static RecordError damaged() { return new RecordError(Unusable.DAMAGED); }

    // ------------------------------------------------------------------ what it says

    private Snapshot snapshotIn(Object value) {
        if (!(value instanceof Map)) throw damaged();
        Map<?, ?> from = (Map<?, ?>) value;
        KeyRow now = keyIn(from.get("now"));
        KeyRow next = keyIn(from.get("next"));
        Map<String, List<Entry>> entries = new LinkedHashMap<>();
        Map<String, Map<String, Seen>> days = new HashMap<>();
        if (!(from.get("entries") instanceof List)) throw damaged();
        for (Object one : (List<?>) from.get("entries")) {
            if (!(one instanceof Map)) throw damaged();
            Map<?, ?> row = (Map<?, ?>) one;
            Entry entry = entryIn(row.get("entry"));
            if (entry == null || !(row.get("seen") instanceof Number) || !(row.get("before") instanceof Boolean)) throw damaged();
            entries.computeIfAbsent(entry.root, root -> new ArrayList<>()).add(entry);
            days.computeIfAbsent(entry.root, root -> new HashMap<>()).put(entry.id(), new Seen(((Number) row.get("seen")).longValue(), (Boolean) row.get("before")));
        }
        Map<String, Kept> lists = new LinkedHashMap<>();
        for (Map.Entry<String, List<Entry>> one : entries.entrySet()) {
            DeviceList list = DeviceList.restored(one.getValue());
            if (list == null) throw damaged();
            lists.put(one.getKey(), new Kept(list, days.get(one.getKey())));
        }
        if (now == null && (next == null || !lists.isEmpty())) throw damaged(); // every change leaves a key, and a list only comes with the key that is in it
        if (now != null && !isIn(now, lists)) throw damaged(); // the list it is in with is gone
        if (next != null && (next.root == null || next.by == null || next.join == null) && (next.root != null || next.by != null || next.join != null)) throw damaged();
        return new Snapshot(now, next, lists);
    }

    private static boolean isIn(KeyRow now, Map<String, Kept> lists) {
        Kept mine = now.root == null ? null : lists.get(now.root);
        if (mine != null) for (Entry entry : mine.list.entries) if (now.key.equals(entry.key)) return true;
        return false;
    }

    private static KeyRow keyIn(Object value) {
        if (value == null) return null;
        KeyRow row;
        try { row = KeyRow.of(value); } catch (IllegalArgumentException noBase64) { row = null; }
        if (row == null) throw damaged();
        return row;
    }

    private Entry entryIn(Object value) {
        if (!(value instanceof Map)) return null;
        String text = Json.write(value);
        Entry entry = good.get(text);
        if (entry == null && (entry = Entry.ok(value, verify)) != null) good.put(text, entry);
        return entry;
    }

    // ------------------------------------------------------------------ one change

    /** What a piece of work puts down; nothing of it is on the disk before the work is through. */
    static final class Change {
        private KeyRow now;
        private KeyRow next;
        private final List<Map<String, Object>> rows = new ArrayList<>();
        private final Snapshot before;
        private boolean isOne;

        private Change(Snapshot before) {
            this.before = before;
            now = before.now;
            next = before.next;
            for (Kept kept : before.lists.values()) for (Entry entry : kept.list.entries) row(entry, kept.days.get(entry.id()));
        }

        void now(KeyRow row) { now = row; isOne = true; }
        void next(KeyRow row) { isOne |= row != next; next = row; }

        /** Adds what of `list` is not kept yet. An entry that is kept stays as it is, with its day. */
        void keep(DeviceList list, Function<Entry, Seen> seen) {
            for (Entry entry : list.entries) {
                Kept kept = before.lists.get(entry.root);
                if (kept != null && kept.days.containsKey(entry.id())) continue;
                row(entry, seen.apply(entry));
                isOne = true;
            }
        }

        private void row(Entry entry, Seen day) { rows.add(Json.map("entry", entry.map(), "seen", day.seen, "before", day.before)); }

        private Map<String, Object> map() {
            Map<String, Object> to = new LinkedHashMap<>();
            if (now != null) to.put("now", now.map());
            if (next != null) to.put("next", next.map());
            to.put("entries", rows);
            return to;
        }
    }
}
