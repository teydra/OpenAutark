// Owns: which company the bubble's unsent draft belongs to, and what of it a restart needs besides the words (state/restore, in the
// same draft.json as the words). The draft is the bubble's alone: nothing of it reaches a PC before he sends it (29.12.2026; before
// that it was one line with the Tasks page, and DraftHandover settles what is left of that). It is pinned to its company with the first
// letter, so one company's words never go to another's PC.
// A file picked for a chat is private to that chat: it is parked here, outside the editable line, until its owner opens that row.
// A file can stand on the PC only (from the shared line): its id stays with the draft and goes with its Send.
// All of it belongs to the main thread; place is read from a send's thread, too. Pure, so a host test pins it.
// Never: Android classes, a send, or the words in a log.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

final class DraftHome {
    /** The bubble's line (the main thread). */
    interface Line {
        String text();
        List<TodoPost.Item> files();
        default boolean hasShots() { return false; }
        /** Nothing may leave it now: it is being sent. */
        boolean held();
        /** Files of the draft that stand on the PC only. */
        void came(List<TodoPost.Item> files);
        /** Its words and files stand in Tasks and leave it. */
        void left();
        /** The line and state() go to the phone's disk. */
        void keep();
    }

    private final Line line;
    private final DraftHandover before;
    /** The company the draft belongs to; read from a send's thread, too. */
    private volatile String place;
    /** Empty string records a recovered/offline draft with no proven source. Never guess its company. */
    private static final String UNKNOWN = "";
    private boolean hadDraft;
    // Private attachment metadata is parked outside the editable line until its owner opens that row.
    private final List<Map<String, Object>> parked = new ArrayList<>();
    /** Recordings with a copy on the PC by their sound's file name, until they are back in the line (known, back). */
    private final Map<String, Map<String, Object>> awaited = new LinkedHashMap<>();
    private boolean back;

    DraftHome(Line line, DraftHandover.Main main) {
        this.line = line;
        before = new DraftHandover(new DraftHandover.Draft() {
            @Override public boolean held(String at) { return line.held() || !back && DraftHome.this.isFor(at); }
            @Override public boolean isFor(String at) { return DraftHome.this.isFor(at); }
            @Override public String text() { return line.text(); }
            @Override public Set<String> files() {
                Set<String> ids = new HashSet<>();
                for (TodoPost.Item item : line.files()) if (item.pc != null) ids.add(item.onPc());
                return ids;
            }
            @Override public boolean more() {
                if (parked() || line.hasShots()) return true;
                for (TodoPost.Item item : line.files()) if (item.pickChat != null || item.pc == null) return true;
                return false;
            }
            @Override public void left() { line.left(); hadDraft = hasDraft(); }
            @Override public void keep() { line.keep(); }
        }, main);
    }

    private boolean hasDraft() { return parked() || !line.text().isEmpty() || !line.files().isEmpty() || line.hasShots(); }

    /** Pin before saving, including the first keystroke. Never relabel a nonempty line. */
    void edited(String at) {
        boolean has = hasDraft();
        if (has && !hadDraft) place = at == null ? UNKNOWN : at;
        hadDraft = has;
    }

    /** Keep the persisted origin; a legacy draft with no proven origin is not a blank draft. */
    void restored() {
        hadDraft = hasDraft();
        if (hadDraft && place == null) place = UNKNOWN;
    }

    boolean maySubmit(String at) { return !hasDraft() || at != null && !at.isEmpty() && isFor(at); }

    String origin() { return place; }

    /** Whether the draft, and the PC's ids of its files, are `company`'s (any thread). */
    boolean isFor(String company) { return company != null && company.equals(place); }

    /** Pin a new pick even when the link is down and there is no text. Don't mix companies. */
    boolean bindPick(String company) {
        if (company == null || company.isEmpty()) return false;
        if (place == null || !hasDraft()) place = company;
        return isFor(company);
    }

    /** The PC's file of a recording that comes back from the disk, or that he deleted (then it does not come back), or null when there is none. */
    Map<String, Object> known(String fileName) { return awaited.remove(fileName); }

    /** The recordings of before are back in the line; what this phone lost of them still stands on the PC. */
    void back() {
        if (back) return;
        back = true;
        List<TodoPost.Item> came = new ArrayList<>();
        for (Map<String, Object> file : awaited.values()) came.add(TodoPost.Item.onPc(file));
        awaited.clear();
        if (!came.isEmpty()) { line.came(came); line.keep(); }
    }

