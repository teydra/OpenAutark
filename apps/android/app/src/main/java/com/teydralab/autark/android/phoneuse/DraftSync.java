// Owns: the agreement between the bubble's unsent line and the Tasks page's line on the PC (T123, 19.12.2026: "one shared store
// for text and audio") – the phone's twin of apps/desktop/src/ui/tasks/line-sync.ts. round() reads the PC's line when it may have
// changed (tasks.draft), brings both together from what they last agreed on (DraftMerge), saves what is new here
// (tasks.saveDraft) and then uploads the recordings one by one: words first, so an hour of sound never holds them back, and
// newer words go between its pieces. A save whose answer got lost is known by its id. The agreement is kept per company in the
// same draft.json as the words (state/restore): one company's line never goes to another's PC, and a line sent here while
// another company was linked leaves the first one's PC when that links again. A company's line can stand on several PCs, each with
// a store of its own: the last agreed state of STORES of them is kept, so what was deleted stays gone on each (2.1.263).
// What this side wrote at the place where the other wrote too is no part of the line: it becomes unsent entries (Line.apart), those
// first, then the merged line is shown and kept. agreed() names the state a send of the unchanged line is made from, once: the
// Tasks page sending it, too, makes one task (Outbox.Entry.line); took() is the same from the page's side. While the PC is away the
// two tell each other what he deleted of the agreed line, too: gone(store, …) hears it from the page, gone(company) says it here.
// Picks live in the private outbox folder. Stage their uploads for Send only: they never join the shared Tasks line.
// All state belongs to the main thread (Main); the calls run on the caller's thread. Pure, so a host test pins it.
// Never: Android classes, a send, the words in a log, or a word or recording taken from the line that the PC did not have.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.phoneuse.DraftMerge.Body;
import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

final class DraftSync {
    /** The bubble's line (the main thread). */
    interface Line {
        String text();
        List<TodoPost.Item> files();
        default boolean hasShots() { return false; }
        /** Nothing is shown in it or saved from it now: it is being sent, or the phone is locked. */
        boolean held();
        void show(String text, List<TodoPost.Item> came, List<TodoPost.Item> went);
        /** The line and state() go to the phone's disk. */
        void keep();
        /** So many files the PC no longer has left the line. */
        void gone(int files);
        /** The PC does not take the line as long as it is: too many `files`, or else too many words. Once, until it fits again. */
        void tooBig(boolean files);
        /** Keeps what was written here and has no place in the line as unsent entries of the company at `place`, one per row, the files
         *  with the first; a row that waits there already is not kept twice. False when they could not be written: the line keeps it. */
        boolean apart(String place, String text, List<TodoPost.Item> files);
    }

    /** Runs a job on the main thread and returns once it ran. */
    interface Main { void run(Runnable job) throws InterruptedException; }

    /** The PC's limits (runtime/rpc/handlers/task-center.ts); a longer line stays on the phone until it is sent. */
    static final int TEXT_MAX = 400_000, FILES_MAX = 100, NAME_MAX = 200;
    private static final int SENT_MAX = 5;
    /** So many stores of one company are remembered. */
    static final int STORES = 4;

    /** What one company's PC and this line last agreed on, and the saves whose answer has not come. */
    private static final class Side {
        String store = "";
        long rev;
        Body base = Body.EMPTY;
        final List<Save> sent = new ArrayList<>();
        /** The base text with the words the phone found since in recordings of the base (`heard`: their ids), or null. */
        String said;
        final Set<String> heard = new HashSet<>();
        /** A send was made from this state: the same words once more are another task. */
        boolean used;
        /** He deleted the base's words while the PC was away, and both sides of the phone know: the same words once more are new ones. */
        boolean cleared;
        /** What the page took into its own queue, or he deleted there, while nothing could be changed here, or null. */
        Body took;
        /** The last agreed state of the company's other stores, newest first. */
        final List<Agreed> others = new ArrayList<>();

        /** The base text as this side has it, against `theirs`: with a recording still there, its words are news. */
        String said(Body theirs) {
            for (String id : heard) if (theirs.has(id)) return base.text;
            return said == null ? base.text : said;
        }

        void clear() { store = ""; rev = 0; base = Body.EMPTY; said = null; heard.clear(); used = cleared = false; }

