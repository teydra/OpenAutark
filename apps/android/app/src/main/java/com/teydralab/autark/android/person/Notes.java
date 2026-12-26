// What stands beside the signed list (My ID, 24.12.2026), as the desktop's runtime/person/notes.ts: how the person's devices are called,
// which agent pressed, who has not heard of a removal yet, and whether the server said yes to the number. None of it is signed and none of
// it decides anything: a file that is gone costs names until the devices are heard again.
// - "There is no file" and "it cannot be read now" are two answers. A change that cannot read the file first leaves it as it is and says so,
//   or waits in memory while My ID runs (Missed). Until it is written, the notes are read as if it were.
// - A file that nobody can read for good, or that is no notes, goes aside whole. New notes begin with what is known in memory by then.
// It never grows past what is read again: then the agents' names go first, the oldest ones before the others, then when a device was heard,
// then names of devices. The number and who knows of a removal stay; where they alone are too much, the old file does.
// Owns: that file, and what of a stranger's words fits into it. Never: a key, a number, a decision about who is in, when to try again.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Function;

public final class Notes {
    static final String FILE = "notes";
    static final String NEXT = "notes.new";
    /** A file nobody could read. Nothing reads it again; it is there for whoever looks for the cause. */
    static final String ASIDE = "notes.unreadable";
    private static final String NONE = "{\"v\":1}";
    private static final int MAX_TEXT = 60;
    /** So much of a name is looked at, in UTF-16 units. */
    private static final int MAX_LOOKED_AT = 400;
    private static final int MAX_ROWS = 512;
    private static final int MAX_KEY = 100;
    private static final int MAX_BYTES = 512 * 1024;

    private final Disk disk;
    private final Missed missed = new Missed(this::again);
    /** What stood in the file when it was read or written last. Nobody else writes it, so that still holds while it cannot be read. Null: it
     *  was not read yet since the app runs. */
    private String last;

    public Notes(Disk disk) { this.disk = disk; }

    /** My ID runs: what cannot be written now is written later. */
    synchronized void hold(Timers timers, Missed.Healing healing) { missed.hold(timers, healing); }

    /** My ID stops. One more try, and then nothing runs here any more. */
    synchronized void rest() { try { if (missed.any()) change(kept -> { }); } finally { missed.rest(); } }

    /** How a device is called. `own`: the device said it itself; another one's word never replaces that. */
    public static final class Card {
        public static final String PC = "pc";
        public static final String PHONE = "phone";
        public final String name;
        public final String kind;
        final boolean own;

        public Card(String name, String kind) { this(name, kind, false); }
        Card(String name, String kind, boolean own) { this.name = name; this.kind = kind; this.own = own; }

        Card itsOwn() { return new Card(name, kind, true); }
        Map<String, Object> map() { return Json.map("name", name, "kind", kind); }
        /** As it stands in the file. */
        Map<String, Object> row() { Map<String, Object> row = map(); if (own) row.put("own", true); return row; }

        /** A card as another device wrote it; null: none. */
        static Card of(Object value) {
            if (!(value instanceof Map)) return null;
            Map<?, ?> row = (Map<?, ?>) value;
            String name = plain(row.get("name"));
            Object kind = row.get("kind");
            return name != null && (PC.equals(kind) || PHONE.equals(kind)) ? new Card(name, (String) kind) : null;
        }
    }

    /** Numbers in a row that belonged to somebody else, and when the last one did. */
    static final class Others {
        final int count;
        final long at;
        Others(int count, long at) { this.count = count; this.at = at; }
    }

    /** All of it, to read and, inside `change`, to change. */
    public static final class Kept {
        /** The root whose number the server said yes to, twice; null: none. */
        String number;
        /** Null: none. */
        Others taken;
        /** By device key. */
        final Map<String, Card> cards = new LinkedHashMap<>();
        /** By entry (Line.entryId): the agent that did it. */
        final Map<String, String> agents = new LinkedHashMap<>();
        /** By device key. */
        final Map<String, Long> heard = new LinkedHashMap<>();
        /** By removal (or leaving) signed on this device: the devices that know of it. */
        final Map<String, List<String>> knows = new LinkedHashMap<>();
        /** Devices that are out and have said that they heard it. */
        final Map<String, Long> told = new LinkedHashMap<>();

