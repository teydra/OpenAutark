// Changes of the notes that could not be written (My ID, 25.12.2026), as the desktop's runtime/person/missed.ts: the disk is full, or the file
// cannot be read for a moment. They wait here in their order. Until they stand in the file, the app reads the notes as if they did
// (Notes), and they are written with the next change that works or by themselves after a calm wait.
// - The file and what waits here, in this order, are what the file would be if nothing had failed. So a device that said it holds the same
//   list knows only of removals from before it said so.
// - A newer change of the same name takes the place of the older one, at the end. Each name is that of one device or one entry of the signed
//   list, so there are never more of them than the list allows.
// - What still waits when My ID stops waits for its next start: the notes are one for the process (Parts), and nobody else writes them.
// Owns: what was missed, when it is tried again, when a file counts as lost. Never: the file (Notes), who is in.
package com.teydralab.autark.android.person;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Consumer;

final class Missed {
    /** What the running My ID adds, so that the notes come back by themselves. */
    interface Healing {
        /** Throws while the record beside the notes cannot be read either: then it is the disk, and no file is given up. */
        void sure();
        /** All that was missed stands in the file now, or the file can be read again. */
        void written();
    }

    private static final long FIRST_MS = 5_000;
    private static final long LONGEST_MS = 300_000;
    /** A file that no try could read for so long will not come back. Only the waits between the tries count, and none is longer than
     *  LONGEST_MS: that is more than twelve tries, and neither a phone that slept nor a clock that was set gets there without them. */
    static final long LOST_MS = 3_600_000;

    /** One more try: calls `done` when it worked. */
    private final Runnable again;
    /** By name. Each is right also when it is made later or twice: it takes the time and the list along from when it happened. */
    private final Map<String, Consumer<Notes.Kept>> works = new LinkedHashMap<>();
    /** The file could not be read, so what was read may lack something, though no change waits. */
    private boolean blind;
    /** Null: My ID does not run, and nothing is tried. */
    private Timers timers;
    private Healing healing;
    private Object timer;
    private long wait = FIRST_MS;
    /** The waits between the tries since the first one that could not read the file; below 0: the last one could. */
    private long unread = -1;

    Missed(Runnable again) { this.again = again; }

    /** My ID runs: a change that fails now is not lost. */
    boolean held() { return timers != null; }

    void hold(Timers timers, Healing healing) {
        this.timers = timers;
        this.healing = healing;
        wait = FIRST_MS;
        if (any()) arm(wait);
    }

    /** No timer stays behind. */
    void rest() {
        clear();
        timers = null;
        healing = null;
    }

    boolean any() { return blind || !works.isEmpty(); }

    /** The notes as they would be. */
    Notes.Kept on(Notes.Kept kept) {
        for (Consumer<Notes.Kept> work : works.values()) work.accept(kept);
        return kept;
    }

    void add(String name, Consumer<Notes.Kept> work) {
        works.remove(name);
        works.put(name, work);
        arm(wait);
    }

    /** Somebody looked, and the file could not be read. */
    void blind() {
        blind = true;
        arm(wait);
    }

    /** All of it stands in the file. It is told in a turn of its own: whoever made the change that worked goes on first. */
    void done() {
        if (!any()) return;
        works.clear();
        blind = false;
        wait = FIRST_MS;
        clear();
        arm(0);
    }

    /** It could be read: whatever held it was passing. */
    void seen() { unread = -1; }

    /** A try could not read the file. True: it is lost, and not the whole disk with it. Whoever only looks is not counted. */
    boolean lost() {
        unread = unread < 0 ? 0 : unread + wait;
        if (unread < LOST_MS) return false;
        try { healing.sure(); return true; } catch (RuntimeException notNow) { return false; }
    }

    private void arm(long ms) { if (held() && timer == null) timer = timers.set(this::go, ms); }

    private void clear() {
        if (timer != null) timers.clear(timer);
        timer = null;
    }

    private void go() {
        timer = null;
        if (!any()) { healing.written(); return; }
        again.run();
        if (!any()) return; // `done` tells it
        wait = Math.min(LONGEST_MS, wait * 2);
        arm(wait);
    }
}