        /** What the PC gets next of `line`: once words were cleared, first a line without any. So new words are never taken for the old ones. */
        Body toSave(Body line) { return cleared ? new Body("", line.files) : line; }
        boolean empty() { return base.same(Body.EMPTY) && sent.isEmpty() && others.isEmpty() && took == null; }
    }

    private static final class Agreed {
        final String store;
        final long rev;
        final Body body;
        Agreed(String store, long rev, Body body) { this.store = store; this.rev = rev; this.body = body; }
    }

    private static final class Save {
        final String id;
        final Body body;
        Save(String id, Body body) { this.id = id; this.body = body; }
    }

    /** The phone forgot its company while a call ran: its answer means nothing any more. */
    private static final class Left extends RuntimeException { private static final long serialVersionUID = 1L; }

    /** This recording's upload ends: it left the line, or the PC does not take it. */
    private static final class Stop extends RuntimeException { private static final long serialVersionUID = 1L; }

    private final Line line;
    private final Main main;
    private final Map<String, Side> sides = new LinkedHashMap<>();
    /** The company the line belongs to; read from a send's thread, too. */
    private volatile String place;
    /** Empty string records a recovered/offline draft with no proven source. Never guess its company. */
    private static final String UNKNOWN = "";
    private boolean hadDraft;

    private boolean hasDraft() { return parked() || !line.text().isEmpty() || !line.files().isEmpty() || line.hasShots(); }

    /** Pin before saving or scheduling sync, including the first keystroke. Never relabel a nonempty line. */
    void edited(String at) {
        boolean has = hasDraft();
        if (has && !hadDraft) {
            String origin = at == null ? UNKNOWN : at;
            if (!origin.equals(place)) {
                generation++;
                stale = true;
                off = false;
                place = origin;
            }
        }
        hadDraft = has;
    }

    /** Keep the persisted origin; a legacy draft with no proven origin is not a blank draft. */
    void restored() {
        hadDraft = hasDraft();
        if (hadDraft && place == null) place = UNKNOWN;
    }

    boolean maySubmit(String at) { return !hasDraft() || at != null && !at.isEmpty() && isFor(at); }

    String origin() { return place; }
    // Private attachment metadata is parked outside the editable line until its owner opens that row.
    private final List<Map<String, Object>> parked = new ArrayList<>();
    /** The PC's line may be another one than the agreed one. */
    private boolean stale = true;
    /** The PC has no such line (an older one). */
    private boolean off;
    private long generation;
    /** Recordings this link does not take; they stay in the line and go with its Send. */
    private final Set<TodoPost.Item> stay = new HashSet<>();
    /** Uploaded recordings of before by their sound's file name, until they are back in the line (known, back). */
    private final Map<String, Map<String, Object>> awaited = new LinkedHashMap<>();
    private boolean back;
    /** The line is longer than the PC takes, and the person heard it. */
    private boolean over;

    DraftSync(Line line, Main main) { this.line = line; this.main = main; }

    // ------------------------------------------------------------------ the main thread

    /** The link is there (null) or the PC's line changed (its event): whether a round is due – not for a change of this phone's own. */
    boolean news(Map<String, Object> event) {
        off = false;
        if (event == null) stay.clear();
        else if (place != null) {
            Side side = side();
            for (Save save : side.sent) if (save.id.equals(Json.str(event, "save"))) return false;
            if (side.store.equals(Json.str(event, "store")) && Json.num(event, "rev", 0) <= side.rev) return false;
        }
        stale = true;
        return true;
    }

    /** Whether the line has something the PC does not know yet. */
    boolean dirty() { return !off && (!mine().same(place == null ? Body.EMPTY : side().base) || place != null && side().cleared || next() != null); }

    /** Whether the files' ids of this line are the ones of `company`'s PC (any thread). */
    boolean isFor(String company) { return company != null && company.equals(place); }

    /** Pin a new pick even when the link is down and there is no text. Don't mix companies. */
    boolean bindPick(String company) {
        if (company == null || company.isEmpty()) return false;
        if (place == null || !hasDraft()) {
            if (!company.equals(place)) {
                generation++; // a reply still in flight for a previous empty line cannot change this one
                stale = true;
                off = false;
            }
            place = company;
        }
        return isFor(company);
    }

    /** The PC's file of a recording that comes back from the disk, or that he deleted (then it does not come back), or null when it was never uploaded. */
    Map<String, Object> known(String fileName) { return awaited.remove(fileName); }