        /** Throws when this is no notes, or notes of another kind. */
        private static Kept of(String file) {
            Map<String, Object> value = Json.object(file);
            Kept kept = new Kept();
            if (!isNumber(value.get("v")) || (Double) value.get("v") != 1) throw new IllegalArgumentException("not these notes");
            Object number = value.get("number");
            if (number instanceof String) kept.number = cut((String) number, MAX_KEY);
            if (value.get("taken") instanceof Map) {
                Map<?, ?> taken = (Map<?, ?>) value.get("taken");
                Object count = taken.get("count");
                if (isNumber(count) && ((Double) count).intValue() == (Double) count && isNumber(taken.get("at"))) kept.taken = new Others(((Double) count).intValue(), time(taken.get("at")));
            }
            rows(value.get("cards"), kept.cards, row -> {
                Card card = Card.of(row);
                return card != null && Boolean.TRUE.equals(((Map<?, ?>) row).get("own")) ? card.itsOwn() : card;
            });
            rows(value.get("agents"), kept.agents, Notes::plain);
            rows(value.get("heard"), kept.heard, Notes::time);
            rows(value.get("told"), kept.told, Notes::time);
            rows(value.get("knows"), kept.knows, Notes::texts);
            return kept;
        }

        private String text() {
            Map<String, Object> all = Json.map("v", 1);
            if (number != null) all.put("number", number);
            if (taken != null) all.put("taken", Json.map("count", taken.count, "at", taken.at));
            Map<String, Object> named = new LinkedHashMap<>();
            for (Map.Entry<String, Card> card : cards.entrySet()) named.put(card.getKey(), card.getValue().row());
            all.put("cards", named);
            all.put("agents", agents);
            all.put("heard", heard);
            all.put("knows", knows);
            all.put("told", told);
            return Json.write(all);
        }

        /** As it is written: within MAX_BYTES, or null. */
        private String fitting() {
            String text = less(text(), agents, name -> name);
            text = less(text, heard, at -> at);
            text = less(text, cards, Card::row);
            return over(text) <= 0 ? text : null;
        }

        /** The text without so many of these rows that it fits, the oldest first; the same text when it fits already. */
        private <T> String less(String text, Map<String, T> rows, Function<T, Object> row) {
            int over = over(text);
            if (over <= 0) return text;
            for (Iterator<Map.Entry<String, T>> first = rows.entrySet().iterator(); over > 0 && first.hasNext(); first.remove()) {
                Map.Entry<String, T> one = first.next();
                over -= bytes(Json.write(Json.map(one.getKey(), row.apply(one.getValue())))) - 2;
            }
            return text();
        }

        private static int over(String text) { return bytes(text) - MAX_BYTES; }
        private static int bytes(String text) { return text.getBytes(StandardCharsets.UTF_8).length; }
    }

    /** The notes as far as they are known now. Enough to show them; whoever would give something up by them asks `known` first. */
    public synchronized Kept read() {
        Kept kept = file();
        if (kept == null) missed.blind();
        return missed.on(kept == null ? before() : kept);
    }

    /** False: the file cannot be read now, and was not read yet since the app runs. What `read` lacks then says nothing. */
    synchronized boolean known() { return last != null || file() != null; }

    private Kept before() { return last == null ? new Kept() : Kept.of(last); }

    /** Null: it cannot be read now. */
    private Kept file() {
        try {
            byte[] bytes = disk.read(FILE);
            if (bytes != null && bytes.length > MAX_BYTES) return null;
            String text = bytes == null ? next() : new String(bytes, StandardCharsets.UTF_8);
            Kept kept = Kept.of(text);
            last = text;
            missed.seen();
            return kept;
        } catch (IOException | IllegalArgumentException unreadable) { return null; }
    }

    /** There is no file. The app can have ended while an old one went aside: then the new one is whole, and comes to its place now. */
    private String next() throws IOException {
        byte[] bytes = disk.read(NEXT);
        if (bytes == null) return NONE;
        String text = new String(bytes, StandardCharsets.UTF_8);
        try { Kept.of(text); } catch (IllegalArgumentException half) { return NONE; } // it ended while it wrote the first one
        disk.move(NEXT, FILE);
        return text;
    }

