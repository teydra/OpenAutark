// Owns: the four entries of a person's device list ("My ID", 23.12.2026), what each one signs, and the check that lets one in, as the
// desktop's apps/desktop/src/shared/person/entries.ts, where the why of every rule stands (vectors: test/person/PersonVectorsTest):
//   open    the person R has a first device: `yes` by R, `sig` by that device
//   add     the device `by` lets the device `key` in: `yes` by the one, `sig` by the other
//   remove  the device `by` says who is out and, of the devices those let in, who stays
//   leave   a device says that it goes itself
// Never: who is in (DeviceList), signing, storage.
package com.teydralab.autark.android.person;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class Entry {
    /** `add` entries a list may have; the one that reaches it finishes this My ID (DeviceList). */
    public static final int MAX_ADDS = 200;
    /** Every device a list can name. */
    public static final int MAX_DEVICES = MAX_ADDS + 1;

    /** An entry has exactly the fields of its kind and no other: whoever writes a date into it would choose it. */
    public enum Kind {
        OPEN("open", "t", "root", "key", "yes", "sig"),
        ADD("add", "t", "root", "by", "key", "join", "yes", "sig"),
        REMOVE("remove", "t", "root", "by", "out", "stay", "sig"),
        LEAVE("leave", "t", "root", "by", "sig");

        final String word;
        private final Set<String> fields;
        Kind(String word, String... fields) { this.word = word; this.fields = new HashSet<>(Arrays.asList(fields)); }

        /** The kind with this word; null: this version knows none. */
        static Kind of(Object word) {
            for (Kind kind : values()) if (kind.word.equals(word)) return kind;
            return null;
        }
    }

    public final Kind kind;
    public final String root;
    /** The device that signs it; null in `open`. */
    public final String by;
    /** The device that comes in; `open` and `add` only. */
    public final String key;
    /** The value of this one join; `add` only. */
    public final String join;
    /** Sorted, each key once, no key in both; `remove` only, else empty. */
    public final List<String> out;
    public final List<String> stay;
    /** `open` and `add` only. */
    public final String yes;
    public final String sig;

    private Entry(Kind kind, Map<?, ?> from) {
        this.kind = kind;
        root = (String) from.get("root");
        by = (String) from.get("by");
        key = (String) from.get("key");
        join = (String) from.get("join");
        out = keysIn(from.get("out"));
        stay = keysIn(from.get("stay"));
        yes = (String) from.get("yes");
        sig = (String) from.get("sig");
    }

    private static List<String> keysIn(Object value) {
        List<String> keys = new ArrayList<>();
        if (value instanceof List) for (Object key : (List<?>) value) keys.add((String) key);
        return Collections.unmodifiableList(keys);
    }

    // ------------------------------------------------------------------ the texts that are signed

    /** What R signs for the first device. */
    public static String openText(String root, String first) { return "wf-person-open-v1|" + root + "|" + first; }
    /** What the first device signs. */
    public static String firstText(String root, String first) { return "wf-person-first-v1|" + root + "|" + first; }
    /** What a device signs to let the next one in. */
    public static String addText(String root, String by, String key, String join) { return "wf-person-add-v1|" + root + "|" + by + "|" + key + "|" + join; }
    /** What the device that comes in signs. */
    public static String joinText(String root, String by, String key, String join) { return "wf-person-join-v1|" + root + "|" + by + "|" + key + "|" + join; }
    public static String removeText(String root, String by, List<String> out, List<String> stay) {
        return "wf-person-remove-v1|" + root + "|" + by + "|" + String.join(",", out) + "|" + String.join(",", stay);
    }
    public static String leaveText(String root, String by) { return "wf-person-leave-v1|" + root + "|" + by; }

    /**
     * What makes an entry this entry: its content, not its signature. A signer can make any number of signatures for one text, and they
     * are all the same word.
     */
    public String id() {
        switch (kind) {
            case OPEN: return openText(root, key);
            case ADD: return addText(root, by, key, join);
            case REMOVE: return removeText(root, by, out, stay);
            default: return leaveText(root, by);
        }
    }

    // ------------------------------------------------------------------ reading and checking

    /** Whether `value` is the value of a join: 16 random bytes at least (22 characters), or it could come twice. */
    public static boolean isJoin(Object value) { return Keys.isLetters(value, 22, 64); }

    /** Sorted by character code, each key once: one removal has one text. */
    private static boolean isKeys(Object value) {
        if (!(value instanceof List) || ((List<?>) value).size() > MAX_DEVICES) return false;
        String before = "";
        for (Object key : (List<?>) value) {
            if (!Keys.isKey(key) || before.compareTo((String) key) >= 0) return false;
            before = (String) key;
        }
        return true;
    }

    /** The entry in this JSON value by its shape alone; its signatures are not checked yet. Null: it is none. */
    static Entry in(Object value) {
        if (!(value instanceof Map)) return null;
        Map<?, ?> from = (Map<?, ?>) value;
        Kind kind = Kind.of(from.get("t"));
        if (kind == null || !from.keySet().equals(kind.fields) || !Keys.isKey(from.get("root")) || !Keys.isSig(from.get("sig"))) return null;
        return hasShape(kind, from) ? new Entry(kind, from) : null;
    }

    private static boolean hasShape(Kind kind, Map<?, ?> from) {
        Object root = from.get("root");
        Object by = from.get("by");
        Object key = from.get("key");
        if (kind == Kind.OPEN) return Keys.isKey(key) && !key.equals(root) && Keys.isSig(from.get("yes"));
        if (!Keys.isKey(by) || by.equals(root)) return false; // R is no device
        if (kind == Kind.LEAVE) return true;
        if (kind == Kind.ADD) return Keys.isKey(key) && !key.equals(root) && !key.equals(by) && isJoin(from.get("join")) && Keys.isSig(from.get("yes"));
        if (!isKeys(from.get("out")) || !isKeys(from.get("stay"))) return false;
        List<?> out = (List<?>) from.get("out");
        List<?> stay = (List<?>) from.get("stay");
        if (out.isEmpty() || out.size() + stay.size() > MAX_DEVICES) return false;
        return Collections.disjoint(out, stay) && !out.contains(by) && !stay.contains(by); // to go oneself is `leave`
    }

    /** Whether everybody who has to sign this entry did. */
    boolean isSigned(Verify verify) {
        switch (kind) {
            case OPEN: return Keys.signedBy(verify, root, openText(root, key), yes) && Keys.signedBy(verify, key, firstText(root, key), sig);
            case ADD: return Keys.signedBy(verify, by, addText(root, by, key, join), yes) && Keys.signedBy(verify, key, joinText(root, by, key, join), sig);
            default: return Keys.signedBy(verify, by, id(), sig);
        }
    }

    /** The entry when it is well-formed and signed by all who must; else null. Whether its signer was ever in is DeviceList's. */
    public static Entry ok(Object value, Verify verify) {
        Entry entry = in(value);
        return entry != null && entry.isSigned(verify) ? entry : null;
    }

    /** The JSON value of this entry, to store it or to give it to another device. */
    public Map<String, Object> map() {
        Map<String, Object> to = new LinkedHashMap<>();
        to.put("t", kind.word);
        to.put("root", root);
        if (by != null) to.put("by", by);
        if (key != null) to.put("key", key);
        if (join != null) to.put("join", join);
        if (kind == Kind.REMOVE) { to.put("out", out); to.put("stay", stay); }
        if (yes != null) to.put("yes", yes);
        to.put("sig", sig);
        return to;
    }
}