    /** The recordings of before are back in the line; what this phone lost of them still stands on the PC. */
    void back() {
        if (back) return;
        back = true;
        List<TodoPost.Item> came = new ArrayList<>();
        for (Map<String, Object> file : awaited.values()) came.add(TodoPost.Item.onPc(file));
        awaited.clear();
        if (!came.isEmpty()) { line.show(line.text(), came, Collections.emptyList()); line.keep(); }
    }

    /** The agreed state {store, rev} the line is exactly, words and files, or null: then its send has an id of its own. */
    Map<String, Object> agreed(String company) {
        Side side = isFor(company) ? sides.get(place) : null;
        if (side == null || side.used || side.cleared || side.store.isEmpty() || side.base.same(Body.EMPTY) || !mine().same(side.base)) return null;
        for (TodoPost.Item item : line.files()) if (item.pickChat != null || item.pc == null) return null;
        return Json.map("store", side.store, "rev", side.rev);
    }

    /** An entry was made from this agreed state. */
    void sent(Map<String, Object> state) {
        Side side = place == null || state == null ? null : sides.get(place);
        if (side != null && side.store.equals(state.get("store")) && ((Number) state.get("rev")).longValue() == side.rev) side.used = true;
    }

    /** The Tasks page took the line of this agreed state into its queue: those words and recordings leave this one, what was written since stays. */
    void took(String store, long rev) {
        Side side = place == null ? null : sides.get(place);
        if (side == null || side.used || side.store.isEmpty() || !side.store.equals(store) || side.rev != rev) return;
        side.used = true;
        side.took = side.base;
        line.keep();
        leave();
    }

    /** He deleted this of the agreed state on the Tasks page while the PC is away: its words as a whole, and `files` by their ids. */
    void gone(String store, long rev, boolean words, List<String> files) {
        Side side = place == null ? null : sides.get(place);
        if (side == null || side.used || side.store.isEmpty() || !side.store.equals(store) || side.rev != rev) return;
        boolean text = words && !side.cleared && !side.base.text.isEmpty();
        Body mine = mine(), before = side.took == null ? Body.EMPTY : side.took;
        List<Map<String, Object>> leaving = new ArrayList<>(before.files);
        boolean here = false;
        for (Map<String, Object> file : side.base.files) {
            String id = DraftMerge.id(file);
            if (!files.contains(id) || before.has(id)) continue;
            leaving.add(file);
            here |= mine.has(id) || !back; // not back in the line yet: it leaves right after
        }
        if (!text && !here) return;
        if (text) side.cleared = true;
        side.took = new Body(text ? side.base.text : before.text, leaving);
        line.keep();
        leave();
    }

    /** The line stood without words for a while: he is not writing them anew, those of the agreed state are deleted. */
    void rest() {
        Side side = place == null || !back ? null : sides.get(place);
        if (side == null || side.used || side.cleared || side.base.text.isEmpty() || line.held() || !line.text().isEmpty()) return;
        side.cleared = true;
        line.keep();
    }

    /** What of the agreed state is no longer in the line, for the Tasks page: {store, rev, text?, files?}, or null. After a send that
     *  is the whole of it; the page then lets go of it as sent, by the entry's own `line`. A recording whose words stand here is not deleted. */
    Map<String, Object> gone(String company) {
        Side side = isFor(company) && back && !line.held() ? sides.get(place) : null;
        if (side == null || side.store.isEmpty()) return null;
        Body mine = mine();
        List<Object> files = new ArrayList<>();
        for (Map<String, Object> file : side.base.files) {
            String id = DraftMerge.id(file);
            if (!mine.has(id) && (!side.heard.contains(id) || side.cleared || mine.text.isEmpty())) files.add(id);
        }
        boolean text = !side.base.text.isEmpty() && (side.cleared || side.used);
        if (!text && files.isEmpty()) return null;
        Map<String, Object> gone = Json.map("store", side.store, "rev", side.rev);
        if (text) gone.put("text", true);
        if (!files.isEmpty()) gone.put("files", files);
        return gone;
    }

    /** What the page took, or he deleted there, leaves the line, as soon as nothing holds it. */
    void leave() {
        Side side = place == null || !back || line.held() ? null : sides.get(place);
        if (side == null || side.took == null) return;
        Body took = side.took;
        side.took = null;
        List<Map<String, Object>> there = new ArrayList<>(side.base.files);
        there.removeIf(file -> took.has(DraftMerge.id(file)));
        show(DraftMerge.merge(took, !took.text.isEmpty() && took.text.equals(side.base.text) ? side.said(new Body("", there)) : null, mine(), Body.EMPTY).line, Collections.emptyList());
        line.keep();
    }

