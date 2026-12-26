// The person's key and list on this phone (My ID, 24.12.2026), as the desktop's runtime/person/store.ts. There a file lock keeps two
// processes apart; the app is one process, so here the one store of the app keeps two speakers apart.
// - "There is no such key" is believed at the second look, SECOND_LOOK_MS after the first: a key store that is only just starting says it too.
//   Until then the key counts as one that does not open now.
// Owns: what this phone is, and who speaks for it. Never: a connection, the notes (Notes), a company's key.
package com.teydralab.autark.android.person;

import java.util.HashMap;
import java.util.Map;
import java.util.function.LongSupplier;

public final class PersonStore {
    static final long SECOND_LOOK_MS = 5_000;

    private final PersonRecord record;
    private final Seal seal;
    private final LongSupplier clock;
    private final Chance chance;
    /** By key: since when the key store says, look after look, that it has none for it. */
    private final Map<String, Long> missing = new HashMap<>();
    private Speaker speaks;

    public PersonStore(Disk disk, Seal seal, LongSupplier clock, Chance chance) {
        this.record = new PersonRecord(disk, Signatures::fits);
        this.seal = seal;
        this.clock = clock;
        this.chance = chance;
    }

    /** What this phone is now. Needs no key. Throws UncheckedIOException when the record cannot be read at the moment. */
    public Look look() { return Look.of(record.look()); }

    /** BUSY: another part of the app speaks. SEALED: the key does not open, now or ever. COPIED: it was made on another phone, by two looks. */
    public enum Silent { BUSY, SEALED, COPIED }

    /** Exactly one of the two. */
    public static final class Speaking {
        public final Speaker speaker;
        public final Silent why;
        private Speaking(Speaker speaker, Silent why) { this.speaker = speaker; this.why = why; }
    }

    /** Without a word about a join under way: a next key that does not open is given up. */
    public Speaking speak(boolean anew) { return speak(anew, false); }

    /**
     * Speaks for this phone until Speaker.release, or until the app ends. With `anew` a key that is sealed or copied does not stand in the
     * way: it stays silent, and this phone can begin anew or join with a new key. That is the person's decision, never the default. With
     * `waits` a sealed key for a join under way counts as sealed too: a device may have let it in already, and a new one would leave it in
     * the list for good.
     */
    public synchronized Speaking speak(boolean anew, boolean waits) {
        if (speaks != null && !speaks.isReleased()) return new Speaking(null, Silent.BUSY);
        Snapshot here = record.look().here;
        Own now = null;
        if (here != null && here.now != null) {
            Own.Opened opened = Own.opened(here.now, seal);
            boolean copied = copied(here.now, opened);
            if (opened.own == null && !anew) return new Speaking(null, copied ? Silent.COPIED : Silent.SEALED);
            now = opened.own;
        }
        Own next = null;
        if (here != null && here.next != null) {
            Own.Opened opened = Own.opened(here.next, seal);
            boolean copied = copied(here.next, opened);
            if (opened.own == null && !copied && waits) return new Speaking(null, Silent.SEALED);
            next = opened.own; // one that does not open here is as good as none: the next join makes a new one
        }
        speaks = new Speaker(new Speaker.Deps(record, seal, clock, chance), now, next, here != null && here.now != null && now == null);
        return new Speaking(speaks, null);
    }

    private boolean copied(KeyRow row, Own.Opened opened) {
        if (!opened.elsewhere) { missing.remove(row.key); return false; }
        long now = clock.getAsLong();
        Long since = missing.get(row.key);
        if (since == null || now < since) { missing.put(row.key, now); return false; }
        return now - since >= SECOND_LOOK_MS;
    }
}