    /** The phone forgot a company. */
    void forget() {
        parked.clear();
        awaited.clear();
        before.forget();
        place = null;
        hadDraft = false;
    }

    // ------------------------------------------------------------------ what is left of the shared line (DraftHandover)

    void linked() { before.linked(); }

    boolean unsettled(String at) { return before.due(at); }

    /** On a worker thread; true: not through, again later. */
    boolean settle(Outbox.Wire wire, String at) throws InterruptedException { return before.settle(wire, at); }

    Map<String, Object> agreed(String company) { return before.agreed(company); }

    void sent(Map<String, Object> state) { before.sent(place, state); }

    // ------------------------------------------------------------------ the disk

    /** What a restart needs besides the words (draft.json), or null when there is nothing. */
    Map<String, Object> state() {
        Map<String, Object> sides = before.write(), up = new LinkedHashMap<>(awaited);
        List<Object> here = new ArrayList<>(), picks = new ArrayList<>(parked);
        boolean waits = hasDraft(); // anything the phone has not sent yet keeps its company
        for (TodoPost.Item item : line.files()) {
            if (item.pickChat != null) { picks.add(pick(item)); continue; }
            if (item.pc == null) continue;
            if (item.here()) up.put(new File(item.path).getName(), item.pc); else here.add(item.pc);
        }
        if (sides.isEmpty() && up.isEmpty() && here.isEmpty() && (place == null || !waits)) return null;
        Map<String, Object> state = Json.map("sides", sides, "up", up, "here", here);
        if (!picks.isEmpty()) state.put("picks", picks);
        if (place != null) state.put("place", place);
        return state;
    }

    /** state() of before the restart (may be null): the files that are on the PC only, for the line. */
    List<TodoPost.Item> restore(Map<String, Object> state) {
        List<TodoPost.Item> here = new ArrayList<>();
        if (state == null) return here;
        place = Json.str(state, "place");
        if (place != null && !place.isEmpty()) parked.addAll(DraftHandover.objects(state.get("picks")));
        before.read(state.get("sides"));
        for (Map.Entry<String, Object> one : DraftHandover.object(state.get("up")).entrySet()) awaited.put(one.getKey(), DraftHandover.object(one.getValue()));
        for (Map<String, Object> file : DraftHandover.objects(state.get("here"))) here.add(TodoPost.Item.onPc(file));
        return here;
    }

    // ------------------------------------------------------------------ files picked for one chat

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
        for (Iterator<Map<String, Object>> it = parked.iterator(); it.hasNext();) {
            Map<String, Object> pick = it.next();
            String kind = Json.str(pick, "kind"), name = Json.str(pick, "name"), chat = Json.str(pick, "chat");
            boolean task = Boolean.TRUE.equals(pick.get("task"));
            String ref = Json.str(pick, "chatRef");
            if (!Objects.equals(ref, row == null ? null : row.chatRef)) continue;
            String published = Json.str(pick, "roomPublished");
            if (!Objects.equals(published, row == null ? null : row.roomPublished)) continue;
            if (!(row == null ? "" : row.id).equals(chat) || task != (row != null && row.task)) continue;
            File file = outbox.picked(Json.str(pick, "file"), Json.num(pick, "size", -1));
            it.remove();
            if (file == null || name == null || !(TodoPost.Item.FILE.equals(kind) || TodoPost.Item.PHOTO.equals(kind) || TodoPost.Item.AUDIO.equals(kind))) continue;
            TodoPost.Item item = new TodoPost.Item(kind, file.getPath(), name, Json.str(pick, "mime"), file.length(), 0,
                    chat, task, Json.str(pick, "title"), null, ref, published);
            if (pick.get("pc") instanceof Map) item.pc = DraftHandover.object(pick.get("pc"));
            here.add(item);
        }
        return here;
    }

    /** The last recording left with `went`: what was said about one is no longer true. */
    static boolean silent(List<TodoPost.Item> files, List<TodoPost.Item> went) {
        return went.stream().anyMatch(item -> TodoPost.Item.AUDIO.equals(item.kind)) && files.stream().noneMatch(item -> TodoPost.Item.AUDIO.equals(item.kind));
    }
}
