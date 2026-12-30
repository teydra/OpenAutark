// Owns: host checks of what becomes of a draft from the time of one shared line (DraftHandover), with a PC and a bubble made here:
// whatever answer gets lost, whichever side is older, a text stands in the bubble or in Tasks, and once wherever that is certain.
// The same cases as apps/desktop/test/unit/tasks-page/line-handover.test.ts where both sides decide. Also the wiring in TodoButton.
// Never: a phone or a PC.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class DraftHandoverTest {
    private static final String A = "http://127.0.0.1:47920", B = "http://127.0.0.1:47921";
    private static final String PHONE = "up_0123456789abcdef0123456789abcdef", PAGE = "up_0123456789abcdefg";
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static void equal(Object want, Object is, String what) { check(want.equals(is), what + ": " + is + " instead of " + want); }

    /** The PC's old row as runtime/tasks keeps it: a save that empties it is taken, any other is not known any more (`old`: is). */
    static final class Pc implements Outbox.Wire {
        String store = "store_1", save = PHONE, text = "";
        long rev = 1;
        List<Object> files = new ArrayList<>();
        final List<String> calls = new ArrayList<>();
        boolean up = true, without, loseAnswer;
        /** Runs once, before the next save is looked at. */
        Runnable before;

        Pc row(long rev, String text, String save, String... ids) {
            this.rev = rev; this.text = text; this.save = save;
            files = new ArrayList<>();
            for (String id : ids) files.add(file(id));
            return this;
        }

        @Override public Object call(String method, Map<String, Object> sent) throws Outbox.Waiting, Outbox.Refused {
            Map<String, Object> params = wired(sent);
            if (!up) throw new Outbox.Waiting();
            calls.add(method);
            if (without) throw new Outbox.Refused("Unknown method", "not_found");
            if (method.equals("tasks.draft")) return wired(state());
            check(method.equals("tasks.saveDraft"), "nothing else is asked: " + method);
            equal("", params.get("text"), "no words go to the PC");
            check(((List<?>) params.get("attachments")).isEmpty(), "and no files");
            if (before != null) { Runnable now = before; before = null; now.run(); }
            boolean same = store.equals(params.get("store")) && rev == Json.num(params, "rev", -1);
            if (same) row(rev + 1, "", (String) params.get("save"));
            Map<String, Object> answer = state();
            answer.put("saved", same);
            if (loseAnswer) { loseAnswer = false; throw new Outbox.Waiting(); }
            return wired(answer);
        }

        private Map<String, Object> state() { return Json.map("store", store, "rev", rev, "save", save, "text", text, "attachments", files); }
        boolean empty() { return text.isEmpty() && files.isEmpty(); }
    }

    static Map<String, Object> file(String id) { return Json.map("fileId", id, "name", id + ".wav", "mime", "audio/wav", "size", 3L); }

    /** As it comes over the link, or from the disk. */
    static Map<String, Object> wired(Map<String, Object> value) {
        try { return Json.object(Json.write(value)); }
        catch (Exception bad) { throw new AssertionError(bad); }
    }

    /** The bubble, and draft.json on the phone's disk. */
    static final class Phone implements DraftHome.Line {
        String text = "", disk;
        final List<TodoPost.Item> files = new ArrayList<>();
        boolean held;
        int left;
        final DraftHome home = new DraftHome(this, Runnable::run);

        /** The app starts (again) with what `disk` holds. */
        static Phone start(String disk) throws Exception {
            Phone phone = new Phone();
            if (disk != null) {
                Map<String, Object> draft = Json.object(disk);
                phone.text = Json.str(draft, "text");
                phone.files.addAll(phone.home.restore(DraftHandover.object(draft.get("sync"))));
            }
            phone.disk = disk;
            phone.home.restored();
            return phone;
        }

        /** As it stood on the phone when the app was updated: `side` in the words of the app before. */
        static Phone updated(String text, Map<String, Object> side) throws Exception {
            Phone phone = start(Json.write(Json.map("text", text, "sync", Json.map("sides", Json.map(A, side), "up", Json.map(), "here", new ArrayList<Object>(), "place", A))));
            phone.home.back();
            return phone;
        }

        @Override public String text() { return text; }
        @Override public List<TodoPost.Item> files() { return new ArrayList<>(files); }
        @Override public boolean held() { return held; }
        @Override public void came(List<TodoPost.Item> more) { files.addAll(more); }
        @Override public void left() { text = ""; files.clear(); left++; }
        @Override public void keep() {
            Map<String, Object> draft = Json.map("text", text), state = home.state();
            if (state != null) draft.put("sync", state);
            disk = Json.write(draft);
        }

        /** The app ends here and starts again. */
        Phone again() throws Exception { Phone next = start(disk); next.home.back(); return next; }
        boolean settled() { return !home.unsettled(A) && (disk == null || !disk.contains("store_1")); }
    }

    /** What the app before wrote for a line both sides have. */
    private static Map<String, Object> side(long rev, String text, String... ids) {
        List<Object> files = new ArrayList<>();
        for (String id : ids) files.add(file(id));
        return Json.map("store", "store_1", "rev", rev, "text", text, "files", files, "sent", new ArrayList<Object>());
    }

    private static Map<String, Object> with(Map<String, Object> side, String key, Object value) { side.put(key, value); return side; }

    public static void main(String[] args) throws Exception {
        rule();
        ownDraft();
        pageDraft();
        movedOn();
        lostAnswer();
        racing();
        unheardSave();
        recordings();
        olderPc();
        otherPlaces();
        waits();
        sends();
        nothingNew();
        wiring();
        System.out.println("DraftHandoverTest: " + assertions + " assertions passed");
    }

    private static void rule() {
        Map<String, Object> row = Json.map("store", "s", "rev", 3.0, "text", "call Ben", "attachments", new ArrayList<Object>());
        Map<String, Object> empty = Json.map("store", "s", "rev", 3.0, "text", "", "attachments", new ArrayList<Object>());
        Map<String, Object> sound = Json.map("store", "s", "rev", 3.0, "text", "", "attachments", List.of(file("fi_1")));
        equal(DraftHandover.Do.KEEP, DraftHandover.decide(row, null, 0, false, false), "nothing agreed: both texts stay");
        equal(DraftHandover.Do.KEEP, DraftHandover.decide(row, "other", 3, false, true), "another store: both stay");
        equal(DraftHandover.Do.DROP, DraftHandover.decide(row, "s", 3, false, false), "the same text, written there: it stays there");
        equal(DraftHandover.Do.WITHDRAW, DraftHandover.decide(row, "s", 3, false, true), "the same text, written here: it stays here");
        equal(DraftHandover.Do.WITHDRAW, DraftHandover.decide(row, "s", 3, true, false), "written on here: the older state there goes");
        equal(DraftHandover.Do.DROP, DraftHandover.decide(row, "s", 2, false, true), "sent, deleted or written on there: that counts");
        equal(DraftHandover.Do.KEEP, DraftHandover.decide(row, "s", 2, true, true), "written on on both sides: both stay");
        equal(DraftHandover.Do.KEEP, DraftHandover.decide(row, "s", 4, false, true), "the PC knows less than was agreed (a restored copy): both stay");
        equal(DraftHandover.Do.KEEP, DraftHandover.decide(empty, "s", 3, true, true), "an empty row has nothing to withdraw");
        equal(DraftHandover.Do.WITHDRAW, DraftHandover.decide(sound, "s", 3, false, true), "a recording alone is not nothing");
    }

    /** The usual case: he wrote or dictated it in the bubble, and it stands in Tasks unsent. */
    private static void ownDraft() throws Exception {
        Phone phone = Phone.updated("water the plants", side(4, "water the plants"));
        Pc pc = new Pc().row(4, "water the plants", PHONE);
        check(phone.home.unsettled(A) && !phone.home.settle(pc, A), "one round is enough");
        check(pc.empty() && phone.text.equals("water the plants") && phone.left == 0, "it leaves Tasks and stays in the bubble");
        check(phone.settled() && phone.home.isFor(A) && phone.again().text.equals("water the plants"), "for good, and also after a restart");
        int calls = pc.calls.size();
        phone.home.linked();
        check(!phone.home.settle(pc, A) && pc.calls.size() == calls, "the PC is not asked again");

        Phone more = Phone.updated("water the plants and the lawn", side(4, "water the plants"));
        pc = new Pc().row(4, "water the plants", PAGE);
        more.home.settle(pc, A);
        check(pc.empty() && more.text.equals("water the plants and the lawn"), "written on here before the update: the whole text stays here, once");
    }

    private static void pageDraft() throws Exception {
        Phone phone = Phone.updated("from the PC", side(4, "from the PC"));
        Pc pc = new Pc().row(4, "from the PC", PAGE);
        phone.home.settle(pc, A);
        check(pc.text.equals("from the PC") && phone.text.isEmpty() && phone.left == 1, "what was typed on the PC stands in Tasks, not in the bubble");
        check(phone.settled() && phone.again().text.isEmpty(), "also after a restart");

        phone = Phone.updated("from here", with(side(4, "from here"), "took", Json.map("store", "store_1", "rev", 4L)));
        phone.home.settle(new Pc().row(4, "from here", PHONE), A);
        check(phone.text.isEmpty(), "the page had made a task of it already");
    }

    private static void movedOn() throws Exception {
        Phone phone = Phone.updated("sent on the PC", side(4, "sent on the PC"));
        Pc pc = new Pc().row(5, "", PAGE);
        phone.home.settle(pc, A);
        check(phone.text.isEmpty() && phone.left == 1, "sent or deleted there while the phone was away: it is not here again");

        phone = Phone.updated("mine, longer", side(4, "mine"));
        pc = new Pc().row(6, "theirs", PAGE);
        phone.home.settle(pc, A);
        check(phone.text.equals("mine, longer") && pc.text.equals("theirs") && phone.left == 0, "two texts: each stays where it was written");

        phone = Phone.updated("mine", with(side(4, "mine"), "used", true));
        phone.home.settle(new Pc().row(5, "", PAGE), A);
        check(phone.text.equals("mine"), "the same words written anew after a send are new words");
    }

    /** The one case that could cost the only copy: the row is empty, and the phone does not know that it emptied it itself. */
    private static void lostAnswer() throws Exception {
        for (int restart = 0; restart < 2; restart++) {
            Phone phone = Phone.updated("the only copy", side(4, "the only copy"));
            Pc pc = new Pc().row(4, "the only copy", PHONE);
            pc.loseAnswer = true;
            check(phone.home.settle(pc, A) && pc.empty() && phone.text.equals("the only copy"), "the answer got lost: again later");
            if (restart == 1) phone = phone.again();
            check(!phone.home.settle(pc, A) && phone.text.equals("the only copy") && phone.left == 0 && phone.settled(), "and the words stay, restart " + restart);
        }
        Phone phone = Phone.updated("the only copy", side(4, "the only copy"));
        Pc pc = new Pc().row(4, "the only copy", PHONE);
        String[] disk = new String[1];
        pc.before = () -> disk[0] = phone.disk;
        phone.home.settle(pc, A);
        check(disk[0] != null && disk[0].contains("\"away\":\"store_1\""), "the mark is on the disk before the PC is asked");
    }

    private static void racing() throws Exception {
        Phone phone = Phone.updated("one", side(4, "one"));
        Pc pc = new Pc().row(4, "one", PHONE);
        pc.before = () -> pc.row(5, "one and two", PAGE);
        phone.home.settle(pc, A);
        check(pc.text.equals("one and two") && phone.text.isEmpty(), "written on there in that very moment: the newer text stands, once");

        Phone sent = Phone.updated("one", side(4, "one"));
        Pc other = new Pc().row(4, "one", PHONE);
        other.before = () -> { sent.text = "one, two"; other.row(5, "one, three", PAGE); };
        sent.home.settle(other, A);
        check(other.text.equals("one, three") && sent.text.equals("one, two"), "on both sides: both stand");
    }

    /** A save whose answer the old app never heard: the PC may have it. */
    private static void unheardSave() throws Exception {
        List<Object> saves = new ArrayList<>(List.of(Json.map("id", PHONE, "text", "said on the way", "files", new ArrayList<Object>())));
        Phone phone = Phone.updated("said on the way", Json.map("store", "", "rev", 0L, "text", "", "files", new ArrayList<Object>(), "sent", saves));
        Pc pc = new Pc().row(1, "said on the way", PHONE);
        phone.home.settle(pc, A);
        check(pc.empty() && phone.text.equals("said on the way"), "it had arrived: once, here");
        phone = Phone.updated("said on the way", with(side(4, "said"), "sent", saves));
        pc = new Pc().row(4, "said", PHONE);
        phone.home.settle(pc, A);
        check(pc.empty() && phone.text.equals("said on the way"), "it had not: the older state there goes");
    }

    /** A recording whose sound is on the PC only stays with the draft, by its id. */
    private static void recordings() throws Exception {
        Map<String, Object> state = Json.map("sides", Json.map(A, side(4, "listen", "fi_1")), "up", Json.map("take_1.wav", file("fi_1")), "here", new ArrayList<Object>(), "place", A);
        Phone phone = Phone.start(Json.write(Json.map("text", "listen", "sync", state)));
        Pc pc = new Pc().row(4, "listen", PHONE, "fi_1");
        check(!phone.home.settle(pc, A) && pc.calls.isEmpty(), "not before the recordings of before are back in the line");
        phone.home.back();
        equal(1, phone.files.size(), "the phone lost the sound: the PC's copy stands in the draft");
        phone.home.settle(pc, A);
        check(pc.empty() && phone.files.size() == 1 && "fi_1".equals(phone.files.get(0).onPc()), "the row goes, the recording stays");
        phone = phone.again();
        check(phone.files.size() == 1 && "fi_1".equals(phone.files.get(0).onPc()), "also after a restart");

        phone = Phone.updated("listen", side(4, "listen", "fi_1"));
        pc = new Pc().row(5, "", PAGE);
        phone.home.settle(pc, A);
        check(phone.text.equals("listen"), "the draft here is no longer what was agreed: it stays");
    }

    private static void olderPc() throws Exception {
        Phone phone = Phone.updated("mine", side(4, "mine"));
        Pc pc = new Pc();
        pc.without = true;
        check(!phone.home.settle(pc, A) && phone.text.equals("mine"), "a PC without the line: nothing happens, and nobody hears of it");
        int calls = pc.calls.size();
        check(!phone.home.settle(pc, A) && pc.calls.size() == calls, "asked once per link");
        pc.without = false;
        pc.row(4, "mine", PHONE);
        phone.home.linked();
        phone.home.settle(pc, A);
        check(pc.empty() && phone.settled(), "after its update it is settled");
    }

    private static void otherPlaces() throws Exception {
        Map<String, Object> side = with(side(4, "on the second PC"), "others", new ArrayList<>(List.of(Json.map("store", "store_0", "rev", 2L, "text", "on the first", "files", new ArrayList<Object>()))));
        Phone phone = Phone.updated("on the second PC", side);
        Pc first = new Pc().row(2, "on the first", PHONE), unknown = new Pc().row(7, "a stranger", PAGE), second = new Pc().row(4, "on the second PC", PHONE);
        first.store = "store_0";
        unknown.store = "store_9";
        phone.home.settle(unknown, A);
        check(unknown.text.equals("a stranger") && phone.text.equals("on the second PC"), "a PC it never met: untouched");
        phone.home.linked();
        phone.home.settle(first, A);
        check(first.empty(), "the older state of this line on the first PC goes");
        check(phone.text.equals("on the second PC"), "its own words stay");
        phone.home.linked();
        phone.home.settle(second, A);
        check(second.empty() && phone.text.equals("on the second PC") && phone.settled(), "each PC's record is settled where it was made");

        phone = Phone.updated("for A", side(4, "for A"));
        Pc b = new Pc();
        check(!phone.home.settle(b, B) && b.calls.isEmpty(), "another company's PC hears nothing");
    }

    private static void waits() throws Exception {
        Phone phone = Phone.updated("mine", side(4, "mine"));
        Pc pc = new Pc().row(4, "mine", PHONE);
        phone.held = true;
        check(!phone.home.unsettled(A) && !phone.home.settle(pc, A) && pc.calls.isEmpty(), "locked, or a send runs: later");
        phone.held = false;
        pc.up = false;
        check(phone.home.settle(pc, A) && phone.text.equals("mine"), "no way there: again later");
        phone.home.forget();
        phone.text = "";
        pc.up = true;
        phone.home.settle(pc, A);
        check(pc.text.equals("mine") && pc.calls.isEmpty(), "a Forget on the phone clears nothing on the PC");
    }

    /** Sent before the PC was met: under the agreed id, so the row there and this send make one task. */
    private static void sends() throws Exception {
        Phone phone = Phone.updated("mine", side(4, "mine"));
        Map<String, Object> line = phone.home.agreed(A);
        check(line != null && "store_1".equals(line.get("store")) && Long.valueOf(4).equals(line.get("rev")), "unchanged: the agreed id");
        phone.text = "mine, longer";
        check(phone.home.agreed(A) == null, "changed: its own");
        phone.text = "mine";
        phone.home.sent(line);
        check(phone.home.agreed(A) == null, "the same words written anew are not that line again");
        phone.text = "";
        phone.keep();
        phone = phone.again();
        Pc pc = new Pc().row(4, "mine", PHONE);
        phone.home.settle(pc, A);
        check(pc.empty() && phone.settled(), "and what was sent leaves Tasks");
        Phone gone = Phone.updated("", side(4, "deleted here"));
        pc = new Pc().row(4, "deleted here", PHONE);
        gone.home.settle(pc, A);
        check(pc.empty() && gone.text.isEmpty(), "deleted here before the update: there, too");
    }

    private static void nothingNew() throws Exception {
        Phone phone = Phone.start(null);
        phone.home.back();
        phone.home.edited(A);
        phone.text = "a new thought";
        phone.home.edited(A);
        phone.keep();
        Pc pc = new Pc().row(3, "an old one", PAGE);
        check(!phone.home.unsettled(A) && !phone.home.settle(pc, A) && pc.calls.isEmpty(), "what he writes now never asks a PC anything");
        check(!phone.disk.contains("a new thought\",\"files") && phone.again().text.equals("a new thought"), "it stands on the phone");
    }

    private static void wiring() throws Exception {
        String button = source("TodoButton"), link = source("UseLink");
        check(link.contains("if (\"task.draft\".equals(event)) return;"), "an older PC's event is nobody's");
        for (String word : new String[] { "DraftSync", "syncDraft", "\"tasks.saveDraft\"", "\"tasks.draft\"" }) check(!button.contains(word), "the bubble shares no line: " + word);
        String settle = between(button, "private void settleDraft()", "\n    }");
        check(settle.contains("if (settlesDraft || !home.unsettled(link.origin())) return;") && settle.contains("home.settle(wire(link), link.origin())"), "one round at a time, only while there is something to settle");
        check(between(button, "private void sync()", "\n    }").contains("settleDraft();"), "a link starts it");
        check(between(button, "private void setBusy(", "\n    }").contains("if (!on) { joinLater(); settleDraft(); }"), "what waited for a send goes on after it");
        check(button.contains("return closed || busy || !BubbleLock.readable(locked());"), "not on a locked phone");
        check(between(button, "void close()", "private void sync()").contains("main.removeCallbacks(settleRound);"), "closing ends it");
        String recover = between(button, "private void recoverTakes()", "private String heldLine()");
        check(recover.indexOf("attach(recordings)") > 0 && recover.indexOf("attach(recordings)") < recover.indexOf("home.back();") && recover.indexOf("home.back();") < recover.indexOf("settleDraft();"), "the recordings are back before anything is compared");
        String send = between(button, "private void submit(UseLink pc, String text,", "private Outbox.Entry put(");
        check(send.contains("boolean line = to == null && at <= 0 && text.equals(currentText().trim());") && send.contains("line ? home.agreed(pc.origin()) : null, true);") && send.indexOf("home.sent(state);") > send.indexOf("entry = put(") && send.indexOf("home.sent(state);") < send.indexOf("draftSent();"), "an old line unchanged goes under its one id");
        check(between(button, "private Outbox.Entry put(", "\n    }").contains("boolean exact = same && body.equals(text) && parts.size() == from.files().size();"), "only with nothing added");
    }

    static String between(String source, String from, String to) {
        int start = source.indexOf(from), end = start < 0 ? -1 : source.indexOf(to, start);
        check(end > start, "the source has " + from);
        return source.substring(start, end);
    }

    static String source(String name) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/phoneuse/" + name + ".java")), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }
}
