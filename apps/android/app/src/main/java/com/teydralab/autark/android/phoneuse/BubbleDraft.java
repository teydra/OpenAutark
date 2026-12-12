// Owns: the to-do bubble's draft as the task line it becomes (owner 12.12.2026: a 16-minute dictated prompt lived only in memory
// and died with the app three times – a crash, an OS kill or an update took every word; Vera's design B). TodoButton hands every
// change here (changed, main thread); one background job writes the newest state there is into the Outbox's draft line
// (DraftLines.edit: the words, their version, the caret, the recipient, whether the bubble is open) – changes that come while it
// writes become one more write, never a queue of old ones. The line is the bubble's ONE store: there is no file of its own
// beside it (the hotfix's draft.json is read once into a line and removed: restore). The sync to the PC (tasks.addLine {draft})
// is the Outbox's loops, which `kept` starts after each local write. Every dictation piece is stored the moment it exists (piece:
// DraftLines.add, a file in the line's folder) and goes up after the words. The client id is stable for one bubble session: the
// first words or piece make it, a Send (finish) or an emptied draft (the line deleted) ends it – the next words are a new line.
// A shut executor (the bubble closing) writes on the caller's thread instead, so the last change is never dropped.
// Kept words hold no silent self-update (holdsUpdate): an update ends the process, and the words come back after it.
// Never: Android classes, a second store of its own, or logs the words.
package com.teydralab.autark.android.phoneuse;

import java.io.IOException;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

final class BubbleDraft {
    /** One state of the draft: its words, the caret, the company's link (its device id), the call recipient it keeps, whether the bubble is open. */
    private static final class Change {
        final String clientId, place, text, device, recipient;
        final int caret;
        final boolean open;
        Change(String clientId, String place, String text, int caret, String device, String recipient, boolean open) {
            this.clientId = clientId; this.place = place; this.text = text == null ? "" : text; this.caret = caret;
            this.device = device; this.recipient = recipient; this.open = open;
        }
    }

    private final Outbox store;
    private final Executor work;
    /** Runs (any thread) after the line changed on the disk: the sync to the PC starts from it. */
    private final Runnable kept;
    private final AtomicReference<Change> newest = new AtomicReference<>();
    private final AtomicBoolean queued = new AtomicBoolean();
    private final Object lock = new Object();
    /** Guarded by lock: client ids whose words went on under a new one (DraftLines: the old line was sent elsewhere). */
    private final Map<String, String> movedTo = new HashMap<>();
    /** Guarded by lock: this session's client id, and the ones that ended (a late change for them is dropped, never a new line). */
    private String id;
    private final Set<String> gone = new HashSet<>();

    BubbleDraft(Outbox store, Executor work, Runnable kept) {
        this.store = store;
        this.work = work;
        this.kept = kept;
        store.lines().onMoved(this::moved);
    }

    private void moved(String from, String to) {
        synchronized (lock) {
            movedTo.put(from, to);
            if (from.equals(id)) id = to;
        }
    }

    /** This session's client id, or null when no words or piece made one yet. */
    String id() { synchronized (lock) { return id; } }

    private String made() {
        synchronized (lock) {
            if (id == null) id = UUID.randomUUID().toString();
            return id;
        }
    }

    /** The bubble starts with the line `clientId` (kept from before, or the one Continue opens). */
    void adopt(String clientId) { synchronized (lock) { id = clientId; gone.remove(clientId); } }

    /** The line went out or was dropped (Send, Forget, an emptied draft): a late change for it is dropped; the next words are a new line. */
    void finish() {
        synchronized (lock) {
            if (id != null) gone.add(id);
            id = null;
        }
        newest.set(null);
    }

    /**
     * The draft is this now: `text` with its caret, for the company at `place` / `device`, keeping the call's `recipient`, the
     * bubble open or not (each may be null). Nothing to keep yet (no words, no piece, no line): nothing is written.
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

    /** Whether a silent self-update waits for the bubble: while its panel is open, while it works (records, hears, asks,
     *  sends), or while the draft holds shots or files – those live in memory only. Its words alone never hold an update:
     *  they are on the disk and come back after it (12.12.2026: before, one forgotten draft held every update). */
    static boolean holdsUpdate(boolean panelOpen, boolean working, boolean files) {
        return panelOpen || working || files;
    }

    /** The line kept from before (a crash, an OS kill, an update) for the company at `place`: the hotfix's draft.json first
     *  (read once into a line, removed), then the newest line there is; null when none. */
    DraftLines.Line restore(String place, long now) {
        store.migrate(place, now);
        DraftLines.Line line = store.lines().current(place);
        if (line != null) adopt(line.clientId);
        return line;
    }

    /** One dictation piece (any thread, the take's worker): a file of the line from now on, up to the PC after the words. */
    void piece(String place, byte[] wav, long ms, long now) {
        String client = made();
        try { store.lines().add(client, place, DraftLines.DICTATION, BubbleChat.dictationName(ms, store.lines().pieces(client) + 1), "audio/wav", ms, wav, null, false, now); }
        catch (IOException | RuntimeException failed) { return; /* no room on the phone: the words still come, the take is not cut short */ }
        if (kept != null) kept.run();
    }

    /** How many dictation pieces the draft holds. */
    int pieces() {
        String now = id();
        return now == null ? 0 : store.lines().pieces(now);
    }

    /** How many attachments the draft holds, on the phone or the PC (a refused Send's shots and files too). */
    int files() {
        String now = id();
        return now == null ? 0 : store.lines().files(now);
    }

    /** Whether the bubble is open or not (it must not touch the words). */
    void open(boolean open, long now) {
        Runnable job = () -> {
            String line = id();
            if (line == null) return;
            try { store.lines().open(line, open, now); } catch (IOException | RuntimeException failed) { return; }
            if (kept != null) kept.run();
        };
        try { work.execute(job); } catch (RejectedExecutionException closed) { job.run(); }
    }

    private void write() {
        queued.set(false); // set before reading: a change from now on queues one more write
        Change now = newest.get();
        if (now == null) return;
        try {
            synchronized (lock) { // with finish(): a Send that took the line is never written back
                String client = movedTo.getOrDefault(now.clientId, now.clientId);
                if (gone.contains(client)) return;
                DraftLines.Line line = store.lines().edit(client, now.place, now.text, now.caret, now.device, now.recipient, now.open, System.currentTimeMillis());
                if (line == null && client.equals(id)) { gone.add(id); id = null; } // emptied (and no piece): the line is deleted, on the PC too once it was written
            }
        } catch (IOException | RuntimeException failed) { return; /* the next change writes again; the words stay in the field */ }
        if (kept != null) kept.run();
    }
}