    /** Changes it now, whole or not at all. Only for the one that speaks. True: something is different now. */
    synchronized boolean change(Consumer<Kept> work) { return change(null, work); }

    /** The same, but what cannot be read or written now waits under this name while My ID runs, and counts from now on. */
    synchronized boolean change(String name, Consumer<Kept> work) {
        boolean waits = name != null && missed.held();
        Kept file = file();
        String stands = file == null ? null : file.text();
        Kept kept = missed.on(file == null ? before() : file);
        String before = kept.text();
        work.accept(kept);
        String after = kept.fitting();
        if (after == null) return false;
        if (file != null && (after.equals(stands) || put(after, false))) missed.done();
        else if (waits) missed.add(name, work);
        else return false; // names come again with the next word of that device
        return !after.equals(before);
    }

    /** One more try. */
    private synchronized void again() {
        if (file() != null) change(kept -> { });
        else if (missed.lost()) {
            String text = missed.on(before()).fitting();
            if (text != null && put(text, true)) missed.done();
        }
    }

    /** False: nothing changed. `instead`: the file that stands there goes aside. */
    private boolean put(String text, boolean instead) {
        boolean aside = false;
        try {
            disk.write(NEXT, text.getBytes(StandardCharsets.UTF_8));
            if (instead) { disk.move(FILE, ASIDE); aside = true; }
            disk.move(NEXT, FILE);
            last = text;
            return true;
        } catch (IOException full) {
            try { if (aside) disk.move(ASIDE, FILE); disk.delete(NEXT); } catch (IOException later) { /* the next change writes over it, or it takes the place of the one aside */ }
            return false;
        }
    }

    /** A name as another device wrote it: one short line of plain text, or null. */
    static String plain(Object value) {
        if (!(value instanceof String)) return null;
        String text = cut((String) value, MAX_LOOKED_AT);
        StringBuilder out = new StringBuilder();
        int count = 0;
        boolean gap = false;
        for (int at = 0; at < text.length() && count < MAX_TEXT;) {
            int one = text.codePointAt(at);
            at += Character.charCount(one);
            if (isGap(one)) { gap = count > 0; continue; }
            if (gap) {
                if (++count == MAX_TEXT) break; // the blank would be the last one
                out.append(' ');
                gap = false;
            }
            out.appendCodePoint(one);
            count++;
        }
        return out.length() == 0 ? null : out.toString();
    }

    /** Blanks, and everything that does not show: a run of these is one blank. */
    private static boolean isGap(int one) {
        switch (Character.getType(one)) {
            case Character.CONTROL: case Character.FORMAT: case Character.SURROGATE: case Character.PRIVATE_USE: case Character.UNASSIGNED:
            case Character.SPACE_SEPARATOR: case Character.LINE_SEPARATOR: case Character.PARAGRAPH_SEPARATOR: return true;
            default: return false;
        }
    }

    private static String cut(String text, int length) { return text.length() <= length ? text : text.substring(0, length); }
    private static boolean isNumber(Object value) { return value instanceof Double && !((Double) value).isNaN() && !((Double) value).isInfinite(); }
    private static Long time(Object at) { return isNumber(at) ? ((Double) at).longValue() : null; }

    private static List<String> texts(Object value) {
        if (!(value instanceof List)) return null;
        List<String> some = new ArrayList<>();
        for (Object one : (List<?>) value) if (one instanceof String && some.size() < MAX_ROWS) some.add((String) one);
        return some;
    }

    /** The first MAX_ROWS of them; one that cannot be read is no row. */
    private static <T> void rows(Object value, Map<String, T> into, Function<Object, T> read) {
        if (!(value instanceof Map)) return;
        int count = 0;
        for (Map.Entry<?, ?> row : ((Map<?, ?>) value).entrySet()) {
            if (count++ >= MAX_ROWS) return;
            T one = read.apply(row.getValue());
            if (one != null && ((String) row.getKey()).length() <= MAX_KEY) into.put((String) row.getKey(), one);
        }
    }
}