    /** The phone found words in a recording and put them into the line: that is no change of the person's. */
    void heard(Map<String, Object> pc, String before, String after) {
        Side side = place == null || pc == null ? null : sides.get(place);
        if (side == null || !side.base.has(DraftMerge.id(pc)) || !before.equals(side.said == null ? side.base.text : side.said)) return;
        side.said = after;
        side.heard.add(DraftMerge.id(pc));
    }

    /** The phone forgot a company: every agreement goes, so the line it clears now clears none on a PC. */
    void forget() {
        generation++;
        parked.clear();
        sides.clear();
        awaited.clear();
        stay.clear();
        place = null;
        hadDraft = false;
        stale = true;
        over = false;
    }

    /** What a restart needs besides the words (draft.json), or null when there is nothing. */
    Map<String, Object> state() {
        Map<String, Object> known = new LinkedHashMap<>(), up = new LinkedHashMap<>(awaited);
        List<Object> here = new ArrayList<>();
        for (Map.Entry<String, Side> one : sides.entrySet()) {
            Side side = one.getValue();
            if (side.empty()) continue;
            List<Object> sent = new ArrayList<>();
            for (Save save : side.sent) sent.add(write(save.body, "id", save.id));
            Map<String, Object> entry = write(side.base, "store", side.store);
            entry.put("rev", side.rev);
            entry.put("sent", sent);
            if (side.said != null) { entry.put("said", side.said); entry.put("heard", new ArrayList<Object>(side.heard)); }
            if (side.used) entry.put("used", true);
            if (side.cleared) entry.put("cleared", true);
            if (side.took != null) entry.put("took", write(side.took, "store", side.store));
            List<Object> others = new ArrayList<>();
            for (Agreed known1 : side.others) { Map<String, Object> other = write(known1.body, "store", known1.store); other.put("rev", known1.rev); others.add(other); }
            if (!others.isEmpty()) entry.put("others", others);
            known.put(one.getKey(), entry);
        }
        List<Object> picks = new ArrayList<>(parked);
        boolean waits = hasDraft(); // anything the phone has not sent yet keeps its company
        for (TodoPost.Item item : line.files()) {
            if (item.pickChat != null) {
                picks.add(pick(item));
                waits = true;
                continue;
            }
            if (item.pc == null) { waits |= TodoPost.Item.AUDIO.equals(item.kind) && item.here(); continue; }
            if (item.here()) up.put(new File(item.path).getName(), item.pc); else here.add(item.pc);
        }
        if (known.isEmpty() && up.isEmpty() && here.isEmpty() && (place == null || !waits)) return null;
        Map<String, Object> state = Json.map("sides", known, "up", up, "here", here);
        if (!picks.isEmpty()) state.put("picks", picks);
        if (place != null) state.put("place", place);
        return state;
    }

    /** state() of before the restart (may be null): the files that are on the PC only, for the line. */
    List<TodoPost.Item> restore(Map<String, Object> state) {
        List<TodoPost.Item> here = new ArrayList<>();
        if (state == null) return here;
        place = Json.str(state, "place");
        if (place != null && !place.isEmpty()) parked.addAll(objects(state.get("picks")));
        for (Map.Entry<String, Object> one : object(state.get("sides")).entrySet()) {
            Map<String, Object> entry = object(one.getValue());
            Side side = new Side();
            side.store = String.valueOf(Json.str(entry, "store"));
            side.rev = Json.num(entry, "rev", 0);
            side.base = read(entry, "files");
            for (Map<String, Object> save : objects(entry.get("sent"))) side.sent.add(new Save(String.valueOf(Json.str(save, "id")), read(save, "files")));
            side.said = Json.str(entry, "said");
            if (entry.get("heard") instanceof List) for (Object id : (List<?>) entry.get("heard")) side.heard.add(String.valueOf(id));
            side.used = Boolean.TRUE.equals(entry.get("used"));
            side.cleared = Boolean.TRUE.equals(entry.get("cleared"));
            if (entry.get("took") instanceof Map) side.took = read(object(entry.get("took")), "files");
            for (Map<String, Object> other : objects(entry.get("others"))) side.others.add(new Agreed(String.valueOf(Json.str(other, "store")), Json.num(other, "rev", 0), read(other, "files")));
            sides.put(one.getKey(), side);
        }
        for (Map.Entry<String, Object> one : object(state.get("up")).entrySet()) awaited.put(one.getKey(), object(one.getValue()));
        for (Map<String, Object> file : objects(state.get("here"))) here.add(TodoPost.Item.onPc(file));
        return here;
    }

