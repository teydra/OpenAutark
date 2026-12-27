// What went wrong so far, on the phone's storage beside the notes (My ID, joining), as the desktop's runtime/person/join/tries.ts: the
// counts go on after a restart.
// - The new device: requests for a number that ended with a wrong proof, in a row. After the fifth, typing this number rests for an hour.
//   "In a row" is since the last completed join; one that ran out or found nobody changes nothing. Another number has a count of its own.
// - The older device: requests that were declined, ran out or got wrong digits. After three it no longer rings.
// - Whether an agent's entry was wrong. From then on no agent enters here, until the person has typed two digits here herself.
// - A try is written down before the proof is looked at. When that fails, nothing is tried (`wrong` and `miss` say false).
// Owns: these counts and that mark. Never: names, digits, the number itself in plain. On My ID's one thread.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

final class Tries {
    static final int WRONG_IN_A_ROW = 5;
    static final long REST_MS = 60 * 60_000L;
    static final int MISSED = 3;
    private static final int MOST_NUMBERS = 32;
    static final String FILE = "tries.json";
    private static final String NEXT = "tries.next";

    /** `rest`: until when this number rests; 0: it does not. */
    private static final class Row { long wrong; long rest; Row(long wrong, long rest) { this.wrong = wrong; this.rest = rest; } }
    private static final class Kept { long missed; boolean typed; final Map<String, Row> numbers = new LinkedHashMap<>(); }

    private final Disk disk;
    private final LongSupplier clock;

    Tries(Disk disk, LongSupplier clock) { this.disk = disk; this.clock = clock; }

    // ---------------------------------------------------------------- the new device

    /** Until when typing this number rests; 0: it does not. */
    long rest(String number) {
        String name = nameOf(number);
        Kept kept = read();
        Row row = kept == null ? null : kept.numbers.get(name);
        long now = clock.getAsLong();
        if (row == null || row.rest <= now) return 0;
        long most = now + REST_MS;
        if (row.rest <= most) return row.rest;
        // The clock was set back: an hour from now, written down, or every look would begin a new one.
        change(all -> { Row one = all.numbers.get(name); if (one != null) one.rest = most; });
        return most;
    }

    /** Counts one, before the proof is looked at. False: it could not be written, so it must not be looked at. */
    boolean wrong(String number) {
        return change(kept -> {
            String name = nameOf(number);
            Row before = kept.numbers.remove(name);
            long wrong = (before != null && before.rest == 0 ? before.wrong : 0) + 1; // the hour is over: it begins again
            if (kept.numbers.size() >= MOST_NUMBERS) kept.numbers.remove(leastNeeded(kept));
            kept.numbers.put(name, new Row(wrong, wrong >= WRONG_IN_A_ROW ? clock.getAsLong() + REST_MS : 0));
        });
    }

    /** The one counted last was right. */
    void right(String number) {
        change(kept -> {
            Row row = kept.numbers.get(nameOf(number));
            if (row != null) kept.numbers.put(nameOf(number), new Row(Math.max(0, row.wrong - 1), 0));
        });
    }

    /** It is in: that number starts from nothing. */
    void joined(String number) { change(kept -> kept.numbers.remove(nameOf(number))); }

    private static String leastNeeded(Kept kept) {
        for (Map.Entry<String, Row> one : kept.numbers.entrySet()) if (one.getValue().rest == 0) return one.getKey();
        return kept.numbers.keySet().iterator().next();
    }

    // ---------------------------------------------------------------- the older device

    boolean quiet() { Kept kept = read(); return kept != null && kept.missed >= MISSED; }
    /** An agent's entry was wrong, or nobody can tell: the next digits are the person's own. */
    boolean onlyTyped() { Kept kept = read(); return kept == null || kept.typed; }
    /** The person typed two digits here, or what an agent entered was not wrong. */
    void agentsMay() { change(kept -> kept.typed = false); }
    /** False: it could not be written down, so nothing is tried now. `agent`: it counts as wrong until `agentsMay`. */
    boolean miss(boolean agent) { return change(kept -> { kept.missed++; if (agent) kept.typed = true; }); }
    /** The one counted last does not count. */
    void unmiss() { change(kept -> { kept.missed = Math.max(0, kept.missed - 1); kept.typed = false; }); }
    /** Somebody came in, or the person opened the code: it rings again. */
    void loud() { change(kept -> kept.missed = 0); }

    // ---------------------------------------------------------------- the file

    private static String nameOf(String number) { return Crypto.hex(Crypto.sha256(Crypto.utf8("wf-my-id-tries|" + number))).substring(0, 24); }

    private static long count(Object value) {
        if (!(value instanceof Number)) return 0;
        double number = ((Number) value).doubleValue();
        return number > 0 && number <= 9007199254740991.0 && number == Math.rint(number) ? (long) number : 0;
    }

    /** Null: there is a file and it cannot be read right now. */
    private Kept read() {
        Kept kept = new Kept();
        byte[] raw;
        try { raw = disk.read(FILE); } catch (IOException error) { return null; }
        if (raw == null) return kept;
        Map<String, Object> value;
        // not ours: it was forced to the storage before it got this name, so no power cut leaves it like that
        try { value = Json.object(new String(raw, StandardCharsets.UTF_8)); } catch (RuntimeException error) { return kept; }
        kept.missed = count(value.get("missed"));
        kept.typed = Boolean.TRUE.equals(value.get("typed"));
        if (value.get("numbers") instanceof Map) for (Map.Entry<?, ?> one : ((Map<?, ?>) value.get("numbers")).entrySet()) {
            if (kept.numbers.size() >= MOST_NUMBERS) break;
            Map<?, ?> row = one.getValue() instanceof Map ? (Map<?, ?>) one.getValue() : new LinkedHashMap<>();
            kept.numbers.put((String) one.getKey(), new Row(count(row.get("wrong")), count(row.get("rest"))));
        }
        return kept;
    }

    private static String write(Kept kept) {
        Map<String, Object> numbers = new LinkedHashMap<>();
        for (Map.Entry<String, Row> one : kept.numbers.entrySet()) {
            Map<String, Object> row = Json.map("wrong", one.getValue().wrong);
            if (one.getValue().rest != 0) row.put("rest", one.getValue().rest);
            numbers.put(one.getKey(), row);
        }
        Map<String, Object> all = Json.map("v", 1, "missed", kept.missed);
        if (kept.typed) all.put("typed", true);
        all.put("numbers", numbers);
        return Json.write(all);
    }

    private boolean change(Consumer<Kept> work) {
        Kept kept = read();
        if (kept == null) return false;
        String before = write(kept);
        work.accept(kept);
        String after = write(kept);
        if (after.equals(before)) return true;
        try {
            disk.write(NEXT, Crypto.utf8(after));
            disk.move(NEXT, FILE);
            return true;
        } catch (IOException error) { return false; } // a part of it may stand under the other name, which nobody reads
    }
}
