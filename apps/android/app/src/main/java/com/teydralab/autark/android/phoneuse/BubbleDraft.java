// Owns: keeping the to-do bubble's draft on the phone's disk while it changes (owner 12.12.2026: a 16-minute dictated prompt
// lived only in memory and died with the app three times – a crash, an OS kill or an update took every word). TodoButton
// hands every change here (changed, main thread); one background job writes the newest state there is – changes that come
// while it writes become one more write, never a queue of old ones – and an empty draft removes the file. The store is the
// outbox's (Outbox.keepDraft/draft/dropDraft: one file, temp file and rename; with it the company it is for, DraftHome), read
// back once when the bubble starts again (restore); it is the draft's only home, no PC has a copy (29.12.2026). A shut
// executor (the bubble closing) writes on the caller's thread instead, so the last change is never dropped.
// A dictation drops its own copy of the words only once they are on the disk here (onDisk): a write that failed keeps it.
// Kept words hold no silent self-update (holdsUpdate): an update ends the process, and the words come back after it.
// Never: Android classes, a second store of its own, or logs the words.
package com.teydralab.autark.android.phoneuse;

import java.io.IOException;
import java.util.Queue;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

final class BubbleDraft {
    private final Outbox store;
    private final Executor work;
    private final AtomicReference<Outbox.Draft> newest = new AtomicReference<>();
    private final AtomicBoolean queued = new AtomicBoolean();
    /** The last write failed: the disk does not have the newest words. */
    private volatile boolean behind;
    /** What waits for the words to be on the disk (onDisk). */
    private final Queue<Runnable> waiting = new ConcurrentLinkedQueue<>();

    BubbleDraft(Outbox store, Executor work) {
        this.store = store;
        this.work = work;
    }

    /** The draft is this now: `text` with its caret, for the company at `device`, keeping the call's `recipient` and the agreement
     *  with the PC's line, `sync` (each may be null). */
    void changed(String text, int caret, String device, String recipient, java.util.Map<String, Object> sync) {
        newest.set(new Outbox.Draft(text, caret, device, recipient, sync));
        if (!queued.compareAndSet(false, true)) return; // a write is coming: it takes this state
        try { work.execute(this::write); }
        catch (RejectedExecutionException closed) { write(); }
    }

    /** Whether a silent self-update waits for the bubble: while its panel is open, while it works (records, hears, asks,
     *  sends), or while the draft holds shots in memory (TodoPost.unsaved). Its words, picks and
     *  recordings never hold an update: they are on the disk and come back after it (12.12.2026: before, one forgotten draft held every update). */
    static boolean holdsUpdate(boolean panelOpen, boolean working, boolean files) {
        return panelOpen || working || files;
    }

    /** Runs `job` on the writing thread once the draft as it is now is on the disk: after a write that failed only with the next
     *  one that works. Throws when the bubble closed. */
    void onDisk(Runnable job) {
        work.execute(() -> { waiting.add(job); settle(); });
    }

    /** The draft kept from before (a crash, an OS kill, an update), or null. */
    Outbox.Draft restore() { return store.draft(); }

    /** A pick is not accepted until its small index entry is durable. Serialize with the worker
     *  (including its read of newest), so an older pending text write cannot undo this commit. */
    boolean commitPick(String text, int caret, String device, String recipient, java.util.Map<String, Object> sync) {
        Outbox.Draft next = new Outbox.Draft(text, caret, device, recipient, sync);
        synchronized (store) {
            try { store.keepDraft(next); }
            catch (IOException | RuntimeException failed) { return false; }
            newest.set(next);
            behind = false;
        }
        return true;
    }

    private void write() {
        synchronized (store) {
            queued.set(false); // set before reading: a change from now on queues one more write
            Outbox.Draft now = newest.get();
            try { store.keepDraft(now); behind = false; }
            catch (IOException | RuntimeException failed) { behind = true; } // the next change writes again; the words stay in the field
        }
        settle();
    }

    private void settle() {
        if (behind) return;
        for (Runnable job = waiting.poll(); job != null; job = waiting.poll()) job.run();
    }
}
