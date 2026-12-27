// What a device did, moment by moment, as person-join-v1.json writes it: to whom it said what, what its screen shows, whether it left its
// old My ID and came into the new one, or whom it let in. What was drawn (a proof, a mark, a signature over them) counts by its length alone.
// Owns: the comparison of what a case wants with what happened. Never: playing a case; a rule of joining.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.PersonLineTest.cast;
import static com.teydralab.autark.android.person.PersonLineTest.known;
import static com.teydralab.autark.android.person.PersonLineTest.number;
import static com.teydralab.autark.android.person.PersonLineTest.text;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.LongSupplier;

final class JoinSteps {
    private static final List<String> DRAWN = Arrays.asList("y", "proof", "request", "mark", "sig", "join");
    private static final String[] MOMENTS = { "leaves", "in", "is", "searches", "rings", "came", "met" };

    private final LongSupplier now;
    /** What the cases call its screen: `screen` on the device that joins, `desk` on the one that lets it in. */
    private final String screen;
    /** All that came out at one moment, `to` with its lines for each device. */
    private final TreeMap<Long, Map<String, Object>> out = new TreeMap<>();
    private final TreeMap<Long, Object> screens = new TreeMap<>();

    JoinSteps(LongSupplier now) { this(now, "screen"); }
    JoinSteps(LongSupplier now, String screen) { this.now = now; this.screen = screen; }

    // ------------------------------------------------------------------ what happens

    void tells(String field, Object value) { at(now.getAsLong()).put(field, value); }

    void says(String name, Map<String, Object> line) { lines(at(now.getAsLong()), name).add(line); }

    /** What digits came to. Two of them at one moment stand there as a list. */
    void entered(Object is) { entered(at(now.getAsLong()), is); }

    private static void entered(Map<String, Object> at, Object is) {
        Object before = at.get("entered");
        if (before == null) { at.put("entered", is); return; }
        List<Object> all = new ArrayList<>(before instanceof List ? (List<?>) before : Collections.singletonList(before));
        if (is instanceof List) all.addAll((List<?>) is); else all.add(is);
        at.put("entered", all);
    }

    /** What stands on the screen when a moment is over: the last word on it counts. */
    void shows(Map<String, Object> screen) { screens.put(now.getAsLong(), screen); }

    // ------------------------------------------------------------------ what a case wants

    /** `asPhone`: a computer says it in the case, a phone here. */
    void wants(Map<String, Object> step, boolean asPhone) {
        if (step.get("out") == null) return;
        Map<String, Object> wanted = cast(step.get("out"));
        known(wanted, screen, "to", "leaves", "in", "is", "searches", "rings", "came", "met", "code", "entered");
        long at = number(step, "at");
        if (wanted.containsKey(screen)) screens.put(at, wanted.get(screen));
        for (String field : MOMENTS) if (wanted.containsKey(field)) at(at).put(field, wanted.get(field));
        if (wanted.containsKey("code")) at(at).put("code", code(wanted.get("code")));
        if (wanted.containsKey("entered")) entered(at(at), wanted.get("entered"));
        if (wanted.get("to") == null) return;
        for (Map.Entry<String, Object> each : cast(wanted.get("to")).entrySet()) {
            for (Object line : (List<?>) each.getValue()) lines(at(at), each.getKey()).add(wanted(cast(line), asPhone));
        }
    }

    private static Map<String, Object> wanted(Map<String, Object> line, boolean asPhone) {
        known(line, "says", "key", "kind", "mark", "scanned", "ends", "e", "text", "c", "entries");
        if (line.get("text") == null) return line;
        Map<String, Object> word = Json.object(text(line, "text"));
        if (asPhone && word.get("kind") != null) word.put("kind", "phone");
        Map<String, Object> exact = exact(word);
        if (line.get("e") != null) exact.put("e", true);
        if (line.get("scanned") != null) exact.put("scanned", line.get("scanned"));
        return exact;
    }

    /** A word as a line of a case. `exact`: in full, in the order of its fields. */
    static Map<String, Object> line(Map<String, Object> word, boolean exact) {
        if (exact) return exact(word);
        if (word.get("again") != null) return Json.map("says", "again", "key", name(text(cast(word.get("again")), "key")));
        if (word.get("ask") != null) {
            Map<String, Object> line = Json.map("says", "ask", "kind", word.get("kind"));
            if (cast(word.get("ask")).get("mark") != null) line.put("mark", true);
            return line;
        }
        Map<String, Object> line = Json.map("says", word.get("t"));
        if (word.get("key") != null) line.put("key", name(text(word, "key")));
        if ("gone".equals(word.get("t")) && word.get("list") instanceof List) line.put("entries", ((List<?>) word.get("list")).size());
        return line;
    }

