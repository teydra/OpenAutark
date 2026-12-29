// Owns: the friends of this person while this phone speaks for them (29.12.2026): what each device may say, and what goes out to whom.
//   A device of the person's own list says `row` (a friend) and `copy` (a line written there). A live device of a friend says `line`,
//   `list` (their own device list) and `call`. Every other word from anybody is refused, and it is asked anew for each message.
// The words are FriendSaid of the desktop's shared/model/friends.ts. A friend's device never gets a link, so nothing but these words
// reaches this phone from it, and nothing here gives them to an agent.
// Never: the files (FriendBook, FriendOwed), how a message travels (FriendPost), how two people find each other (FriendMeet).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;

import java.io.UncheckedIOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.LongSupplier;
import java.util.function.Supplier;
import java.util.regex.Pattern;

public final class Friends implements FriendPost.To {
    static final int TEXT_MAX = 4_000;
    static final long RING_MS = 30_000;
    /** So long the end of a call may be under way: it goes the same way as the ring, or it could come before it. */
    private static final int END_SECONDS = 120;
    static final int SDP_MAX = 60_000;
    private static final int PAGE = 60, LAST_MAX = 200, ANY_ID_MAX = 200;
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{1,64}");
    private static final List<String> STEPS = Arrays.asList("ring", "take", "offer", "answer", "end");
    private static final List<String> ENDS = Arrays.asList("hung", "declined", "taken", "busy", "blocked");

    /** What the rest of the app hears, on the thread of My ID. */
    public interface Around {
        /** The list of friends is another now. */
        void changed();
        /** The lines with this friend changed. `came`: one of theirs is new. */
        void lines(String friend, FriendBook.Said came);
        /** FriendCalled. */
        void called(Map<String, Object> call);
    }

    private final FriendBook book;
    private final FriendOwed owed;
    private final Supplier<DeviceList> own;
    private final String key;
    private final LongSupplier clock;
    private final Around around;
    private FriendPost post = FriendPost.NONE;
    private Set<String> heard = Collections.emptySet();
    private Map<String, Object> ring;
    private long rang;

    /** `own`: the person's list as it is right now; `key`: this phone's key in it. */
    Friends(Disk disk, Supplier<DeviceList> own, String key, LongSupplier clock, Around around) {
        String root = own.get().standing().root;
        this.book = new FriendBook(disk, root);
        this.owed = new FriendOwed(disk, root);
        this.own = own;
        this.key = key;
        this.clock = clock;
        this.around = around;
    }

    /** From now on messages come and go; what nobody confirmed is said again. */
    void opens(FriendPost post) {
        this.post = post;
        listen();
        for (FriendRow row : book.rows()) for (String device : row.devices()) waitingLines(row.id, device);
        for (String device : owed.devices()) {
            if (heard.contains(device)) for (String ref : owed.of(device)) say(device, ref);
            else owed.forget(device);
        }
        listed();
    }

    void close() { post.close(); post = FriendPost.NONE; }

    // ------------------------------------------------------------------ who is who

    private String root() { return own.get().standing().root; }

    private Set<String> ownOthers() {
        DeviceList.Standing standing = own.get().standing();
        if (standing.finished != null || !standing.in.contains(key)) return Collections.emptySet();
        Set<String> others = new HashSet<>(standing.in);
        others.remove(key);
        return others;
    }

    private void listen() {
        Set<String> now = new HashSet<>(ownOthers());
        for (FriendRow row : book.rows()) now.addAll(row.devices());
        if (now.equals(heard)) return;
        for (String gone : FriendRow.less(heard, now)) { post.forget(gone); owed.forget(gone); }
        heard = now;
        post.listen(now);
    }

    /** The person's own list may be another: the friends hear it, and a new device of this person every friend. */
    void listed() {
        listen();
        Set<String> others = ownOthers();
        for (String device : others) if (!owed.knows(device)) for (FriendRow row : book.rows()) owe(device, "row " + row.id);
        owed.knowsOnly(others);
        tell();
        owed.keep();
    }

    /** Every device of a friend that does not have the own list as it is now is owed it; one that is new here, the waiting lines too. */
    private void tell() {
        String list = Line.digestOf(own.get().entries);
        for (FriendRow row : book.rows()) for (String device : row.devices()) {
            String told = owed.told(device);
            if (list.equals(told)) continue;
            owe(device, "list");
            owed.tells(device, list);
            if (told != null) continue;
            waitingLines(row.id, device);
            for (String ref : owed.of(device)) if (ref.startsWith("line ")) say(device, ref);
        }
    }

    // ------------------------------------------------------------------ what goes out

