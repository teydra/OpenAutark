// Owns: what becomes of a draft from the time when the bubble and the Tasks page shared one line (19.12. to 29.12.2026). Each side
// kept a copy, and the copy may be the only place where something he dictated still stands. Now unsent words belong to the bubble
// alone. So the phone meets each old record once, at the PC it was made with (settle), and then forgets it:
//   KEEP      the words stay here; what the PC has is another text, or nothing.
//   WITHDRAW  they stay here, and the PC's row is emptied: it is this phone's own copy, or an older state of it.
//   DROP      they leave here: they stand in Tasks, unchanged, written or last changed there.
// decide() is the same few lines as handover() in apps/desktop/src/shared/model/task-draft.ts; the page decides with them, too.
// In doubt a text stands twice, never nowhere. `away` is on the disk before the PC is asked to empty its row: when that answer is
// lost, the words here are known to be the only ones. Until its record is settled an unchanged line is sent under the agreed id
// (agreed, Outbox.Entry.line), so that the same line sent from a page, too, makes one task.
// All state belongs to the main thread (Main); the calls run on the caller's thread. Pure, so a host test pins it.
// Never: new words to the PC, Android classes, or the words in a log.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

final class DraftHandover {
    enum Do { KEEP, WITHDRAW, DROP }

    /** The bubble's draft (the main thread). */
    interface Draft {
        /** Nothing may leave it now: it is being sent, or not all of it is back after a restart. */
        boolean held(String at);
        boolean isFor(String at);
        String text();
        /** The PC's ids of its files. */
        Set<String> files();
        /** It has something no PC knows: a picture, a file or recording that is only here. */
        boolean more();
        /** Its words and files leave it. */
        void left();
        /** It and write() go to the phone's disk. */
        void keep();
    }

    /** Runs a job on the main thread and returns once it ran. */
    interface Main { void run(Runnable job) throws InterruptedException; }

    /** The PC's old row against the state this phone knows of it (`store` null: none). `changed`: what stands here is no longer that
     *  state. `own`: this phone wrote the row. */
    static Do decide(Map<String, Object> row, String store, long rev, boolean changed, boolean own) {
        long now = Json.num(row, "rev", 0);
        if (store == null || !store.equals(Json.str(row, "store")) || rev > now) return Do.KEEP;
        if (rev < now) return changed ? Do.KEEP : Do.DROP;
        String text = Json.str(row, "text");
        if ((text == null || text.trim().isEmpty()) && objects(row.get("attachments")).isEmpty()) return Do.KEEP;
        return changed || own ? Do.WITHDRAW : Do.DROP;
    }

    /** One state both sides agreed on, or one this phone saved without hearing the answer (then `store` is the save's id). */
    private static final class State {
        final String store, text;
        final long rev;
        final List<Map<String, Object>> files;
        State(String store, long rev, String text, List<Map<String, Object>> files) {
            this.store = store; this.rev = rev; this.text = text == null ? "" : text; this.files = files;
        }
        Set<String> ids() {
            Set<String> ids = new HashSet<>();
            for (Map<String, Object> file : files) ids.add(String.valueOf(Json.str(file, "fileId")));
            return ids;
        }
        boolean empty() { return text.isEmpty() && files.isEmpty(); }
    }

    /** What is known of one company's old line: its last agreed state, and those of its other PCs. */
    private static final class Side {
        State main = new State("", 0, "", new ArrayList<>());
        final List<State> sent = new ArrayList<>(), others = new ArrayList<>();
        /** The agreed words with those the phone found since in its recordings, or null. */
        String said;
        /** Sent from here, deleted here, or taken over by the page: what stands here now is new. */
        boolean used, cleared, took;
        /** The store that was asked to empty its row: the words here are the only ones. */
        String away;
        boolean empty() { return main.empty() && sent.isEmpty() && others.isEmpty(); }
    }