    /** A code on the screen. The exact cases write it in full; its value is drawn, so it counts by the length of the whole. */
    static Object code(Object is) {
        if (!(is instanceof String)) return is;
        ScanCode code = ScanCode.read((String) is);
        People.check(code != null, "a code that can be read");
        return code.number + " on " + code.device + " at " + code.at + ", " + ((String) is).length() + " letters";
    }

    private static Map<String, Object> exact(Map<String, Object> word) {
        return Json.map("text", Json.write("way".equals(word.get("t")) ? word : withoutDrawn(word)));
    }

    private static Object withoutDrawn(Object value) {
        if (value instanceof List) {
            List<Object> shapes = new ArrayList<>();
            for (Object item : (List<?>) value) shapes.add(withoutDrawn(item));
            return shapes;
        }
        if (!(value instanceof Map)) return value;
        // An add's "yes" signs the fresh join value. Check the actual signatures on both lists before comparing their lengths.
        boolean add = "add".equals(cast(value).get("t"));
        if (add) People.check(Entry.ok(value, Signatures::fits) != null, "signed addition in the list");
        Map<String, Object> shape = new LinkedHashMap<>();
        for (Map.Entry<String, Object> field : cast(value).entrySet()) {
            Object is = field.getValue();
            shape.put(field.getKey(), is instanceof String && (DRAWN.contains(field.getKey()) || add && "yes".equals(field.getKey())) ? "drawn, " + ((String) is).length() : withoutDrawn(is));
        }
        return shape;
    }

    /** The letter of a key, as the cases write it. */
    static String name(String key) { return People.name(key); }

    static byte[] bytes(String hex) {
        byte[] bytes = new byte[hex.length() / 2];
        for (int at = 0; at < bytes.length; at++) bytes[at] = (byte) Integer.parseInt(hex.substring(2 * at, 2 * at + 2), 16);
        return bytes;
    }

    // ------------------------------------------------------------------ are they the same

    /** Nothing more, nothing less and nothing at another moment. */
    void same(JoinSteps wanted, String how) {
        Map<Long, String> did = told();
        Map<Long, String> wants = wanted.told();
        TreeSet<Long> moments = new TreeSet<>(did.keySet());
        moments.addAll(wants.keySet());
        for (long at : moments) People.equal(wants.get(at), did.get(at), how + ", at " + at);
    }

    private Map<Long, String> told() {
        TreeMap<Long, Map<String, Object>> all = new TreeMap<>();
        out.forEach((at, what) -> all.put(at, new TreeMap<>(what)));
        String before = "null";
        for (Map.Entry<Long, Object> one : screens.entrySet()) {
            String shows = sorted(one.getValue());
            if (shows.equals(before)) continue;
            before = shows;
            all.computeIfAbsent(one.getKey(), at -> new TreeMap<>()).put(screen, one.getValue());
        }
        Map<Long, String> told = new TreeMap<>();
        all.forEach((at, what) -> told.put(at, sorted(what)));
        return told;
    }

    /** As text, whatever the order of the fields: numbers read from the file and numbers of the phone are written alike. */
    private static String sorted(Object value) { return Json.write(inOrder(value)); }

    private static Object inOrder(Object value) {
        if (value instanceof Map) {
            Map<String, Object> fields = new TreeMap<>();
            for (Map.Entry<String, Object> field : cast(value).entrySet()) fields.put(field.getKey(), inOrder(field.getValue()));
            return fields;
        }
        if (value instanceof List) {
            List<Object> items = new ArrayList<>();
            for (Object item : (List<?>) value) items.add(inOrder(item));
            return items;
        }
        return value;
    }

    private Map<String, Object> at(long at) { return out.computeIfAbsent(at, one -> new TreeMap<>()); }

    @SuppressWarnings("unchecked")
    private static List<Object> lines(Map<String, Object> at, String name) {
        Map<String, Object> to = (Map<String, Object>) at.computeIfAbsent("to", one -> new TreeMap<String, Object>());
        return (List<Object>) to.computeIfAbsent(name, one -> new ArrayList<Object>());
    }
}