    private static Map<String, Object> pick(TodoPost.Item item) {
        Map<String, Object> pick = Json.map("file", new File(item.path).getName(), "kind", item.kind,
                "name", item.name, "mime", item.mime, "size", item.bytes, "chat", item.pickChat,
                "task", item.pickTask, "title", item.pickTitle);
        if (item.pickRef != null) pick.put("chatRef", item.pickRef);
        if (item.pickPublished != null) pick.put("roomPublished", item.pickPublished);
        if (item.pc != null) pick.put("pc", item.pc);
        return pick;
    }

    void park(TodoPost.Item item) { parked.add(pick(item)); }
    boolean parked() { return !parked.isEmpty(); }
    /** Whether "Return to draft" stands for parked files: only there do they hold typed words back. From the locked phone, in
     *  another company or after "Hey Autark" the words go alone, and the files stay in their draft. */
    boolean offers(String active, boolean locked) { return !locked && isFor(active) && parked(); }

    /** The original target can be offered even without the PC's list. Never assume that only agents read it. */
    BubbleNow.Row destination(String active, boolean locked) {
        if (!offers(active, locked)) return null;
        Map<String, Object> first = parked.get(0);
        String id = Json.str(first, "chat"), title = Json.str(first, "title");
        if (id == null || id.isEmpty()) return null; // new task
        return new BubbleNow.Row(Boolean.TRUE.equals(first.get("task")), id, title == null ? "" : title, "",
                0, false, 0, false, false, true, false, Json.str(first, "chatRef"), 0, Json.str(first, "roomPublished"));
    }

    /** Only the active company's open destination may claim these private copies. */
    List<TodoPost.Item> picks(Outbox outbox, String active, BubbleNow.Row row, boolean locked) {
        List<TodoPost.Item> here = new ArrayList<>();
        if (locked || !isFor(active)) return here;
        for (java.util.Iterator<Map<String, Object>> it = parked.iterator(); it.hasNext();) {
            Map<String, Object> pick = it.next();
            String kind = Json.str(pick, "kind"), name = Json.str(pick, "name"), chat = Json.str(pick, "chat");
            boolean task = Boolean.TRUE.equals(pick.get("task"));
            String ref = Json.str(pick, "chatRef");
            if (!java.util.Objects.equals(ref, row == null ? null : row.chatRef)) continue;
            String published = Json.str(pick, "roomPublished");
            if (!java.util.Objects.equals(published, row == null ? null : row.roomPublished)) continue;
            if (!(row == null ? "" : row.id).equals(chat) || task != (row != null && row.task)) continue;
            File file = outbox.picked(Json.str(pick, "file"), Json.num(pick, "size", -1));
            it.remove();
            if (file == null || name == null || !(TodoPost.Item.FILE.equals(kind) || TodoPost.Item.PHOTO.equals(kind))) continue;
            TodoPost.Item item = new TodoPost.Item(kind, file.getPath(), name, Json.str(pick, "mime"), file.length(), 0,
                    chat, task, Json.str(pick, "title"), null, ref, published);
            if (pick.get("pc") instanceof Map) item.pc = object(pick.get("pc"));
            here.add(item);
        }
        return here;
    }

    private Side side() { return sides.computeIfAbsent(place, at -> new Side()); }

    /** The line as the PC can have it: its words, and its files there. */
    private Body mine() {
        List<Map<String, Object>> files = new ArrayList<>();
        for (TodoPost.Item item : line.files()) { Map<String, Object> pc = item.pc; if (pc != null && item.pickChat == null) files.add(pc); }
        return new Body(line.text(), files);
    }

    /** The next recording or pick that is on this phone only, or null. */
    private TodoPost.Item next() {
        for (TodoPost.Item item : line.files())
            if ((item.pickChat != null || TodoPost.Item.AUDIO.equals(item.kind)) && item.here() && item.pc == null && !stay.contains(item)) return item;
        return null;
    }