    /** The words of a ref as they are now; null: there is nothing to say any more. */
    private Map<String, Object> bodyOf(String ref) {
        String[] parts = ref.split(" ");
        if (parts[0].equals("list")) return Json.map("w", "list", "list", Line.maps(own.get().entries));
        if (parts.length < 2) return null;
        if (parts[0].equals("row")) return book.row(parts[1]) == null ? null : Json.map("w", "row", "row", book.row(parts[1]).map());
        FriendBook.Said line = parts.length == 3 ? book.line(parts[1], parts[2]) : null;
        if (line == null || !line.mine) return null;
        return parts[0].equals("line") ? Json.map("w", "line", "text", line.text) : Json.map("w", "copy", "friend", parts[1], "text", line.text);
    }

    private static String hash(String text) { return Crypto.hex(Crypto.sha256(Crypto.utf8(text))).substring(0, 32); }

    /** The id is the line's own, else it follows from the words: said again it is the same message, changed it is another. */
    private static String idOf(String ref, Map<String, Object> body) {
        String[] parts = ref.split(" ");
        return parts.length == 3 ? parts[2] : hash(Json.write(body));
    }

    private static Map<String, Object> said(String id, long at, Map<String, Object> body) { return Json.map("kind", "friend", "id", id, "at", at, "body", body); }

    private void say(String device, String ref) {
        Map<String, Object> body = bodyOf(ref);
        if (body == null) { owed.done(device, ref); return; }
        String[] parts = ref.split(" ");
        String id = idOf(ref, body);
        long at = parts.length == 3 ? book.line(parts[1], parts[2]).at : clock.getAsLong();
        post.send(device, id, said(id, at, body), 0); // what it does not take now stays owed, and the next start says it again
    }

    /** Also when it is owed already: the words behind the ref may be others now. */
    private void owe(String device, String ref) {
        owed.add(device, ref);
        say(device, ref);
    }

    private void waitingLines(String friend, String device) {
        for (FriendBook.Said line : book.lines(friend)) if (line.mine && !line.got) owed.add(device, "line " + friend + " " + line.id);
    }

    /** The friend's row to the person's own other devices. */
    private void spread(String friend) { for (String device : ownOthers()) owe(device, "row " + friend); }

    @Override public void sent(String device, String id) {
        for (String ref : owed.of(device)) {
            Map<String, Object> body = bodyOf(ref);
            if (body != null && !idOf(ref, body).equals(id)) continue;
            owed.done(device, ref);
            String[] parts = ref.split(" ");
            if (parts[0].equals("line") && book.got(parts[1], parts[2])) around.lines(parts[1], null);
        }
        owed.keep();
    }

    // ------------------------------------------------------------------ what comes in

    @Override public FriendPost.Read reads(String from, Map<String, Object> msg) {
        Object id = msg.get("id");
        if (!"friend".equals(msg.get("kind")) || !(id instanceof String) || ((String) id).isEmpty() || ((String) id).length() > ANY_ID_MAX
            || FriendRow.whole(msg.get("at")) < 0 || !(msg.get("body") instanceof Map)) return FriendPost.Read.REFUSED;
        Map<?, ?> body = (Map<?, ?>) msg.get("body");
        String word = String.valueOf(body.get("w"));
        if ((word.equals("line") || word.equals("copy")) && !isId(id)) return FriendPost.Read.REFUSED; // it becomes the line's own id
        try {
            boolean ok = false;
            if (ownOthers().contains(from)) {
                if (word.equals("row")) ok = row(body.get("row"));
                else if (word.equals("copy")) ok = copy((String) id, FriendRow.whole(msg.get("at")), body);
            } else {
                FriendRow friend = book.friendWith(from);
                if (friend == null) return FriendPost.Read.REFUSED;
                if (word.equals("line")) ok = line(friend, (String) id, FriendRow.whole(msg.get("at")), body.get("text"));
                else if (word.equals("list")) ok = list(friend, body.get("list"));
                else if (word.equals("call")) ok = called(friend, from, body);
            }
            return ok ? FriendPost.Read.KEPT : FriendPost.Read.REFUSED;
        } catch (UncheckedIOException notNow) { return FriendPost.Read.LATER; }
    }

    static boolean isId(Object value) { return value instanceof String && ID.matcher((String) value).matches(); }
    private static boolean isText(Object value) { return value instanceof String && !((String) value).trim().isEmpty() && ((String) value).length() <= TEXT_MAX; }

    private boolean line(FriendRow friend, String id, long at, Object text) {
        if (!isText(text)) return false;
        FriendBook.Said line = new FriendBook.Said(id, Math.min(at, clock.getAsLong()), (String) text, false); // a clock that runs ahead makes no line of tomorrow
        if (book.add(friend.id, line, false)) around.lines(friend.id, line);
        return true;
    }

    private boolean list(FriendRow friend, Object value) {
        DeviceList given = FriendRow.listOf(friend.id, value, Signatures::fits);
        if (given == null) return false;
        DeviceList both = friend.list.joined(given.entries);
        if (both == friend.list) return true;
        book.put(friend.with(both));
        listen();
        tell();
        owed.keep();
        return true;
    }

