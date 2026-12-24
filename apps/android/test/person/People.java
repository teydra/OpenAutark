package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeSet;

/** Test helpers for a person's device list: fixed keys made from a name and the four entries signed by them, as the desktop's test/unit/person/people.ts. */
final class People {
    private static final Map<String, String> PUBS = new HashMap<>();
    static int assertions;

    private People() {}

    /** The app's own library, which counts how often it is asked. */
    static final class Asked implements Verify {
        int looks;
        @Override public boolean fits(byte[] key, String text, byte[] sig) { looks++; return Signatures.fits(key, text, sig); }
    }

    static byte[] seed(String name) { return Crypto.sha256(Crypto.utf8("autark person test key " + name)); }
    /** The public key of a name: the same one every time, and nobody's real key. */
    static String pub(String name) { return PUBS.computeIfAbsent(name, one -> Crypto.b64url(Crypto.ed25519Public(seed(one)))); }
    static String sign(String name, String text) { return Crypto.b64url(Crypto.sign(seed(name), Crypto.utf8(text))); }
    static String joinOf(String name) { return Crypto.b64url(java.util.Arrays.copyOf(Crypto.sha256(Crypto.utf8("join " + name)), 16)); }

    static Map<String, Object> open(String root, String first) {
        return Json.map("t", "open", "root", pub(root), "key", pub(first),
                "yes", sign(root, Entry.openText(pub(root), pub(first))), "sig", sign(first, Entry.firstText(pub(root), pub(first))));
    }

    static Map<String, Object> add(String root, String by, String next) {
        String join = joinOf(by + " " + next);
        return Json.map("t", "add", "root", pub(root), "by", pub(by), "key", pub(next), "join", join,
                "yes", sign(by, Entry.addText(pub(root), pub(by), pub(next), join)), "sig", sign(next, Entry.joinText(pub(root), pub(by), pub(next), join)));
    }

    static Map<String, Object> remove(String root, String by, List<String> out, List<String> stay) {
        return Json.map("t", "remove", "root", pub(root), "by", pub(by), "out", sorted(out), "stay", sorted(stay),
                "sig", sign(by, Entry.removeText(pub(root), pub(by), sorted(out), sorted(stay))));
    }

    static Map<String, Object> leave(String root, String by) {
        return Json.map("t", "leave", "root", pub(root), "by", pub(by), "sig", sign(by, Entry.leaveText(pub(root), pub(by))));
    }

    private static List<String> sorted(List<String> names) {
        List<String> pubs = new ArrayList<>();
        for (String name : names) pubs.add(pub(name));
        Collections.sort(pubs);
        return pubs;
    }

    static List<String> letters(String names) {
        List<String> each = new ArrayList<>();
        for (char name : names.toCharArray()) each.add(String.valueOf(name));
        return each;
    }

    /** One person's entries in a few letters: 'R:A' (first), 'A+B' (A lets B in), 'A-B' (A removes B), 'A-BC/DE' (while D and E stay), 'A!' (A leaves). */
    static List<Object> said(String text) {
        List<Object> entries = new ArrayList<>();
        for (String word : text.trim().split(" +")) {
            String by = word.substring(0, 1);
            String[] parts = word.substring(2).split("/");
            switch (word.charAt(1)) {
                case ':': entries.add(open(by, parts[0])); break;
                case '+': entries.add(add("R", by, parts[0])); break;
                case '-': entries.add(remove("R", by, letters(parts[0]), letters(parts.length > 1 ? parts[1] : ""))); break;
                default: entries.add(leave("R", by));
            }
        }
        return entries;
    }

    static List<Entry> checked(List<?> values) {
        List<Entry> entries = new ArrayList<>();
        for (Object value : values) {
            Entry entry = Entry.ok(value, Signatures::fits);
            if (entry == null) throw new AssertionError("a test entry does not hold: " + value);
            entries.add(entry);
        }
        return entries;
    }

    /** Checks every entry as a device does, then joins them in the order given. */
    static DeviceList listOf(List<?> values) {
        List<Entry> entries = checked(values);
        for (Entry entry : entries) if (entry.kind == Entry.Kind.OPEN) return DeviceList.begun(entry).joined(entries);
        throw new AssertionError("a test list has no beginning");
    }

    static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    static void equal(Object wanted, Object got, String what) { check(Objects.equals(wanted, got), what + ": wanted " + wanted + ", got " + got); }

    /** The names of these keys, sorted. */
    static List<String> names(Iterable<String> keys) {
        TreeSet<String> names = new TreeSet<>();
        for (String key : keys) names.add(name(key));
        return new ArrayList<>(names);
    }

    static String name(String key) {
        for (Map.Entry<String, String> one : PUBS.entrySet()) if (one.getValue().equals(key)) return one.getKey();
        return "?";
    }
}