    private final Draft draft;
    private final Main main;
    private final Map<String, Side> sides = new LinkedHashMap<>();
    /** Asked over this link already, and it knew none of the records, or no such line. */
    private final Set<String> asked = new HashSet<>();

    DraftHandover(Draft draft, Main main) { this.draft = draft; this.main = main; }

    void forget() { sides.clear(); asked.clear(); }

    /** A new link: perhaps another PC of the company, or a newer one. */
    void linked() { asked.clear(); }

    /** The PC of the company at `at` has a record to settle, and nothing holds the draft now. */
    boolean due(String at) { return sides.containsKey(at) && !asked.contains(at) && !draft.held(at); }

    /** The agreed state {store, rev} the draft still is exactly, or null: then its send has an id of its own. */
    Map<String, Object> agreed(String at) {
        Side side = draft.isFor(at) ? sides.get(at) : null;
        if (side == null || side.used || side.cleared || side.away != null || side.main.store.isEmpty() || side.main.empty() || differs(side.main.text, side.main)) return null;
        return Json.map("store", side.main.store, "rev", side.main.rev);
    }

    /** An entry was made from this agreed state. */
    void sent(String at, Map<String, Object> state) {
        Side side = at == null || state == null ? null : sides.get(at);
        if (side != null && side.main.store.equals(state.get("store")) && Long.valueOf(side.main.rev).equals(state.get("rev"))) side.used = true; // agreed()'s own map
    }

    private boolean differs(String text, State state) { return draft.more() || !draft.text().equals(text) || !draft.files().equals(state.ids()); }

    // ------------------------------------------------------------------ the one meeting (a worker thread)

    /** Settles the record of the company at `at` with the PC that is linked; true: not through, again later. */
    boolean settle(Outbox.Wire wire, String at) throws InterruptedException {
        if (!on(() -> due(at))) return false;
        boolean first = false;
        try {
            Map<String, Object> row = object(wire.call("tasks.draft", Json.map()));
            for (int round = 0; round < 4; round++) {
                Map<String, Object> seen = row;
                String store = String.valueOf(Json.str(row, "store"));
                first = on(() -> sides.containsKey(at) && !store.equals(sides.get(at).away));
                Map<String, Object> empty = on(() -> step(at, seen));
                if (empty == null) return false;
                Map<String, Object> answer = object(wire.call("tasks.saveDraft", empty));
                boolean done = Boolean.TRUE.equals(answer.get("saved")), fresh = first;
                on(() -> {
                    Side side = sides.get(at);
                    if (side == null) return null;
                    if (done) forget(at, side, find(side, seen));
                    else if (fresh) side.away = null; // the row had moved on: it still has what it had
                    draft.keep();
                    return null;
                });
                if (done) return false;
                row = answer;
            }
            return true;
        } catch (Outbox.Refused none) {
            boolean fresh = first;
            on(() -> {
                Side side = sides.get(at);
                if (fresh && side != null && side.away != null) { side.away = null; draft.keep(); }
                asked.add(at);
                return null;
            });
            return false;
        } catch (Outbox.Waiting | RuntimeException waits) {
            return true;
        }
    }

    /** The PC's row is `row`: done with it here (null), or the save that empties it. */
    private Map<String, Object> step(String at, Map<String, Object> row) {
        Side side = sides.get(at);
        if (side == null || draft.held(at)) return null; // the end of what holds it asks again
        State known = find(side, row);
        if (known == null) { asked.add(at); return null; } // another PC of the company: its own time comes
        long rev = Json.num(row, "rev", 0);
        boolean last = known == side.main;
        String text = last && known.rev < rev && side.said != null ? side.said : known.text;
        boolean changed = !draft.isFor(at) || known.store.equals(side.away) || last && (side.used || side.cleared) || differs(text, known);
        String save = Json.str(row, "save");
        boolean own = !side.took && save != null && save.matches("up_[0-9a-f]{32}"); // a page's ids are shorter
        switch (decide(row, known.store, known.rev, changed, own)) {
            case WITHDRAW:
                side.away = known.store;
                draft.keep(); // before the PC is asked
                return Json.map("store", known.store, "rev", rev, "save", TodoPost.uploadId(), "text", "", "attachments", new ArrayList<Object>());
            case DROP:
                draft.left();
                break;
            default:
        }
        forget(at, side, known);
        draft.keep();
        return null;
    }

