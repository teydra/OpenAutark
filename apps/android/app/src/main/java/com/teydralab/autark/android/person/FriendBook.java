// Owns: the friends of this person and what was written with each, on this phone's disk (29.12.2026), in a folder of their own:
//   friends.json              {v:1, me:<own root key>, friends:[FriendRow], seen:{<friend>:<line>}}, written beside and moved into place
//   <hash of the friend>.jsonl   only ever appended to: {id, at, by:'me'|'them', text}, later {id, got:true}
// The same line id again changes nothing. A last line that was cut off is skipped, and the next one begins on a line of its own.
// Files of another My ID go aside under a name of their own; they are never mixed with this one's.
// What throws UncheckedIOException was not kept: nothing in memory has changed then either.
// Never: who may write a line or a row (FriendWords), sending.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class FriendBook {
    static final String FILE = "friends.json";
    private static final String NEXT = "friends.new", UNREADABLE = "friends.unreadable";

    static final class Said {
        final String id;
        final long at;
        final String text;
        final boolean mine;
        /** One of mine that a device of theirs has. */
        boolean got;
        Said(String id, long at, String text, boolean mine) { this.id = id; this.at = at; this.text = text; this.mine = mine; }
    }

    private static final class Chat {
        final Map<String, Said> lines = new LinkedHashMap<>();
        /** The file ends in the middle of a line. */
        boolean torn;
    }

    private final Disk disk;
    private final String me;
    private Map<String, FriendRow> rows = new LinkedHashMap<>();
    private Map<String, String> seen = new HashMap<>();
    private final Map<String, Chat> chats = new HashMap<>();

    /** The friends of the person with the root key `me`. */
    FriendBook(Disk disk, String me) {
        this.disk = disk;
        this.me = me;
        try { open(); } catch (IOException notNow) { throw new UncheckedIOException(notNow); }
    }

    static String fileOf(String friend) { return nameOf(friend) + ".jsonl"; }
    private static String nameOf(String key) { return Crypto.hex(Crypto.sha256(Crypto.utf8(key))).substring(0, 32); }

    // ------------------------------------------------------------------ opening

    private void open() throws IOException {
        byte[] bytes = disk.read(FILE);
        if (bytes == null) return;
        Map<?, ?> file = read(bytes);
        Object whose = file == null ? null : file.get("me");
        if (!(whose instanceof String) || !(file.get("friends") instanceof List)) { disk.move(FILE, UNREADABLE); return; }
        if (!whose.equals(me)) { aside(file, nameOf((String) whose)); return; }
        for (Object one : (List<?>) file.get("friends")) {
            FriendRow row = FriendRow.of(one, me, null);
            if (row != null) rows.put(row.id, row);
        }
        if (file.get("seen") instanceof Map) {
            for (Map.Entry<?, ?> one : ((Map<?, ?>) file.get("seen")).entrySet()) if (one.getValue() instanceof String) seen.put((String) one.getKey(), (String) one.getValue());
        }
        for (String friend : rows.keySet()) chats.put(friend, chat(disk.read(fileOf(friend))));
    }

    /** The chats first, the list last: a stop on the way finds the rest again. */
    private void aside(Map<?, ?> file, String whose) throws IOException {
        for (Object one : (List<?>) file.get("friends")) {
            Object friend = one instanceof Map ? ((Map<?, ?>) one).get("id") : null;
            if (friend instanceof String && disk.read(fileOf((String) friend)) != null) disk.move(fileOf((String) friend), nameOf((String) friend) + "." + whose + ".jsonl");
        }
        disk.move(FILE, "friends." + whose + ".json");
    }

    private static Map<?, ?> read(byte[] bytes) {
        try { return Json.object(new String(bytes, StandardCharsets.UTF_8)); } catch (RuntimeException broken) { return null; }
    }

    private static Chat chat(byte[] bytes) {
        Chat chat = new Chat();
        if (bytes == null) return chat;
        chat.torn = bytes.length > 0 && bytes[bytes.length - 1] != '\n';
        for (String one : new String(bytes, StandardCharsets.UTF_8).split("\n")) {
            Map<?, ?> line = one.isEmpty() ? null : read(one.getBytes(StandardCharsets.UTF_8));
            if (line == null || !(line.get("id") instanceof String)) continue;
            String id = (String) line.get("id");
            Said known = chat.lines.get(id);
            if (Boolean.TRUE.equals(line.get("got"))) { if (known != null && known.mine) known.got = true; continue; }
            if (known == null && line.get("text") instanceof String) chat.lines.put(id, new Said(id, Math.max(0, FriendRow.whole(line.get("at"))), (String) line.get("text"), "me".equals(line.get("by"))));
        }
        return chat;
    }

    // ------------------------------------------------------------------ friends

    /** Also those removed, with `gone`. */
    Collection<FriendRow> rows() { return Collections.unmodifiableCollection(rows.values()); }
    FriendRow row(String friend) { return rows.get(friend); }
    /** The friend with this id who was not removed; null: there is none. */
    FriendRow friend(String id) {
        FriendRow row = rows.get(id);
        return row == null || row.gone ? null : row;
    }

    /** The friend this device speaks for; null: it is no friend's device, or was taken out. */
    FriendRow friendWith(String device) {
        for (FriendRow row : rows.values()) if (row.devices().contains(device)) return row;
        return null;
    }

    int count() {
        int count = 0;
        for (FriendRow row : rows.values()) if (!row.gone) count++;
        return count;
    }

    /** Keeps this row in place of the one with its id. */
    void put(FriendRow row) {
        Map<String, FriendRow> next = new LinkedHashMap<>(rows);
        next.put(row.id, row);
        write(next, seen);
        rows = next;
    }

    /** Everything up to the newest line of theirs is seen. False: it was already. */
    boolean saw(String friend) {
        String last = null;
        for (Said line : lines(friend)) if (!line.mine) last = line.id;
        if (last == null || last.equals(seen.get(friend))) return false;
        Map<String, String> next = new HashMap<>(seen);
        next.put(friend, last);
        write(rows, next);
        seen = next;
        return true;
    }

    private void write(Map<String, FriendRow> rows, Map<String, String> seen) {
        List<Object> friends = new ArrayList<>();
        for (FriendRow row : rows.values()) friends.add(row.map());
        try {
            disk.write(NEXT, Crypto.utf8(Json.write(Json.map("v", 1, "me", me, "friends", friends, "seen", seen))));
            disk.move(NEXT, FILE);
        } catch (IOException full) { throw new UncheckedIOException(full); }
    }

    // ------------------------------------------------------------------ lines

    /** Oldest first, in the order they came to this device. */
    List<Said> lines(String friend) {
        Chat chat = chats.get(friend);
        return chat == null ? Collections.emptyList() : new ArrayList<>(chat.lines.values());
    }

    Said line(String friend, String id) {
        Chat chat = chats.get(friend);
        return chat == null ? null : chat.lines.get(id);
    }

    int unread(String friend) {
        String last = seen.get(friend);
        int count = 0;
        for (Said line : lines(friend)) {
            if (line.id.equals(last)) count = 0;
            else if (!line.mine) count++;
        }
        return count;
    }

    /** False: a line with this id is there already. `got`: this one waits for nobody's confirmation here. */
    boolean add(String friend, Said line, boolean got) {
        Chat chat = chats.get(friend);
        if (chat != null && chat.lines.containsKey(line.id)) return false;
        if (chat == null) chats.put(friend, chat = new Chat());
        String text = Json.write(Json.map("id", line.id, "at", line.at, "by", line.mine ? "me" : "them", "text", line.text)) + "\n";
        append(friend, chat, got ? text + gotten(line.id) : text);
        line.got = got;
        chat.lines.put(line.id, line);
        return true;
    }

    /** A device of theirs has this line of mine. False: that was known, or it is none of mine. */
    boolean got(String friend, String id) {
        Said line = line(friend, id);
        if (line == null || !line.mine || line.got) return false;
        append(friend, chats.get(friend), gotten(id));
        line.got = true;
        return true;
    }

    private static String gotten(String id) { return Json.write(Json.map("id", id, "got", true)) + "\n"; }

    private void append(String friend, Chat chat, String text) {
        try {
            disk.append(fileOf(friend), Crypto.utf8(chat.torn ? "\n" + text : text));
            chat.torn = false;
        } catch (IOException full) {
            chat.torn = true; // a part of it may stand there
            throw new UncheckedIOException(full);
        }
    }
}
