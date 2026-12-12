// Owns: the to-do bubble's draft session (owner 12.12.2026: a 16-minute dictated prompt lived only in memory and died with the
// app three times – a crash, an OS kill or an update took every word). TodoButton hands every change here (changed, main
// thread); one background job writes the newest state there is into the Outbox's draft record (Outbox.edit: the words, their
// version, the caret, the recipient, whether the bubble is open) – changes that come while it writes become one more write,
// never a queue of old ones. That record is the bubble's ONE store: every dictation piece, screenshot, photo, recording and
// picked file goes into it the moment it exists (piece, add). The sync to the PC is the Outbox's two lanes, which `kept` starts
// after each local write. The id is the line's task id, made here at the first keystroke or file and stable for one session: a
// Send (finish) or an emptied draft ends it – the next words are a new line. A shut executor (the bubble closing) writes on
// the caller's thread instead, so the last change is never dropped.
// Kept words and files hold no silent self-update (holdsUpdate): an update ends the process, and they come back after it.
// Never: Android classes, a second store of its own, or logs the words.
package com.teydralab.autark.android.phoneuse;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

final class BubbleDraft {
    /** One state of the draft: its words, the caret, the company's link (its device id), the call recipient it keeps, whether the bubble is open. */
    private static final class Change {
        final String id, place, text, device, recipient;
        final int caret;
        final boolean open;
        Change(String id, String place, String text, int caret, String device, String recipient, boolean open) {
            this.id = id; this.place = place; this.text = text == null ? "" : text; this.caret = caret;
            this.device = device; this.recipient = recipient; this.open = open;
        }
    }

    private final Outbox store;
    private final Executor work;
    /** Runs (any thread) after the record changed on the disk: the sync to the PC starts from it. */
    private final Runnable kept;
    private final AtomicReference<Change> newest = new AtomicReference<>();
    private final AtomicBoolean queued = new AtomicBoolean();
    private final Object lock = new Object();
    /** Guarded by lock: this session's id, and the ones that ended (a late change for them is dropped, never a new line). */
    private String id;
    private final Set<String> gone = new HashSet<>();

    BubbleDraft(Outbox store, Executor work, Runnable kept) {
        this.store = store;
        this.work = work;
        this.kept = kept;
    }

    /** This session's task id, or null when nothing made one yet. */
    String id() { synchronized (lock) { return store.follow(id); } }

    private String made() {
        synchronized (lock) {
            if (id == null) id = Outbox.newId();
            return store.follow(id);
        }
    }

    /** The bubble goes on with the record `line` (kept from before, or the one Continue opens). */
    void adopt(String line) { synchronized (lock) { id = line; gone.remove(line); } }

    /** The draft went out or was dropped (Send, Forget, an emptied draft): a late change for it is dropped; the next words are a new line. */
    void finish() {
        synchronized (lock) {
            if (id != null) { gone.add(id); gone.add(store.follow(id)); }
            id = null;
        }
        newest.set(null);
    }

    /**
     * The draft is this now: `text` with its caret, for the company at `place` / `device`, keeping the call's `recipient`, the
     * bubble open or not (each may be null). Nothing to keep yet (no words, no file, no record): nothing is written.
     */
    void changed(String place, String text, int caret, String device, String recipient, boolean open) {
        String now;
        synchronized (lock) {
            if (id == null && (text == null || text.isEmpty())) return;
            now = made();
        }
        newest.set(new Change(now, place, text, caret, device, recipient, open));
        if (!queued.compareAndSet(false, true)) return; // a write is coming: it takes this state
        try { work.execute(this::write); }
        catch (RejectedExecutionException closed) { write(); }
    }

    /** Whether a silent self-update waits for the bubble: while its panel is open or it works (records, hears, asks, sends).
     *  What the draft holds never holds an update: it is on the disk and comes back after it (12.12.2026: before, one
     *  forgotten draft held every update). */
    static boolean holdsUpdate(boolean panelOpen, boolean working) { return panelOpen || working; }

    /** The draft kept from before (a crash, an OS kill, an update) for the company at `place`: the hotfix's draft.json first
     *  (read once into a record, removed), then the newest draft there is; null when none. */
    Outbox.Entry restore(String place, long now) {
        store.migrate(place, now);
        Outbox.Entry entry = store.current(place);
        if (entry != null) adopt(entry.id);
        return entry;
    }

    /** One dictation piece (any thread, the take's worker): a file of the draft from now on, up to the PC after the words.
     *  False when the phone had no room: the words still come, the take is not cut short. */
    boolean piece(String place, byte[] wav, long ms, long now) {
        int number = TodoPost.count(all(), Outbox.DICTATION) + 1;
        try { add(place, Outbox.DICTATION, BubbleChat.dictationName(ms, number), "audio/wav", ms, wav, null, now); }
        catch (IOException | RuntimeException failed) { return false; }
        return true;
    }

    /** A screenshot, photo, recording or picked file: `bytes`, or `source`, which the record takes over. */
    Outbox.Item add(String place, String kind, String name, String mime, long ms, byte[] bytes, File source, long now) throws IOException {
        Outbox.Item item = store.add(made(), place, kind, name, mime, ms, bytes, source, now);
        if (kept != null) kept.run();
        return item;
    }

    /** The bytes of the plus menu's files on the phone (their limit, TodoPost.refuses). */
    long pickedBytes() {
        long sum = 0;
        for (Outbox.Item item : all()) if (TodoPost.picked(item.kind) && item.local) sum += store.file(id(), item).length();
        return sum;
    }

    /** The person took a file out. */
    void drop(int n, long now) {
        try { store.drop(id(), n, now); } catch (IOException | RuntimeException failed) { return; /* it stays, and shows again */ }
        if (kept != null) kept.run();
    }

    /** Every file of the draft, on the phone or the PC, oldest first. */
    List<Outbox.Item> all() {
        String now = id();
        Outbox.Entry entry = now == null ? null : store.get(now);
        return entry == null || !entry.draft || entry.deleted ? new ArrayList<>() : entry.files;
    }

    /** Whether the bubble is open or not (it must not touch the words). */
    void open(boolean open, long now) {
        Runnable job = () -> {
            String line = id();
            if (line == null) return;
            try { store.open(line, open, now); } catch (IOException | RuntimeException failed) { return; }
            if (kept != null) kept.run();
        };
        try { work.execute(job); } catch (RejectedExecutionException closed) { job.run(); }
    }

    private void write() {
        queued.set(false); // set before reading: a change from now on queues one more write
        Change now = newest.get();
        if (now == null) return;
        try {
            synchronized (lock) { // with finish(): a Send that took the draft is never written back
                if (gone.contains(now.id) || gone.contains(store.follow(now.id))) return;
                Outbox.Entry entry = store.edit(now.id, now.place, now.text, now.caret, now.device, now.recipient, now.open, System.currentTimeMillis());
                if (entry == null && now.id.equals(store.follow(id))) { gone.add(id); id = null; } // emptied (and no file): deleted, on the PC too once written
            }
        } catch (IOException | RuntimeException failed) { return; /* the next change writes again; the words stay in the field */ }
        if (kept != null) kept.run();
    }
}