    /** The state of this very row this phone knows, or null. */
    private static State find(Side side, Map<String, Object> row) {
        String store = Json.str(row, "store"), save = Json.str(row, "save");
        if (store == null || store.isEmpty()) return null;
        for (State one : side.sent) if (one.store.equals(save)) return new State(store, Json.num(row, "rev", 0), one.text, one.files); // its answer got lost
        if (store.equals(side.main.store)) return side.main;
        for (State one : side.others) if (one.store.equals(store)) return one;
        return null;
    }

    private void forget(String at, Side side, State known) {
        if (known != null && known.store.equals(side.away)) side.away = null;
        if (known != null && side.others.contains(known)) side.others.remove(known);
        else { side.main = new State("", 0, "", new ArrayList<>()); side.sent.clear(); side.said = null; side.used = side.cleared = side.took = false; }
        if (side.empty()) sides.remove(at);
    }

    /** `job` on the main thread. */
    private <T> T on(Supplier<T> job) throws InterruptedException {
        AtomicReference<T> out = new AtomicReference<>();
        main.run(() -> out.set(job.get()));
        return out.get();
    }

    // ------------------------------------------------------------------ the disk: draft.json's `sides`, as the app before wrote it

    Map<String, Object> write() {
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<String, Side> one : sides.entrySet()) {
            Side side = one.getValue();
            Map<String, Object> entry = write(side.main);
            List<Object> sent = new ArrayList<>(), others = new ArrayList<>();
            for (State save : side.sent) sent.add(Json.map("id", save.store, "text", save.text, "files", save.files));
            for (State other : side.others) others.add(write(other));
            entry.put("sent", sent);
            if (!others.isEmpty()) entry.put("others", others);
            if (side.said != null) entry.put("said", side.said);
            if (side.used) entry.put("used", true);
            if (side.cleared) entry.put("cleared", true);
            if (side.took) entry.put("took", true);
            if (side.away != null) entry.put("away", side.away);
            out.put(one.getKey(), entry);
        }
        return out;
    }

    private static Map<String, Object> write(State state) { return Json.map("store", state.store, "rev", state.rev, "text", state.text, "files", state.files); }

    void read(Object kept) {
        for (Map.Entry<String, Object> one : object(kept).entrySet()) {
            Map<String, Object> entry = object(one.getValue());
            Side side = new Side();
            side.main = state(entry, String.valueOf(Json.str(entry, "store")));
            for (Map<String, Object> save : objects(entry.get("sent"))) side.sent.add(state(save, String.valueOf(Json.str(save, "id"))));
            for (Map<String, Object> other : objects(entry.get("others"))) side.others.add(state(other, String.valueOf(Json.str(other, "store"))));
            side.said = Json.str(entry, "said");
            side.used = Boolean.TRUE.equals(entry.get("used"));
            side.cleared = Boolean.TRUE.equals(entry.get("cleared"));
            side.took = entry.get("took") != null;
            side.away = Json.str(entry, "away");
            if (!side.empty()) sides.put(one.getKey(), side);
        }
    }

    private static State state(Map<String, Object> json, String store) { return new State(store, Json.num(json, "rev", 0), Json.str(json, "text"), objects(json.get("files"))); }

    @SuppressWarnings("unchecked") // Json's objects have text keys
    static Map<String, Object> object(Object value) { return value instanceof Map ? (Map<String, Object>) value : new LinkedHashMap<>(); }

    static List<Map<String, Object>> objects(Object value) {
        List<Map<String, Object>> out = new ArrayList<>();
        if (value instanceof List) for (Object one : (List<?>) value) if (one instanceof Map) out.add(object(one));
        return out;
    }
}