    private boolean called(FriendRow friend, String from, Map<?, ?> body) {
        Map<String, Object> call = stepOf(body);
        if (call == null) return false;
        Map<String, Object> told = Json.map("id", friend.id, "name", friend.name, "device", from);
        told.putAll(call);
        if ("ring".equals(call.get("do"))) { ring = told; rang = clock.getAsLong(); }
        else if ("end".equals(call.get("do"))) over(call.get("call"));
        around.called(told);
        return true;
    }

    private void over(Object call) { if (ring != null && ring.get("call").equals(call)) ring = null; }

    /** The friend was removed: what rings of theirs ends here, and the page hears it. */
    private void hushed(String friend) {
        if (ring == null || !ring.get("id").equals(friend)) return;
        Map<String, Object> end = Json.map("id", friend, "name", ring.get("name"), "device", ring.get("device"), "call", ring.get("call"), "do", "end", "why", "hung");
        ring = null;
        around.called(end);
    }

    /** The step in this message with its known fields; null: it is none. */
    private static Map<String, Object> stepOf(Map<?, ?> body) {
        Object step = body.get("do"), sdp = body.get("sdp"), why = body.get("why");
        if (!isId(body.get("call")) || !STEPS.contains(step) || sdp != null && !(sdp instanceof String && ((String) sdp).length() <= SDP_MAX) || why != null && !ENDS.contains(why)) return null;
        if ((step.equals("offer") || step.equals("answer")) && sdp == null) return null;
        Map<String, Object> call = Json.map("call", body.get("call"), "do", step);
        if (sdp != null) call.put("sdp", sdp);
        if (why != null) call.put("why", why);
        return call;
    }

    private boolean row(Object value) {
        FriendRow given = FriendRow.of(value, root(), Signatures::fits);
        if (given == null) return false;
        FriendRow held = book.row(given.id);
        if (held == null && !given.gone && book.count() >= FriendRow.MAX_FRIENDS) return false;
        FriendRow now = held == null ? given : held.joined(given);
        if (now == held) return true;
        book.put(now);
        listen();
        if (now.gone) hushed(now.id);
        tell();
        owed.keep();
        around.changed();
        return true;
    }

    private boolean copy(String id, long at, Map<?, ?> body) {
        Object friend = body.get("friend");
        if (!(friend instanceof String) || book.friend((String) friend) == null || !isText(body.get("text"))) return false;
        FriendBook.Said line = new FriendBook.Said(id, Math.min(at, clock.getAsLong()), (String) body.get("text"), true);
        if (book.add((String) friend, line, true)) around.lines((String) friend, null); // the device it was written on waits for the friend
        return true;
    }

    // ------------------------------------------------------------------ adding and removing

    /** Whether one more, or this one again, has a place. */
    boolean room(String id) { return book.friend(id) != null || !full(); }
    boolean full() { return book.count() >= FriendRow.MAX_FRIENDS; }

    /** Two people have proved themselves to each other, the friend with the device `key`. Null: it does not hold, or there is no room; else
     *  the friend's name here. */
    String add(String id, String key, Object name, Object chain, Map<String, Object> theirs, Map<String, Object> mine) {
        DeviceList list = id.equals(root()) ? null : FriendRow.listOf(id, chain, Signatures::fits);
        if (list == null || !room(id)) return null;
        String plain = Notes.plain(name);
        if (plain == null) plain = spaced(PersonProof.numberOf(PersonProof.longOf(id)));
        FriendRow held = book.row(id);
        if (held != null) list = held.list.joined(list.entries);
        if (list.standing().finished != null || !list.standing().in.contains(key)) return null;
        boolean again = held != null && !held.gone;
        FriendRow row = new FriendRow(id, held == null ? 1 : again ? held.n : held.n + 1, plain, clock.getAsLong(), false,
            theirs == null && again ? held.theirs : theirs, mine == null && again ? held.mine : mine, list);
        book.put(row);
        listen();
        for (String device : row.devices()) owed.tells(device, null); // this adding may have begun with an older list than this one
        tell();
        spread(id);
        owed.keep();
        around.changed();
        return plain;
    }

    static String spaced(String number) { return number.length() != 9 ? number : number.substring(0, 3) + " " + number.substring(3, 6) + " " + number.substring(6); }

    /** The friend's note came back after they had been added. */
    void noted(Map<String, Object> note) {
        FriendRow row = note.get("me") instanceof String ? book.friend((String) note.get("me")) : null;
        Map<String, Object> holds = row == null ? null : FriendRow.note(note, row.id, root());
        if (holds == null || row.theirs != null) return;
        book.put(row.withTheirs(holds));
        spread(row.id);
        owed.keep();
    }

