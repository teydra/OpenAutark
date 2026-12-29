// Owns: what a device has not confirmed yet, so that it is said again after a restart (29.12.2026), in owed.json beside the friends:
//   {v:1, me:<own root key>, told:{<device of a friend>:<own list it was told last>}, own:[<own other devices that have every row>], owed:{<device>:[ref]}}
// A ref names what to say, never the words: `list`, `row <friend>`, `line <friend> <line>`, `copy <friend> <line>`.
// A file that is damaged or another person's counts as none: then the lines without a confirmation are still known (FriendBook).
// Never: the messages themselves (Friends), sending.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class FriendOwed {
    static final String FILE = "owed.json";
    private static final String NEXT = "owed.new";
    /** So many for one device; past it the oldest goes. */
    private static final int MOST = 1_000;

    private final Disk disk;
    private final String me;
    private final Map<String, Set<String>> owed = new LinkedHashMap<>();
    private final Map<String, String> told = new HashMap<>();
    private Set<String> own = new HashSet<>();
    /** Whether the file stands, also one that cannot be read now. */
    private boolean there;

    FriendOwed(Disk disk, String me) {
        this.disk = disk;
        this.me = me;
        Map<?, ?> file = read();
        if (file == null || !me.equals(file.get("me"))) return;
        if (file.get("told") instanceof Map) {
            for (Map.Entry<?, ?> one : ((Map<?, ?>) file.get("told")).entrySet()) if (one.getValue() instanceof String) told.put((String) one.getKey(), (String) one.getValue());
        }
        own.addAll(texts(file.get("own")));
        if (file.get("owed") instanceof Map) {
            for (Map.Entry<?, ?> one : ((Map<?, ?>) file.get("owed")).entrySet()) owed.put((String) one.getKey(), new LinkedHashSet<>(texts(one.getValue())));
        }
    }

    private Map<?, ?> read() {
        try {
            there = true;
            byte[] bytes = disk.read(FILE);
            there = bytes != null;
            return bytes == null ? null : Json.object(new String(bytes, StandardCharsets.UTF_8));
        } catch (IOException | RuntimeException none) { return null; }
    }

    private static List<String> texts(Object value) {
        List<String> texts = new ArrayList<>();
        if (value instanceof List) for (Object one : (List<?>) value) if (one instanceof String) texts.add((String) one);
        return texts;
    }

    /** False: it was owed already. Nothing is on the disk before `keep`. */
    boolean add(String device, String ref) {
        Set<String> refs = owed.computeIfAbsent(device, none -> new LinkedHashSet<>());
        if (!refs.add(ref)) return false;
        if (refs.size() > MOST) refs.remove(refs.iterator().next());
        return true;
    }

    boolean done(String device, String ref) {
        Set<String> refs = owed.get(device);
        if (refs == null || !refs.remove(ref)) return false;
        if (refs.isEmpty()) owed.remove(device);
        return true;
    }

    void forget(String device) { owed.remove(device); told.remove(device); }

    /** The oldest first. */
    List<String> of(String device) { return new ArrayList<>(owed.getOrDefault(device, Collections.emptySet())); }
    List<String> devices() { return new ArrayList<>(owed.keySet()); }

    /** The state of the own list that this device of a friend was told last; null: none. */
    String told(String device) { return told.get(device); }
    void tells(String device, String list) { if (list == null) told.remove(device); else told.put(device, list); }
    boolean knows(String own) { return this.own.contains(own); }
    void knowsOnly(Collection<String> own) { this.own = new HashSet<>(own); }

    /**
     * What cannot be written now goes with the next write; until then it is known in memory. Before the first friend there is
     * nothing to say to anybody: an update alone puts no file here.
     */
    void keep() {
        if (!there && told.isEmpty() && owed.isEmpty()) return;
        Map<String, Object> rows = new HashMap<>();
        for (Map.Entry<String, Set<String>> one : owed.entrySet()) rows.put(one.getKey(), new ArrayList<>(one.getValue()));
        try {
            disk.write(NEXT, Crypto.utf8(Json.write(Json.map("v", 1, "me", me, "told", told, "own", new ArrayList<>(own), "owed", rows))));
            disk.move(NEXT, FILE);
            there = true;
        } catch (IOException full) { /* the next one */ }
    }
}