    /** What the PC does not take stays here without a save; the person hears it once, and again after the line had fitted. */
    private void measure() {
        int files = mine().files.size();
        boolean tooMany = files > FILES_MAX || files == FILES_MAX && next() != null, was = over;
        over = tooMany || line.text().length() > TEXT_MAX;
        if (over && !was) line.tooBig(tooMany);
    }

    /** Whether the line may meet the PC at `at` now. A line with another company's words waits for that one, unless its own PC has it whole. */
    private boolean ready(String at) {
        if (off || !back || line.held()) return false;
        if (at.equals(place)) { leave(); return true; }
        if (parked() || line.hasShots() || UNKNOWN.equals(place) && hasDraft()) return false;
        List<TodoPost.Item> files = line.files();
        if (place != null && (!line.text().isEmpty() || !files.isEmpty())) {
            Body now = mine();
            if (now.files.size() != files.size() || !now.same(side().base) || side().cleared || !side().sent.isEmpty()) return false;
            side().clear(); // it stands there and comes back from there: its absence here must not clear it
            line.show("", Collections.emptyList(), files);
        }
        boolean first = place == null && (!line.text().isEmpty() || !files.isEmpty());
        place = at;
        stale = true;
        if (first) line.keep(); // before the PC is asked: without an answer the line is still this company's after a restart
        return true;
    }

    private void take(Map<String, Object> theirs) {
        Side side = side();
        String store = String.valueOf(Json.str(theirs, "store")), save = Json.str(theirs, "save"), said = null;
        long rev = Json.num(theirs, "rev", 0);
        Body there = read(theirs, "attachments"), shared = Body.EMPTY; // a store it never met knows nothing of what was agreed
        boolean unheard = false;
        if (store.equals(side.store)) {
            if (rev >= side.rev) { shared = side.base; said = side.said(there); }
            if (rev >= side.rev && side.cleared) { // what stands here is new; a PC at most one change on has not heard of it: whoever
                unheard = rev <= side.rev + 1; // knows saves a line without words first (toSave)
                shared = new Body("", side.base.files);
                said = null;
            }
        }
        else for (Agreed one : side.others) if (one.store.equals(store) && rev >= one.rev) shared = one.body;
        for (Save own : side.sent) if (own.id.equals(save)) { shared = own.body; said = null; unheard = false; } // its answer got lost: agreed after all
        boolean old = unheard && there.text.equals(side.base.text);
        Body news = unheard ? DraftMerge.merge(new Body(side.base.text, Collections.emptyList()), Body.EMPTY, there).line : there; // without the cleared words
        DraftMerge.Merged merged = DraftMerge.merge(shared, said, mine(), news);
        Body now = merged.line;
        List<TodoPost.Item> apart = new ArrayList<>();
        if (merged.apart != null) {
            for (TodoPost.Item item : line.files()) if (item.pickChat == null && (item.pc == null ? TodoPost.Item.AUDIO.equals(item.kind) && item.here() : merged.apart.has(DraftMerge.id(item.pc)))) apart.add(item);
            if (!line.apart(place, merged.apart.text, apart)) { // no room for an entry: rather in the line than lost
                List<Map<String, Object>> files = new ArrayList<>(now.files);
                files.addAll(merged.apart.files);
                now = new Body(now.text + "\n" + merged.apart.text, files);
                apart.clear();
            }
        }
        agree(side, store, rev, there);
        if (old) side.cleared = true; // until this side saved
        show(now, apart);
        line.keep();
    }

    /** The last recording left with `went`: what was said about one is no longer true. */
    static boolean silent(List<TodoPost.Item> files, List<TodoPost.Item> went) {
        return went.stream().anyMatch(item -> TodoPost.Item.AUDIO.equals(item.kind)) && files.stream().noneMatch(item -> TodoPost.Item.AUDIO.equals(item.kind));
    }

    /** The line is `now`; `apart` left it for entries of their own. */
    private void show(Body now, List<TodoPost.Item> apart) {
        List<TodoPost.Item> came = new ArrayList<>(), went = new ArrayList<>(apart);
        Set<String> stand = new HashSet<>();
        for (TodoPost.Item item : line.files()) {
            if (item.pickChat != null || item.pc == null || apart.contains(item)) continue;
            if (now.has(DraftMerge.id(item.pc))) stand.add(DraftMerge.id(item.pc)); else went.add(item);
        }
        for (Map<String, Object> file : now.files) if (stand.add(DraftMerge.id(file))) came.add(TodoPost.Item.onPc(file));
        if (!now.text.equals(line.text()) || !came.isEmpty() || !went.isEmpty()) line.show(now.text, came, went);
    }