    /** The other side is not told: what they write from now on stays unconfirmed with them. */
    void remove(String id) {
        FriendRow row = book.friend(id);
        if (row == null) return;
        book.put(row.removed(clock.getAsLong()));
        hushed(id);
        listen();
        spread(id);
        owed.keep();
        around.changed();
    }

    // ------------------------------------------------------------------ the screen

    /** Null: there is no such friend, the text is none, or the id is somebody else's. */
    Map<String, Object> send(String friend, String id, String text) {
        FriendRow row = book.friend(friend);
        if (row == null || !isId(id) || !isText(text)) return null;
        FriendBook.Said held = book.line(friend, id);
        if (held != null) return held.mine ? lineOf(held) : null;
        FriendBook.Said line = new FriendBook.Said(id, clock.getAsLong(), text, true);
        book.add(friend, line, false);
        for (String device : row.devices()) owe(device, "line " + friend + " " + id);
        for (String device : ownOthers()) owe(device, "copy " + friend + " " + id);
        owed.keep();
        around.lines(friend, null);
        return lineOf(line);
    }

    /** False: there is no such friend, or the step is none. `to`: this one device of theirs; null: every one. */
    boolean call(String friend, Map<?, ?> given, String to) {
        FriendRow row = book.friend(friend);
        Map<String, Object> step = stepOf(given);
        if (row == null || step == null || to != null && !row.devices().contains(to)) return false;
        Object what = step.get("do");
        if (!what.equals("ring") && !what.equals("offer")) over(step.get("call")); // taken or refused here: it rings no more
        Map<String, Object> body = Json.map("w", "call");
        body.putAll(step);
        String id = hash(Json.write(body));
        long until = post.seconds() + (what.equals("take") || what.equals("end") ? END_SECONDS : RING_MS / 1000);
        for (String device : to == null ? row.devices() : Collections.singleton(to)) post.send(device, id, said(id, clock.getAsLong(), body), until);
        return true;
    }

    /** The ring that is still ringing, or null. */
    Map<String, Object> ringing() { return ring == null || clock.getAsLong() - rang >= RING_MS ? null : ring; }

    /** False: it was all seen already. */
    boolean read(String friend) {
        if (book.friend(friend) == null || !book.saw(friend)) return false;
        around.changed();
        return true;
    }

    String nameOf(String friend) { return book.friend(friend) == null ? null : book.friend(friend).name; }

    /** `Friend` for each, the one with the newest line first. */
    List<Object> all() {
        List<FriendRow> rows = new ArrayList<>();
        for (FriendRow row : book.rows()) if (!row.gone) rows.add(row);
        rows.sort((one, other) -> Long.compare(newest(other), newest(one)));
        List<Object> all = new ArrayList<>();
        for (FriendRow row : rows) {
            Map<String, Object> friend = Json.map("id", row.id, "name", row.name);
            List<FriendBook.Said> lines = book.lines(row.id);
            if (!lines.isEmpty()) {
                FriendBook.Said last = lines.get(lines.size() - 1);
                Map<String, Object> shown = Json.map("at", last.at, "text", cut(last.text));
                if (last.mine) shown.put("mine", true);
                friend.put("last", shown);
            }
            int unread = book.unread(row.id);
            if (unread > 0) friend.put("unread", unread);
            all.add(friend);
        }
        return all;
    }

    private long newest(FriendRow row) {
        List<FriendBook.Said> lines = book.lines(row.id);
        return lines.isEmpty() ? row.at : Math.max(row.at, lines.get(lines.size() - 1).at);
    }

    private static String cut(String text) {
        if (text.length() <= LAST_MAX) return text;
        return text.substring(0, Character.isHighSurrogate(text.charAt(LAST_MAX - 1)) ? LAST_MAX - 1 : LAST_MAX);
    }

    private static Map<String, Object> lineOf(FriendBook.Said line) {
        Map<String, Object> to = Json.map("id", line.id, "at", line.at, "text", line.text);
        if (line.mine) to.put("mine", true);
        if (line.got) to.put("got", true);
        return to;
    }

    /** FriendChat: the newest lines, or those before the line `before`; null: there is no such friend. */
    Map<String, Object> chat(String friend, String before) {
        if (book.friend(friend) == null) return null;
        List<FriendBook.Said> lines = book.lines(friend);
        int end = lines.size();
        if (before != null) for (end = 0; end < lines.size() && !lines.get(end).id.equals(before);) end++;
        if (before != null && end == lines.size()) end = 0;
        int from = Math.max(0, end - PAGE);
        List<Object> page = new ArrayList<>();
        for (FriendBook.Said line : lines.subList(from, end)) page.add(lineOf(line));
        Map<String, Object> chat = Json.map("lines", page);
        if (from > 0) chat.put("more", true);
        return chat;
    }
}
