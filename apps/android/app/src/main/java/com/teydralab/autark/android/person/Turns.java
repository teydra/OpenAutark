// One thing after the other (My ID, 24.12.2026), as the desktop's runtime/person/turns.ts. What the person's devices say is worked off one
// message at a time, with a pause after each that is at least as long as the work was, so half of the time belongs to everything else.
// The devices take turns: one that sends a hundred messages waits behind its own, and the others behind one of them.
// The first thing is done at once, before add() returns. Nothing is dropped here: how much may wait is for the line (Line), which ends when
// too much of it does, and for the accounts (Patience), which count a message when it comes in.
// Owns: the order and the pause. Never: what is done. All of it on My ID's one thread.
package com.teydralab.autark.android.person;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.LongSupplier;

public final class Turns {
    static final long PAUSE_MS = 20;
    /** A clock that jumped says nothing about how long the work was. */
    private static final long LONGEST_MS = 1_000;

    private final Timers timers;
    private final LongSupplier clock;
    /** By device; the first one is next. */
    private final Map<String, Deque<Runnable>> waiting = new LinkedHashMap<>();
    private Object pause;
    private boolean at;
    private boolean stopped;

    public Turns(Timers timers, LongSupplier clock) { this.timers = timers; this.clock = clock; }

    /** `work` minds its own errors; one that gets out ends nothing but itself. */
    public void add(String key, Runnable work) {
        if (stopped) return;
        waiting.computeIfAbsent(key, none -> new ArrayDeque<>()).add(work);
        if (!at && pause == null) next();
    }

    public void stop() {
        stopped = true;
        waiting.clear();
        if (pause != null) timers.clear(pause);
        pause = null;
    }

    private void next() {
        Iterator<Map.Entry<String, Deque<Runnable>>> first = waiting.entrySet().iterator();
        if (!first.hasNext()) return;
        Map.Entry<String, Deque<Runnable>> one = first.next();
        String key = one.getKey();
        Deque<Runnable> own = one.getValue();
        first.remove();
        Runnable work = own.remove();
        if (!own.isEmpty()) waiting.put(key, own); // behind all others
        long began = clock.getAsLong();
        at = true;
        try { work.run(); } catch (RuntimeException itsOwnMatter) { /* the next one's turn comes all the same */ } finally { at = false; }
        if (stopped) return;
        pause = timers.set(() -> { pause = null; next(); }, Math.min(LONGEST_MS, Math.max(PAUSE_MS, clock.getAsLong() - began)));
    }
}