    /** The PC has `body`, but for the files it names as missing: recordings of this phone go up again. False when it missed one. */
    private boolean agreed(Map<String, Object> answer, Body body) {
        Set<Object> missing = new HashSet<>(answer.get("missing") instanceof List ? (List<?>) answer.get("missing") : Collections.emptyList());
        List<Map<String, Object>> there = new ArrayList<>();
        for (Map<String, Object> file : body.files) if (!missing.contains(DraftMerge.id(file))) there.add(file);
        agree(side(), String.valueOf(Json.str(answer, "store")), Json.num(answer, "rev", 0), new Body(body.text, there));
        List<TodoPost.Item> lost = new ArrayList<>();
        for (TodoPost.Item item : line.files()) {
            if (item.pickChat != null || item.pc == null || !missing.contains(DraftMerge.id(item.pc))) continue;
            if (item.here()) item.pc = null; else lost.add(item);
        }
        if (!lost.isEmpty()) { line.show(line.text(), Collections.emptyList(), lost); line.gone(lost.size()); }
        line.keep();
        return missing.isEmpty();
    }

    private static void agree(Side side, String store, long rev, Body base) {
        if (!store.equals(side.store)) {
            side.others.removeIf(one -> one.store.equals(store));
            if (!side.store.isEmpty() && !side.base.same(Body.EMPTY)) side.others.add(0, new Agreed(side.store, side.rev, side.base));
            while (side.others.size() >= STORES) side.others.remove(side.others.size() - 1);
        }
        if (!store.equals(side.store) || rev != side.rev) { side.said = null; side.heard.clear(); side.used = side.cleared = false; }
        side.store = store;
        side.rev = rev;
        side.base = base;
        side.sent.clear();
    }

    // ------------------------------------------------------------------ the round (a worker thread)

    /** Reads, saves and uploads over the link of the company at `at` until both sides agree; true: not through, again later. */
    boolean round(Outbox.Wire wire, String at) throws InterruptedException { return round(wire, at, () -> true); }

    boolean round(Outbox.Wire wire, String at, java.util.function.BooleanSupplier active) throws InterruptedException {
        AtomicReference<Long> begun = new AtomicReference<>();
        main.run(() -> begun.set(generation));
        Round round = new Round(wire, at, begun.get(), active);
        try {
            while (round.step()) { /* until nothing is left */ }
            return false;
        } catch (Left forgotten) {
            return false;
        } catch (Outbox.Refused older) {
            main.run(() -> { if (generation == round.begun) off = true; });
            return false;
        } catch (Outbox.Waiting | RuntimeException waits) {
            main.run(() -> stale = true); // a save may have arrived all the same
            return true;
        }
    }

    private final class Round {
        private final Outbox.Wire wire;
        private final String at;
        private final long begun;
        private final java.util.function.BooleanSupplier active;
        private int misses;

        Round(Outbox.Wire wire, String at, long begun, java.util.function.BooleanSupplier active) {
            this.wire = wire; this.at = at; this.begun = begun; this.active = active;
        }

        /** One step towards the PC; false when nothing is left to do. */
        boolean step() throws Outbox.Waiting, Outbox.Refused, InterruptedException {
            if (words()) return true;
            TodoPost.Item sound = on(() -> ready(at) && mine().files.size() < FILES_MAX ? next() : null);
            if (sound == null) { on(() -> { if (ready(at)) measure(); return null; }); return false; }
            upload(sound);
            return true;
        }

        /** The PC's line when it may be another one, then this one's words and uploaded files; whether something was saved. */
        private boolean words() throws Outbox.Waiting, Outbox.Refused, InterruptedException {
            boolean read = on(() -> { boolean due = ready(at) && stale; if (due) stale = false; return due; }); // an event from now on makes it stale again
            if (read) {
                Map<String, Object> theirs = object(wire.call("tasks.draft", Json.map()));
                on(() -> { if (ready(at)) take(theirs); else stale = true; return true; });
            }
            AtomicReference<Body> body = new AtomicReference<>();
            Map<String, Object> params = on(() -> {
                if (!ready(at)) return null;
                Body now = side().toSave(mine());
                if (now.same(side().base) || now.text.length() > TEXT_MAX || now.files.size() > FILES_MAX) return null;
                Save save = new Save(TodoPost.uploadId(), now);
                Side side = side();
                side.sent.add(save);
                if (side.sent.size() > SENT_MAX) side.sent.remove(0);
                line.keep(); // the app may end before the answer
                body.set(now);
                return Json.map("store", side.store, "rev", side.rev, "save", save.id, "text", now.text, "attachments", refs(now.files));
            });
            if (params == null) return false;
            Map<String, Object> answer = object(wire.call("tasks.saveDraft", params));
            boolean whole = on(() -> {
                if (Boolean.TRUE.equals(answer.get("saved"))) return agreed(answer, body.get());
                if (ready(at)) take(answer); else stale = true;
                return true;
            });
            if (!whole && ++misses > 2) throw new Outbox.Waiting(); // a PC that loses what it just took
            return true;
        }

        private void upload(TodoPost.Item item) throws Outbox.Waiting, Outbox.Refused, InterruptedException {
            File file = new File(item.path);
            String id = null;
            boolean chat = item.pickChat != null && !item.pickChat.isEmpty();
            try (InputStream in = new FileInputStream(file)) {
                if (chat) {
                    if (item.pickRef == null || item.pickRef.trim().isEmpty()) throw new Stop();
                    try { Outbox.checkLink(wire); }
                    catch (Outbox.Refused unavailable) { throw new Stop(); }
                }
                id = Outbox.store((method, piece) -> {
                    words();
                    if (!on(() -> isFor(at) && line.files().contains(item) && (item.pickChat == null || !line.held()))) throw new Stop();
                    if (chat) {
                        piece.put("conversationId", item.pickChat);
                        BubbleNow.target(piece, item.pickRef);
                    }
                    try { return wire.call(method, piece); }
                    catch (Outbox.Refused refused) { throw new Stop(); }
                }, in, file.length(), item.name, item.mime);
            } catch (Stop | IOException unsent) { /* it stays as it is */ }
            String fileId = id;
            on(() -> {
                if (!line.files().contains(item) || !isFor(at)) return true;
                if (fileId == null) { stay.add(item); return true; }
                Map<String, Object> pc = Json.map("fileId", fileId, "name", item.name, "mime", item.mime, "size", item.bytes);
                if (item.durationMs > 0) pc.put("durationMs", item.durationMs);
                item.pc = pc;
                line.keep();
                return true;
            });
        }

        /** `job` on the main thread; Left when the phone forgot its company since the round began. */
        private <T> T on(Supplier<T> job) throws InterruptedException {
            AtomicReference<T> out = new AtomicReference<>();
            AtomicReference<Boolean> left = new AtomicReference<>(false);
            main.run(() -> { if (generation != begun || !active.getAsBoolean()) left.set(true); else out.set(job.get()); });
            if (left.get()) throw new Left();
            return out.get();
        }
    }

    // ------------------------------------------------------------------ the frames

    private static List<Object> refs(List<Map<String, Object>> files) {
        List<Object> out = new ArrayList<>();
        for (Map<String, Object> file : files) {
            Map<String, Object> ref = Json.map("fileId", DraftMerge.id(file));
            String name = Json.str(file, "name");
            name = name == null ? "" : name.replaceAll("\\s+", " ").trim();
            if (!name.isEmpty()) ref.put("name", name.substring(0, Math.min(NAME_MAX, name.length())));
            if (file.get("durationMs") instanceof Number) ref.put("durationMs", file.get("durationMs"));
            out.add(ref);
        }
        return out;
    }

    private static Map<String, Object> write(Body body, String key, String value) { return Json.map(key, value, "text", body.text, "files", body.files); }

    private static Body read(Map<String, Object> json, String files) { return new Body(Json.str(json, "text"), objects(json.get(files))); }

    @SuppressWarnings("unchecked") // Json's objects have text keys
    private static Map<String, Object> object(Object value) { return value instanceof Map ? (Map<String, Object>) value : new LinkedHashMap<>(); }

    private static List<Map<String, Object>> objects(Object value) {
        List<Map<String, Object>> out = new ArrayList<>();
        if (value instanceof List) for (Object one : (List<?>) value) if (one instanceof Map) out.add(object(one));
        return out;
    }
}
