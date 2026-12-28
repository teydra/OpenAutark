// Owns: host checks of the one unsent line on the phone's side (DraftSync, T123) with a PC and a bubble made here: words and
// recordings both ways, both sides changed without a link, a lost answer, a send on either side, a restart, the lock, a second
// company, a Forget, an older PC and one with another store. Also the wiring read from TodoButton and UseLink.
// Never: a phone or a PC.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

public final class DraftSyncTest {
    private static final String A = "http://127.0.0.1:47920", B = "http://127.0.0.1:47921";
    private static int assertions, names;
    private static File root;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static void equal(Object want, Object is, String what) { check(want.equals(is), what + ": " + is + " instead of " + want); }

    /** The PC's line as runtime/tasks/draft.ts keeps it. */
    private static final class Pc implements Outbox.Wire {
        String store = "", save, text = "";
        long rev;
        List<Map<String, Object>> files = new ArrayList<>();
        final Set<String> has = new HashSet<>();
        final List<String> calls = new ArrayList<>();
        boolean up = true, old, loseAnswer, refuseUploads, forgetful;
        /** Runs after the PC answered and before the phone hears it. */
        Consumer<String> during = method -> {};

        @Override public Object call(String method, Map<String, Object> sent) throws Outbox.Waiting, Outbox.Refused {
            if (!up) throw new Outbox.Waiting();
            Map<String, Object> params = wired(sent);
            calls.add(method);
            if (old && method.startsWith("tasks.")) throw new Outbox.Refused("Unknown method", "not_found");
            Map<String, Object> answer = wired(method.equals("tasks.draft") ? state() : method.equals("tasks.saveDraft") ? save(params) : upload(params));
            during.accept(method);
            if (loseAnswer && method.equals("tasks.saveDraft")) { loseAnswer = false; throw new Outbox.Waiting(); }
            return answer;
        }

        private Map<String, Object> state() {
            Map<String, Object> state = Json.map("store", store, "rev", rev, "text", text, "attachments", new ArrayList<>(files));
            if (save != null) state.put("save", save);
            return state;
        }

        private Map<String, Object> save(Map<String, Object> params) {
            List<Map<String, Object>> in = new ArrayList<>();
            List<Object> missing = new ArrayList<>();
            for (Object one : (List<?>) params.get("attachments")) {
                String id = String.valueOf(((Map<?, ?>) one).get("fileId"));
                if (!has.contains(id)) { missing.add(id); continue; }
                Map<String, Object> file = new LinkedHashMap<>();
                for (Map.Entry<?, ?> field : ((Map<?, ?>) one).entrySet()) file.put(String.valueOf(field.getKey()), field.getValue());
                file.put("mime", "audio/wav");
                in.add(file);
            }
            boolean equal = text.equals(params.get("text")) && ids(files).equals(ids(in));
            if (!equal && (!store.equals(params.get("store")) || rev != ((Number) params.get("rev")).longValue())) {
                Map<String, Object> state = state();
                state.put("saved", false);
                return state;
            }
            if (!equal) { text = (String) params.get("text"); files = in; change((String) params.get("save")); }
            Map<String, Object> answer = Json.map("saved", true, "store", store, "rev", rev);
            if (!missing.isEmpty()) answer.put("missing", missing);
            return answer;
        }

        private Map<String, Object> upload(Map<String, Object> params) throws Outbox.Refused {
            if (refuseUploads) throw new Outbox.Refused("Too large", "bad_request");
            if (!Boolean.TRUE.equals(params.get("final"))) return Json.map("received", 1);
            String id = "fi_" + params.get("name");
            if (!forgetful) has.add(id);
            return Json.map("received", 3, "file", Json.map("id", id, "name", params.get("name")));
        }

        private void change(String by) {
            if (store.isEmpty()) store = "store_1";
            rev++;
            save = by;
        }

        /** The person writes on the Tasks page. */
        void write(String words, String... fileIds) {
            text = words;
            files = new ArrayList<>();
            for (String id : fileIds) { has.add(id); files.add(Json.map("fileId", id, "name", id, "mime", "audio/wav", "size", 3)); }
            change("from_the_page");
        }

        Map<String, Object> event() { return wired(Json.map("store", store, "rev", rev, "save", save)); }

        int count(String method) { int n = 0; for (String call : calls) if (call.equals(method)) n++; return n; }
    }

    /** As it comes over the link. */
    private static Map<String, Object> wired(Map<String, Object> value) {
        try { return Json.object(Json.write(value)); }
        catch (Exception bad) { throw new AssertionError(bad); }
    }

    private static List<String> ids(List<Map<String, Object>> files) {
        List<String> out = new ArrayList<>();
        for (Map<String, Object> file : files) out.add(DraftMerge.id(file));
        return out;
    }

    /** The bubble: its line, and draft.json on the phone's disk. */
    private static final class Phone implements DraftSync.Line {
        String text = "", disk;
        final List<TodoPost.Item> files = new ArrayList<>(), went = new ArrayList<>();
        boolean held, again;
        int gone;
        final List<String> tooBig = new ArrayList<>();
        /** The unsent entries: each one's words and the names of its files. */
        final List<String> apart = new ArrayList<>();
        boolean full;
        String diskAtEntry;
        final DraftSync sync = new DraftSync(this, Runnable::run);

        /** The app starts (again) with what `disk` and the recordings of before hold. */
        static Phone start(String disk, TodoPost.Item... sounds) throws Exception {
            Phone phone = new Phone();
            Map<String, Object> draft = disk == null ? new LinkedHashMap<>() : Json.object(disk);
            phone.text = disk == null ? "" : Json.str(draft, "text");
            @SuppressWarnings("unchecked") Map<String, Object> state = (Map<String, Object>) draft.get("sync");
            phone.files.addAll(phone.sync.restore(state));
            phone.comes(sounds);
            return phone;
        }

        /** The recordings of before are in the line again: in the app a moment after its start (TodoButton.recoverTakes). */
        void comes(TodoPost.Item... sounds) {
            for (TodoPost.Item sound : sounds) {
                TodoPost.Item item = new TodoPost.Item(sound.kind, sound.path, sound.name, sound.mime, sound.bytes, sound.durationMs);
                item.pc = sync.known(new File(item.path).getName());
                files.add(item);
            }
        }

        static Phone start() throws Exception { Phone phone = start(null); phone.sync.back(); return phone; }

        @Override public String text() { return text; }
        @Override public List<TodoPost.Item> files() { return new ArrayList<>(files); }
        @Override public boolean held() { return held; }
        @Override public void show(String words, List<TodoPost.Item> came, List<TodoPost.Item> left) {
            text = words;
            files.removeAll(left);
            went.addAll(left);
            files.addAll(came);
        }
        @Override public void keep() {
            Map<String, Object> draft = Json.map("text", text), state = sync.state();
            if (state != null) draft.put("sync", state);
            disk = Json.write(draft);
        }
        @Override public void gone(int count) { gone += count; }
        @Override public void tooBig(boolean files) { tooBig.add(files ? "files" : "words"); }

        @Override public boolean apart(String place, String words, List<TodoPost.Item> own) {
            if (full) return false;
            diskAtEntry = disk;
            List<String> names = new ArrayList<>();
            for (TodoPost.Item item : own) names.add(item.name);
            apart.add(words + " " + names);
            return true;
        }

        void hears(Pc pc) { if (sync.news(pc.event())) again = true; }

        /** Rounds as TodoButton runs them: one more when something came meanwhile. Whether it waits. */
        boolean meet(Pc pc, String at) throws Exception {
            boolean later;
            do { again = false; later = sync.round(pc, at); } while (again);
            return later;
        }

        TodoPost.Item record(int bytes) throws Exception {
            File sound = new File(root, "take_" + ++names + ".wav");
            Files.write(sound.toPath(), new byte[bytes]);
            TodoPost.Item item = new TodoPost.Item(TodoPost.Item.AUDIO, sound.getPath(), "voice " + names + ".wav", "audio/wav", bytes, 1200);
            files.add(item);
            keep();
            return item;
        }
    }

    public static void main(String[] args) throws Exception {
        root = Files.createTempDirectory("draft-sync-test").toFile();
        try {
            words();
            eventDuringRead();
            bothOffline();
            noRoom();
            stores();
            agreedState();
            took();
            deletedThere();
            recordingBeside();
            deletedHere();
            writtenAnew();
            foundWords();
            heardLater();
            deletedRecording();
            lostAnswer();
            sent();
            recordings();
            picks();
            restart();
            longRecording();
            missing();
            locked();
            companies();
            draftOwner();
            forget();
            otherPcs();
            limits();
            caret();
            wiring(source("TodoButton"), source("UseLink"));
        } finally {
            File[] left = root.listFiles();
            if (left != null) for (File one : left) one.delete();
            root.delete();
        }
        System.out.println("DraftSyncTest: " + assertions + " assertions passed");
    }

    private static void words() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        phone.text = "call Anna";
        check(phone.sync.dirty(), "new words wait for the PC");
        pc.during = method -> { if (method.equals("tasks.saveDraft")) phone.hears(pc); }; // the event overtakes the answer
        check(!phone.meet(pc, A), "the round is through");
        equal("call Anna", pc.text, "the phone's words stand on the PC");
        check(!phone.sync.dirty(), "both agree");
        equal(1, pc.count("tasks.draft"), "the event of a save under way makes no second read");
        pc.during = method -> {};
        check(!phone.sync.news(pc.event()), "its own save's event asks for nothing");
        int calls = pc.calls.size();
        phone.meet(pc, A);
        equal(calls, pc.calls.size(), "agreed: a round makes no call");
        pc.write("call Anna\nand Ben");
        check(phone.sync.news(pc.event()), "the page's change is news");
        phone.meet(pc, A);
        equal("call Anna\nand Ben", phone.text, "the page's words come to the phone");
        equal(1, pc.count("tasks.saveDraft"), "and are not sent back");
        check(!phone.sync.news(pc.event()), "a revision it knows is no news");
    }

    private static void eventDuringRead() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        pc.write("first");
        boolean[] done = { false };
        pc.during = method -> { if (!done[0]) { done[0] = true; pc.write("second"); phone.hears(pc); } };
        phone.meet(pc, A);
        equal("second", phone.text, "a change that came while the phone was reading is not lost");
    }

    private static void bothOffline() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        phone.text = "shared";
        phone.meet(pc, A);
        phone.text = "shared\nfrom the phone";
        TodoPost.Item voice = phone.record(3);
        pc.write("shared\nfrom the PC", "fi_page");
        pc.up = false;
        phone.hears(pc);
        check(phone.meet(pc, A), "no link: again later");
        equal("shared\nfrom the phone", phone.text, "and the line stays as it is");
        pc.up = true;
        phone.meet(pc, A);
        equal("shared\nfrom the PC", phone.text, "both wrote at the same place: the line is the page's");
        equal(phone.text, pc.text, "on both sides");
        equal(Arrays.asList("from the phone [" + voice.name + "]"), phone.apart, "the phone's words and recording are an unsent task of their own");
        equal(Arrays.asList("fi_page"), ids(pc.files), "the recording is no part of the line");
        equal(1, phone.files.size(), "on the phone, too");
        check(String.valueOf(phone.diskAtEntry).contains("from the phone") && !phone.disk.contains("from the phone"), "first the entry is written, then the line without it");
    }

    /** There is no room for an entry: the words stand under the line as before. */
    private static void noRoom() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        phone.text = "shared";
        phone.meet(pc, A);
        phone.text = "shared\nfrom the phone";
        TodoPost.Item voice = phone.record(3);
        pc.write("shared\nfrom the PC");
        phone.full = true;
        phone.hears(pc);
        phone.meet(pc, A);
        equal("shared\nfrom the PC\nfrom the phone", phone.text, "nothing is lost");
        equal(phone.text, pc.text, "on both sides");
        equal(Arrays.asList("fi_" + voice.name), ids(pc.files), "with its recording");
    }

    /** What he deleted or sent stays gone when another PC of the company answers. */
    private static void stores() throws Exception {
        Pc one = new Pc(), two = new Pc();
        two.store = "store_two";
        two.rev = 4;
        Phone phone = Phone.start();
        phone.text = "water the plants";
        TodoPost.Item voice = phone.record(3);
        phone.meet(one, A);
        phone.sync.news(null);
        two.has.add("fi_" + voice.name);
        phone.meet(two, A); // the other PC of the same company has it now, too
        check(two.text.equals("water the plants") && two.files.size() == 1, "both PCs have the line");
        phone.text = ""; // deleted
        phone.files.clear();
        phone.meet(two, A);
        phone.text = "buy paint";
        phone.meet(two, A);
        Phone again = Phone.start(phone.disk);
        again.sync.back();
        again.sync.news(null);
        again.meet(one, A); // the first PC still has the old line
        check(again.text.equals("buy paint") && again.files.isEmpty() && again.apart.isEmpty(), "deleted words and recordings do not come back from the other PC: " + again.text + again.files.size());
        check(one.text.equals("buy paint") && one.files.isEmpty(), "they leave it as well: " + one.text);
        for (int i = 0; i < 6; i++) { // only the newest few are remembered
            Pc more = new Pc();
            more.store = "store_more_" + i;
            again.sync.news(null);
            again.text = "words " + i;
            again.meet(more, A);
        }
        @SuppressWarnings("unchecked") Map<String, Object> side = (Map<String, Object>) ((Map<String, Object>) again.sync.state().get("sides")).get(A);
        equal(DraftSync.STORES - 1, ((List<?>) side.get("others")).size(), "besides the current one");
        side.remove("others"); // a file of an app from before
        Phone old = Phone.start(Json.write(Json.map("text", "words 5", "sync", again.sync.state())));
        old.sync.back();
        check(old.text.equals("words 5") && !old.sync.dirty(), "an older file reads as before");
        Pc left = new Pc(), right = new Pc();
        right.store = "store_right";
        Phone short1 = Phone.start();
        short1.text = "rake the leaves behind the shed";
        short1.meet(left, A);
        short1.sync.news(null);
        short1.meet(right, A);
        short1.text = "rake"; // shortened while the other PC is linked
        short1.meet(right, A);
        short1.sync.news(null);
        short1.meet(left, A);
        check(short1.text.equals("rake") && left.text.equals("rake") && short1.apart.isEmpty(), "shortened words stay short on the first PC, too: " + short1.text);
    }

    /** Sent exactly as agreed: the state names the send, once. */
    private static void agreedState() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        check(phone.sync.agreed(A) == null, "nothing agreed");
        phone.text = "buy milk";
        TodoPost.Item voice = phone.record(3);
        check(phone.sync.agreed(A) == null, "the PC has not seen it");
        phone.meet(pc, A);
        Map<String, Object> state = phone.sync.agreed(A);
        check("store_1".equals(state.get("store")) && state.get("rev").equals(pc.rev), "the agreed state: " + state);
        check(phone.sync.agreed(B) == null, "never for another company");
        phone.text = "buy milk ";
        check(phone.sync.agreed(A) == null, "other words are another send");
        phone.text = "buy milk";
        TodoPost.Item more = phone.record(3);
        check(phone.sync.agreed(A) == null, "a recording the PC does not have, too");
        phone.files.remove(more);
        phone.files.remove(voice);
        check(phone.sync.agreed(A) == null, "and one that was removed");
        phone.files.add(voice);
        phone.sync.sent(phone.sync.agreed(A));
        phone.keep();
        check(phone.sync.agreed(A) == null, "written once more it is another task");
        phone.text = "";
        phone.files.clear();
        phone.keep();
        Phone again = Phone.start(phone.disk);
        again.sync.back();
        again.text = "buy milk";
        again.files.add(voice);
        check(again.sync.agreed(A) == null, "after a restart, too");
        again.text = "";
        again.files.clear();
        again.meet(pc, A);
        again.text = "buy milk";
        again.meet(pc, A);
        check(((Long) again.sync.agreed(A).get("rev")) > (Long) state.get("rev"), "a later state has its own id");
    }

    /** The page sends the shared line: it leaves the phone's without a PC. */
    private static void took() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        phone.text = "buy milk";
        TodoPost.Item voice = phone.record(3);
        phone.meet(pc, A);
        pc.up = false;
        phone.sync.took("store_1", pc.rev + 1);
        phone.sync.took("store_2", pc.rev);
        equal("buy milk", phone.text, "another state is not this one");
        phone.text = "buy milk\ncall Ben";
        phone.held = true;
        phone.sync.took("store_1", pc.rev);
        equal("buy milk\ncall Ben", phone.text, "nothing changes while it is held");
        Phone again = Phone.start(phone.disk, voice); // Android ended the app
        again.sync.back();
        again.sync.leave();
        for (Phone each : new Phone[] { phone, again }) {
            each.held = false;
            each.sync.leave();
            equal("call Ben", each.text, "what the page took leaves the line, what came since stays");
            check(each.files.isEmpty(), "with its recording");
        }
        phone.text = "buy milk";
        phone.sync.took("store_1", pc.rev);
        equal("buy milk", phone.text, "said twice, it takes nothing written since");
        phone.text = "";
        pc.up = true;
        phone.meet(pc, A);
        check(pc.text.isEmpty() && pc.files.isEmpty(), "and the PC hears it");
    }

    /** Deleted on the Tasks page while the PC is away: gone here at once, and nothing else. */
    private static void deletedThere() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        phone.text = "buy milk";
        TodoPost.Item one = phone.record(3), two = phone.record(3);
        phone.meet(pc, A);
        pc.up = false;
        long rev = pc.rev;
        phone.sync.gone("store_1", rev + 1, true, List.of());
        phone.sync.gone("store_2", rev, true, List.of());
        equal("buy milk", phone.text, "another state is not this one");
        phone.sync.gone("store_1", rev, false, List.of("fi_" + one.name, "fi_unknown"));
        check(phone.files.equals(List.of(two)) && phone.text.equals("buy milk"), "one recording goes, the other and the words stay");
        phone.text = "buy milk\ncall Ben";
        TodoPost.Item later = phone.record(3);
        phone.held = true;
        phone.sync.gone("store_1", rev, true, List.of("fi_" + one.name, "fi_" + two.name));
        equal("buy milk\ncall Ben", phone.text, "nothing changes while it is held");
        Phone again = Phone.start(phone.disk, two, later); // Android ended the app
        again.sync.back();
        again.sync.leave();
        for (Phone each : new Phone[] { phone, again }) {
            each.held = false;
            each.sync.leave();
            equal("call Ben", each.text, "the deleted words leave, what was written since stays");
            check(each.files.size() == 1 && each.files.get(0).name.equals(later.name), "and so does a recording made since");
        }
        phone.text = "buy milk";
        phone.sync.gone("store_1", rev, true, List.of());
        equal("buy milk", phone.text, "said twice, it takes nothing written since");
        check(phone.sync.agreed(A) == null, "and that is no agreed line to send");
        phone.text = "call Ben";
        pc.up = true;
        phone.meet(pc, A);
        check(pc.text.equals("call Ben") && ids(pc.files).equals(List.of("fi_" + later.name)), "the PC hears it: nothing comes back");
        equal("call Ben", phone.text, "nor here");
        check(!phone.sync.dirty() && phone.sync.gone(A) == null, "both agree again");
    }

    /** The bubble just started again when the page deletes a recording that stands beside words: it goes, the words stay. */
    private static void recordingBeside() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        phone.text = "buy milk";
        TodoPost.Item one = phone.record(3), two = phone.record(3);
        phone.meet(pc, A);
        pc.up = false;
        long rev = pc.rev;
        Phone again = Phone.start(phone.disk);
        again.sync.gone("store_1", rev, false, List.of("fi_" + one.name)); // before its recordings are back in the line
        Phone later = Phone.start(again.disk == null ? phone.disk : again.disk); // and Android ended the app once more
        for (Phone each : new Phone[] { again, later }) {
            each.comes(one, two);
            each.sync.back();
            each.sync.leave();
            check(each.files.size() == 1 && each.files.get(0).name.equals(two.name), "only that recording is gone");
            equal("buy milk", each.text, "the words beside it stay");
            check(!DraftSync.silent(each.files, each.went), "one recording is still back");
            each.sync.gone("store_1", rev, false, List.of("fi_" + one.name, "fi_" + two.name));
            check(each.files.isEmpty() && each.text.equals("buy milk"), "the last recording goes, the words still stay");
            check(DraftSync.silent(each.files, each.went), "nothing says any more that a recording is back");
        }
        pc.up = true;
        later.meet(pc, A);
        check(pc.files.isEmpty() && later.files.isEmpty(), "with the PC back it stays gone");
        check(pc.text.equals("buy milk") && later.text.equals("buy milk"), "and the words are on both");
    }

    /** Deleted here while the PC is away: the page is told, by what the two last agreed on. */
    private static void deletedHere() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        phone.text = "buy milk";
        TodoPost.Item one = phone.record(3), two = phone.record(3);
        check(phone.sync.gone(A) == null, "nothing agreed: nothing to tell");
        phone.meet(pc, A);
        check(phone.sync.gone(A) == null, "nothing deleted");
        pc.up = false;
        phone.files.remove(one);
        equal(Json.map("store", "store_1", "rev", pc.rev, "files", List.of("fi_" + one.name)), phone.sync.gone(A), "one of two recordings");
        check(phone.sync.gone(B) == null, "never to another company's page");
        phone.text = "buy bread";
        phone.sync.rest();
        check(!phone.sync.gone(A).containsKey("text"), "changed words are not deleted ones");
        phone.text = "";
        check(!phone.sync.gone(A).containsKey("text"), "an empty field may be about to be written anew");
        phone.held = true;
        phone.sync.rest();
        check(phone.sync.gone(A) == null, "a held line says nothing");
        phone.held = false;
        phone.sync.rest();
        Map<String, Object> all = Json.map("store", "store_1", "rev", pc.rev, "text", true, "files", List.of("fi_" + one.name));
        equal(all, phone.sync.gone(A), "it stayed empty: the words are deleted");
        Phone again = Phone.start(phone.disk, two);
        check(again.sync.gone(A) == null, "not before the recordings are back");
        again.sync.back();
        equal(all, again.sync.gone(A), "after a restart, too");
        again.text = "call Ben";
        equal(all, again.sync.gone(A), "new words change nothing about the old ones");
        pc.up = true;
        again.meet(pc, A);
        check(pc.text.equals("call Ben") && ids(pc.files).equals(List.of("fi_" + two.name)), "the PC has what is left");
        check(again.sync.gone(A) == null, "and nothing is left to tell");
    }

    /** After the words were deleted on both sides, the same ones written again are new: they stay, whoever meets the PC first. */
    private static void writtenAnew() throws Exception {
        for (String words : new String[] { "buy milk", "buy milk tomorrow", "" }) for (int other = 0; other < 5; other++) {
            Pc pc = new Pc();
            Phone phone = Phone.start();
            phone.text = "buy milk";
            phone.meet(pc, A);
            pc.up = false;
            phone.sync.gone("store_1", pc.rev, true, List.of());
            equal("", phone.text, "deleted on the page");
            phone.text = words;
            phone.keep();
            if (other == 1) pc.write(""); // the page met the PC first
            if (other == 2) pc.write("buy milk", "fi_photo"); // a window that never heard of it added a file
            if (other == 3) pc.write("buy milk\ncall Ben"); // or wrote on
            if (other == 4) pc.write("buy milk and bread");
            long before = pc.rev;
            pc.up = true;
            Phone again = Phone.start(phone.disk);
            again.sync.back();
            again.hears(pc);
            again.meet(pc, A);
            String at = "'" + words + "' " + other;
            equal(again.text, pc.text, "both sides agree: " + at);
            if (other < 3) equal(words, pc.text, "deleted stays deleted, written anew stays: " + at);
            else {
                equal(other == 3 ? "call Ben" : "and bread", pc.text, "what that window wrote stays, the deleted words do not: " + at);
                equal(words.isEmpty() ? List.of() : List.of(words + " []"), again.apart, "written anew here, too, it is a task of its own: " + at);
            }
            if (other == 0) equal(before + (words.isEmpty() ? 1 : 2), pc.rev, "first a line without words, so nobody takes the new ones for the old: " + at);
            equal(other == 2 ? List.of("fi_photo") : List.of(), ids(pc.files), "the added file stays: " + at);
        }
    }

    /** A recording the phone turned into words is not a deleted one, and the page's deletion takes no words whose recording it kept. */
    private static void foundWords() throws Exception {
        for (boolean both : new boolean[] { false, true }) {
            Pc pc = new Pc();
            Phone phone = Phone.start();
            phone.text = "today";
            TodoPost.Item voice = phone.record(3);
            phone.meet(pc, A);
            pc.up = false;
            phone.sync.heard(voice.pc, "today", "today\nbuy milk");
            phone.text = "today\nbuy milk";
            phone.files.clear();
            phone.keep();
            check(phone.sync.gone(A) == null, "its words stand here: the page keeps the recording");
            phone.sync.gone("store_1", pc.rev, true, both ? List.of("fi_" + voice.name) : List.of());
            equal(both ? "" : "buy milk", phone.text, both ? "the whole line is deleted, better words and all" : "only the words of the page's line go");
            pc.up = true;
            phone.meet(pc, A);
            equal(phone.text, pc.text, "the PC has the same");
        }
    }

    /** Words the phone found later in a recording are no change of his. */
    private static void heardLater() throws Exception {
        for (boolean kept : new boolean[] { false, true }) {
            Pc pc = new Pc();
            Phone phone = Phone.start();
            phone.text = "today";
            TodoPost.Item voice = phone.record(3);
            phone.meet(pc, A);
            phone.sync.heard(voice.pc, "today", "today\nbuy milk");
            phone.text = "today\nbuy milk";
            phone.files.clear();
            phone.keep();
            if (kept) pc.write("", "fi_" + voice.name); else pc.write(""); // the page deleted the line meanwhile
            Phone again = Phone.start(phone.disk);
            again.sync.back();
            again.hears(pc);
            again.meet(pc, A);
            equal(kept ? "buy milk" : "", again.text, kept ? "a recording the page kept is not lost with its words" : "a deleted line does not come back with better words");
        }
    }

    /** He deleted a recording and Android ended the app before draft.json was written. */
    private static void deletedRecording() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        phone.text = "kept";
        TodoPost.Item voice = phone.record(3);
        phone.meet(pc, A);
        Phone again = Phone.start(phone.disk);
        again.sync.known(new File(voice.path).getName()); // BubbleSound.gone says so
        again.sync.back();
        again.meet(pc, A);
        check(again.files.isEmpty() && pc.files.isEmpty() && pc.text.equals("kept"), "it comes back from nowhere, and leaves the PC");
    }

    private static void lostAnswer() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        phone.text = "a b";
        pc.loseAnswer = true;
        check(phone.meet(pc, A), "the answer got lost: again later");
        Phone restarted = Phone.start(phone.disk);
        restarted.sync.back();
        for (Phone one : new Phone[] { phone, restarted }) {
            one.text = "a b";
            one.meet(pc, A);
            equal("a b", one.text, "the own save is known again");
        }
        pc.loseAnswer = true;
        phone.text = "x y";
        phone.meet(pc, A);
        phone.text = "rewritten";
        phone.meet(pc, A);
        equal("rewritten", pc.text, "what was saved does not come back behind the new words");
        equal("rewritten", phone.text, "nor on the phone");
        Pc crashed = new Pc();
        Phone before = Phone.start();
        before.text = "old words";
        crashed.loseAnswer = true;
        before.meet(crashed, A);
        Phone after = Phone.start(before.disk);
        after.sync.back();
        after.text = "new words";
        after.meet(crashed, A);
        equal("new words", crashed.text, "a save whose answer never came is known after a restart, too");
    }

    private static void sent() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        phone.text = "call Anna";
        TodoPost.Item voice = phone.record(3);
        phone.meet(pc, A);
        pc.write("call Anna\nand Ben", "fi_" + voice.name);
        phone.text = ""; // Send on the phone
        phone.files.clear();
        phone.hears(pc);
        phone.meet(pc, A);
        equal("and Ben", pc.text, "sent here, written on there: only the new words are unsent");
        equal("and Ben", phone.text, "on both sides");
        check(pc.files.isEmpty(), "the sent recording left the PC's line");
        TodoPost.Item next = phone.record(3);
        phone.text = "call Carl";
        phone.meet(pc, A);
        phone.text = "call Carl\nand Dora";
        pc.write(""); // Send on the PC
        phone.hears(pc);
        phone.meet(pc, A);
        equal("and Dora", phone.text, "sent there, written on here: only the new words are unsent");
        equal("and Dora", pc.text, "on both sides");
        check(phone.files.isEmpty() && phone.went.contains(next), "the recording the PC sent leaves the phone");
    }

    private static void picks() throws Exception {
        File folder = new File(root, "outbox");
        Outbox box = new Outbox(folder);
        File cached = new File(root, "copy");
        Files.write(cached.toPath(), new byte[] { 1, 2, 3 });
        File file = box.pick(cached);
        Phone phone = Phone.start();
        check(phone.sync.bindPick(A), "a pick pins the company before a connection");
        phone.files.add(new TodoPost.Item(TodoPost.Item.FILE, file.getPath(), "image.png", "image/png", 3, 0, "private", true, "Review", null, "original"));
        check(!phone.sync.bindPick(B), "a pick cannot switch companies");
        Phone published = Phone.start();
        check(published.sync.bindPick(A), "shared meeting belongs to A");
        published.files.add(new TodoPost.Item(TodoPost.Item.FILE, file.getPath(), "image.png", "image/png", 3, 0,
                "review", false, "Review", null, "same", "shown"));
        Phone restored = Phone.start();
        box.keepDraft(new Outbox.Draft("", 0, null, null, published.sync.state()));
        Outbox reopened = new Outbox(folder);
        restored.sync.restore(reopened.draft().sync);
        BubbleNow.Row target = restored.sync.destination(A, false);
        var picks = restored.sync.picks(reopened, A, target, false);
        check("shown".equals(target.roomPublished) && picks.size() == 1 && picks.get(0).fits(target, false, null),
                "returning to a company draft restores the selected audience on both the file and row");
        box.keepDraft(new Outbox.Draft("", 0, null, null, phone.sync.state()));
        check(!cached.exists() && file.isFile() && box.isEmpty(), "a pick leaves the cache, not a Send");
        check(box.picked("../copy", 3) == null && box.picked(file.getName(), 2) == null, "paths and incomplete files cannot return");
        Outbox restarted = new Outbox(folder);
        Map<String, Object> state = restarted.draft().sync;
        Phone next = Phone.start();
        next.sync.restore(state);
        check(next.sync.destination(B, false) == null && next.sync.destination(A, true) == null, "no target on lock or in B");
        check(next.sync.offers(A, false) && !next.sync.offers(A, true) && !next.sync.offers(B, false),
                "files behind Return to draft hold back only the words typed beside that button");
        BubbleNow.Row row = next.sync.destination(A, false);
        BubbleNow.Row widened = new BubbleNow.Row(true, row.id, row.title, "", 0, false, 0, false, false, true, false,
                row.chatRef, 0, "shared");
        check(next.sync.picks(restarted, A, widened, false).isEmpty(), "same address but wider audience cannot claim a parked file");
        BubbleNow.Row replacement = row.room(Json.map("id", "private", "chatRef", "replacement"));
        check("original".equals(row.chatRef) && next.sync.picks(restarted, A, replacement, false).isEmpty(),
                "the same number in another room never claims the file");
        check(row.task && row.id.equals("private") && row.title.equals("Review") && row.people, "safe offline recipient");
        check(next.sync.picks(restarted, B, row, false).isEmpty()
                && next.sync.picks(restarted, A, row, true).isEmpty()
                && next.sync.picks(restarted, A, null, false).isEmpty()
                && next.sync.picks(restarted, A, BubbleNow.Row.chat("private", "other", "", 0), false).isEmpty(),
                "another company, a lock, a new task and a chat with the same id cannot show it");
        check(!next.sync.bindPick(B) && next.sync.parked(), "a hidden pick keeps its company");
        next.meet(new Pc(), B);
        restarted.keepDraft(new Outbox.Draft("", 0, null, null, next.sync.state()));
        check(restarted.draft().sync.containsKey("picks") && file.isFile(), "other destinations preserve the copy");
        next.files.addAll(next.sync.picks(restarted, A, row, false));
        TodoPost.Item back = next.files.get(0);
        check(!back.fits(widened, false, null), "an active file also stays with its original audience");
        check(!back.fits(replacement, false, null) && back.fits(row, false, null), "the file stays scoped after restore");
        check(back.name.equals("image.png") && back.pickChat.equals("private") && back.path.equals(file.getPath()), "a pick alone survives a restart");
        Pc other = new Pc();
        next.meet(other, B);
        check(other.calls.isEmpty(), "nothing goes to another company");
        Pc pc = new Pc();
        pc.up = false;
        check(next.meet(pc, A) && file.isFile(), "offline keeps the file for retry");
        pc.up = true;
        next.sync.round((method, params) -> {
            if (method.equals("session.info")) return Json.map("chatRefs", true);
            if (method.equals("files.uploadChunk")) {
                equal("private", params.get("conversationId"), "staged in its chat");
                equal("original", params.get("chatRef"), "also on background upload");
            }
            return pc.call(method, params);
        }, A);
        check(back.pc != null && pc.files.isEmpty(), "staged for Send only, never on the shared Tasks line");
        restarted.keepDraft(new Outbox.Draft("", 0, null, null, next.sync.state()));
        Map<String, Object> saved = restarted.draft().sync;
        Phone again = Phone.start();
        again.sync.restore(saved);
        TodoPost.Item uploaded = again.sync.picks(restarted, A, row, false).get(0);
        check(uploaded.fits("private", true, false, null) && !uploaded.fits("private", true, true, null)
                && !uploaded.fits("other", true, false, null), "the same scope applies at Send");
        Object session = new Object();
        TodoPost.Item photo = new TodoPost.Item(TodoPost.Item.PHOTO, "path", "new", "image/jpeg", 2, 0, "", false, "", session);
        check(photo.fits("", false, true, session) && !photo.fits("", false, true, new Object())
                && !new TodoPost.Item(TodoPost.Item.PHOTO, "path", "old", "image/jpeg", 2, 0, "").fits("", false, true, session),
                "only this lock session's new camera shot can go from the lock screen");
        equal(DraftMerge.id(back.pc), DraftMerge.id(uploaded.pc), "no second upload after restart");
        restarted.forget(A);
        check(!file.exists() && restarted.draft() == null, "Forget also clears private copies");
    }

    private static void recordings() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        TodoPost.Item voice = phone.record(3);
        check(phone.sync.dirty(), "a recording without words waits for the PC, too");
        phone.text = "with a voice";
        phone.meet(pc, A);
        check(pc.calls.indexOf("tasks.saveDraft") < pc.calls.indexOf("files.uploadChunk"), "words first, then the recording: " + pc.calls);
        equal(Arrays.asList("fi_" + voice.name), ids(pc.files), "the recording stands on the PC");
        check(pc.files.get(0).get("name").equals(voice.name) && ((Number) pc.files.get(0).get("durationMs")).longValue() == 1200, "with its name and length: " + pc.files);
        check(voice.pc != null && voice.here() && phone.files.size() == 1, "it stays one recording on the phone");
        phone.text = "with a voice and more";
        phone.meet(pc, A);
        equal(1, pc.count("files.uploadChunk"), "it goes up once");
        check(!phone.sync.dirty(), "nothing waits");
        pc.write(pc.text, "fi_" + voice.name, "fi_page");
        phone.hears(pc);
        phone.meet(pc, A);
        TodoPost.Item chip = phone.files.get(1);
        check(!chip.here() && chip.pc != null && TodoPost.Item.AUDIO.equals(chip.kind) && chip.bytes == 0, "a recording of the PC is a chip without bytes");
        TodoPost.Item refused = phone.record(3);
        pc.refuseUploads = true;
        phone.meet(pc, A);
        int tries = pc.count("files.uploadChunk");
        phone.meet(pc, A);
        equal(tries, pc.count("files.uploadChunk"), "a refused recording is not asked for again and again");
        check(phone.files.contains(refused) && refused.pc == null && !phone.sync.dirty(), "it stays in the phone's line");
        pc.refuseUploads = false;
        phone.sync.news(null);
        phone.meet(pc, A);
        check(refused.pc != null && pc.files.size() == 3, "the next link tries it again");
        phone.files.remove(refused);
        phone.meet(pc, A);
        equal(2, pc.files.size(), "removed here, it leaves the PC's line");
    }

    private static void restart() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        phone.text = "kept";
        TodoPost.Item first = phone.record(3), second = phone.record(3);
        pc.write("", "fi_page");
        phone.meet(pc, A);
        equal(3, phone.files.size(), "two of the phone, one of the PC");
        Phone again = Phone.start(phone.disk, first); // the second's sound is gone from the disk
        int calls = pc.calls.size();
        again.meet(pc, A);
        equal(calls, pc.calls.size(), "before the recordings are back nothing is compared");
        equal(3, pc.files.size(), "so none leaves the PC");
        again.keep(); // words typed before the recordings are back
        for (TodoPost.Item item : Phone.start(again.disk, first, second).files) check(item.pc != null, "a second restart still knows what is up");
        again.sync.back();
        again.meet(pc, A);
        equal("kept", again.text, "the words are back");
        equal(3, again.files.size(), "every recording is in the line");
        equal(3, pc.files.size(), "and on the PC");
        equal(2, pc.count("files.uploadChunk"), "none went up twice");
        boolean chip = false;
        for (TodoPost.Item item : again.files) chip |= !item.here() && DraftMerge.id(item.pc).equals("fi_" + second.name);
        check(chip, "the one the phone lost still stands as the PC's");
        check(Phone.start().sync.state() == null, "an empty line that never met a PC leaves no file");
    }

    private static void longRecording() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        TodoPost.Item voice = phone.record(TodoPost.CHUNK * 3);
        boolean[] done = { false };
        pc.during = method -> { if (method.equals("files.uploadChunk") && !done[0]) { done[0] = true; phone.text = "typed meanwhile"; } };
        phone.meet(pc, A);
        check(pc.calls.indexOf("tasks.saveDraft") < pc.calls.lastIndexOf("files.uploadChunk"), "words typed during a long upload do not wait for its end: " + pc.calls);
        equal(3, pc.count("files.uploadChunk"), "the recording went up once, in its pieces");
        equal(1, pc.files.size(), "and stands");
        check(voice.pc != null, "the phone knows it");
        TodoPost.Item gone = phone.record(TodoPost.CHUNK * 3);
        pc.during = method -> { if (method.equals("files.uploadChunk")) phone.files.remove(gone); };
        phone.meet(pc, A);
        equal(4, pc.count("files.uploadChunk"), "removed while it goes up: it ends there");
        equal(1, pc.files.size(), "and never stands on the PC");
    }

    private static void missing() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        TodoPost.Item voice = phone.record(3);
        pc.write("", "fi_page");
        phone.meet(pc, A);
        pc.has.clear(); // the PC lost its files
        phone.text = "and words";
        phone.meet(pc, A);
        equal(2, pc.count("files.uploadChunk"), "the phone's recording goes up again");
        equal(Arrays.asList("fi_" + voice.name), ids(pc.files), "and stands again");
        check(phone.gone == 1 && phone.files.size() == 1, "the one that was on the PC only is gone, and the person hears it");
        Pc forgetful = new Pc();
        forgetful.forgetful = true;
        Phone other = Phone.start();
        other.record(3);
        check(other.meet(forgetful, A), "a PC that keeps losing it: again later, not for ever");
        check(forgetful.calls.size() < 20 && other.files.size() == 1, "and the recording stays here");
    }

    private static void locked() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        phone.text = "typed on the lock screen";
        pc.write("from the PC");
        phone.held = true;
        phone.meet(pc, A);
        check(pc.calls.isEmpty() && phone.text.equals("typed on the lock screen"), "locked or sending: nothing is shown or saved");
        phone.held = false;
        TodoPost.Item first = phone.record(3);
        phone.meet(pc, A);
        check(pc.files.isEmpty() && pc.text.equals("from the PC") && phone.text.equals(pc.text), "unlocked: the page's line: " + pc.text);
        equal(Arrays.asList("typed on the lock screen [" + first.name + "]"), phone.apart, "and what was typed here on its own, its recording goes up with it");
        equal(0, pc.count("files.uploadChunk"), "not with the line");
        TodoPost.Item voice = phone.record(TodoPost.CHUNK * 2);
        pc.during = method -> { if (method.equals("files.uploadChunk")) phone.held = true; };
        phone.meet(pc, A);
        check(voice.pc != null && pc.files.isEmpty(), "locked during an upload: it goes across, the line waits");
        pc.during = method -> {};
        phone.held = false;
        phone.meet(pc, A);
        check(pc.files.size() == 1 && pc.text.equals("from the PC"), "unlocked: it stands there");
        equal(2, pc.count("files.uploadChunk"), "without a second upload");
    }

    private static void companies() throws Exception {
        Pc a = new Pc(), b = new Pc();
        Phone phone = Phone.start();
        phone.text = "for A";
        TodoPost.Item voice = phone.record(3);
        phone.meet(a, A);
        check(phone.sync.isFor(A) && !phone.sync.isFor(B), "the line is A's");
        b.write("for B");
        phone.sync.news(null);
        phone.meet(b, B);
        check(phone.text.equals("for B") && phone.files.isEmpty() && phone.sync.isFor(B), "an agreed line swaps with the company");
        check(b.text.equals("for B") && b.files.isEmpty(), "nothing of A goes to B");
        phone.text = ""; // sent
        phone.meet(b, B);
        Phone back = Phone.start(phone.disk);
        back.sync.back();
        back.sync.news(null);
        back.meet(a, A);
        check(a.text.equals("for A") && back.text.equals("for A") && back.files.size() == 1, "A's line stands on its PC and comes back from there");
        a.up = false;
        back.text = "for A, still unsent";
        back.keep();
        back.meet(a, A);
        Phone restarted = Phone.start(back.disk);
        restarted.sync.back();
        restarted.sync.news(null);
        int calls = b.calls.size();
        restarted.meet(b, B);
        check(b.calls.size() == calls && b.text.isEmpty() && restarted.text.equals("for A, still unsent"), "a line A does not have yet waits for A, also after a restart");
        restarted.text = ""; // sent or cleared while B is linked
        restarted.files.clear();
        restarted.meet(b, B);
        a.up = true;
        restarted.sync.news(null);
        restarted.meet(a, A);
        check(a.text.isEmpty() && a.files.isEmpty() && restarted.text.isEmpty(), "cleared meanwhile: it leaves A's PC when A links again: " + a.text);
        check(voice.pc != null, "its recording had gone up");
        firstCompany(true);
        firstCompany(false);
    }

    /** A line that never met a PC, written while A is linked and cannot be reached, is still A's after a restart. */
    private static void firstCompany(boolean words) throws Exception {
        Pc a = new Pc(), b = new Pc();
        a.up = false;
        Phone phone = Phone.start();
        TodoPost.Item voice = words ? null : phone.record(3);
        if (words) phone.text = "for A, no link yet";
        phone.keep(); // as it is typed, before the first round
        check(phone.meet(a, A), "A cannot be reached: again later");
        Phone restarted = voice == null ? Phone.start(phone.disk) : Phone.start(phone.disk, voice);
        restarted.sync.back();
        restarted.meet(b, B);
        check(b.calls.isEmpty() && restarted.sync.isFor(A), (words ? "words" : "a recording") + " written for A never goes to B: " + b.calls);
        a.up = true;
        restarted.meet(a, A);
        check(words ? a.text.equals("for A, no link yet") : a.files.size() == 1, "and stands on A's PC once it is back");
    }

    private static void forget() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        phone.text = "private";
        phone.meet(pc, A);
        pc.write("private and more");
        pc.during = method -> { phone.sync.forget(); phone.text = ""; };
        phone.hears(pc);
        check(!phone.meet(pc, A), "a forgotten company's round ends");
        equal("", phone.text, "its answer shows nothing any more");
        check(phone.sync.state() == null, "and nothing of it stays on the phone");
        pc.during = method -> {};
        phone.sync.news(null);
        phone.meet(pc, A);
        equal("private and more", pc.text, "the phone's Forget clears no line on the PC");
    }

    private static void otherPcs() throws Exception {
        Pc old = new Pc();
        old.old = true;
        Phone phone = Phone.start();
        phone.text = "words";
        check(!phone.meet(old, A) && !phone.sync.dirty(), "a PC from before this line: no round follows");
        phone.meet(old, A);
        equal(1, old.calls.size(), "it is asked once per link");
        phone.sync.news(null);
        old.old = false;
        phone.meet(old, A);
        equal("words", old.text, "after its update the next link brings the line there");
        old.store = "store_2"; // its data was set back
        old.rev = 7;
        old.text = "";
        phone.sync.news(null);
        phone.meet(old, A);
        check(phone.text.equals("words") && old.text.equals("words"), "a new store never empties the phone's line");
    }

    private static void limits() throws Exception {
        Pc pc = new Pc();
        Phone phone = Phone.start();
        phone.text = "w".repeat(DraftSync.TEXT_MAX + 1);
        phone.meet(pc, A);
        check(pc.count("tasks.saveDraft") == 0 && phone.text.length() > DraftSync.TEXT_MAX, "a line longer than the PC takes stays whole on the phone");
        phone.text += "w";
        phone.meet(pc, A);
        equal(Arrays.asList("words"), phone.tooBig, "and the person hears it, once");
        phone.text = "w".repeat(DraftSync.TEXT_MAX);
        phone.meet(pc, A);
        equal(DraftSync.TEXT_MAX, pc.text.length(), "short enough again, it goes across");
        phone.text += "w";
        phone.meet(pc, A);
        equal(Arrays.asList("words", "words"), phone.tooBig, "too long again: said again");
        phone.tooBig.clear();
        phone.text = "";
        TodoPost.Item odd = phone.record(3);
        odd.pc = Json.map("fileId", "fi_odd", "name", " a\n b" + "c".repeat(400));
        pc.has.add("fi_odd");
        phone.meet(pc, A);
        String name = String.valueOf(pc.files.get(0).get("name"));
        check(name.startsWith("a bc") && name.length() == DraftSync.NAME_MAX, "a file's name fits the PC: " + name.length());
        int writes = pc.rev > 0 ? pc.count("tasks.saveDraft") : -1;
        while (phone.files.size() < DraftSync.FILES_MAX) { TodoPost.Item more = TodoPost.Item.onPc(Json.map("fileId", "fi_" + phone.files.size())); pc.has.add(DraftMerge.id(more.pc)); phone.files.add(more); }
        TodoPost.Item over = phone.record(3);
        phone.meet(pc, A);
        check(pc.files.size() == DraftSync.FILES_MAX && over.pc == null && phone.files.contains(over), "what is more than the PC takes stays on the phone");
        equal(writes + 1, pc.count("tasks.saveDraft"), "and nothing goes round for ever");
        over.pc = Json.map("fileId", "fi_over"); // from a merge of two full lines
        phone.meet(pc, A);
        equal(writes + 1, pc.count("tasks.saveDraft"), "nor is a line with too many files sent to be refused");
        equal(Arrays.asList("files"), phone.tooBig, "the recording that stays here is said once, not with every round");
        phone.files.remove(over);
        phone.meet(pc, A);
        phone.record(3);
        phone.meet(pc, A);
        equal(Arrays.asList("files", "files"), phone.tooBig, "one too many again: said again");
    }

    private static void caret() {
        equal(4, BubbleCaret.keep("call Anna", 4, "call Anna\nand Ben"), "words that came behind leave the caret where it is");
        equal(17, BubbleCaret.keep("call Anna", 9, "call Anna\nand Ben"), "at the end it stays at the end");
        equal(9, BubbleCaret.keep("call Anna", 4, "visit Ben"), "other words before it: the end");
        equal(0, BubbleCaret.keep("call Anna", 4, ""), "nothing left");
        equal(3, BubbleCaret.keep("abc", -1, "abc"), "no caret is the end");
    }

    private static void draftOwner() throws Exception {
        Phone a = Phone.start();
        a.text = "A's unsaved words";
        a.sync.edited(A); // first edit, before any round
        File capture = new File(root, "photo.jpg");
        Files.write(capture.toPath(), new byte[500]);
        Outbox outbox = new Outbox(new File(root, "owner-outbox"));
        File copy = outbox.pick(capture);
        a.files.add(new TodoPost.Item(TodoPost.Item.PHOTO, copy.getPath(), "photo.jpg", "image/jpeg",
                500, 0, "", false, null, null));
        a.keep();
        Phone reopened = Phone.start(a.disk);
        reopened.sync.restored();
        reopened.sync.back();
        Pc b = new Pc();
        reopened.meet(b, B);
        if (reopened.sync.maySubmit(B)) b.calls.add("moonwalk.start");
        check(b.calls.isEmpty(), "after restart B receives neither draft sync nor Moonwalk");
        check(reopened.text.equals(a.text) && reopened.sync.parked() && copy.isFile(), "the blocked attempt keeps A's words and photo");

        if (reopened.sync.maySubmit(B)) b.calls.add("tasks.create");
        if (reopened.sync.maySubmit(B)) b.calls.add("voice.sendDraft");
        check(b.calls.isEmpty() && reopened.text.equals(a.text), "Send and voice auto-send cannot use another pairing's draft");
        Pc pc = new Pc();
        List<TodoPost.Item> returned = reopened.sync.picks(outbox, A, null, false);
        check(returned.size() == 1, "the owner can reopen the same photo");
        if (reopened.sync.maySubmit(A)) pc.calls.add("moonwalk.start");
        check(pc.calls.equals(java.util.Collections.singletonList("moonwalk.start")), "switching back permits A's Moonwalk");
        check(reopened.sync.maySubmit(A), "normal same-owner Send is allowed");
        reopened.files.clear();
        reopened.text = "";
        reopened.sync.edited(A); // the durable outbox accepted it; draftSent clears the editor
        reopened.keep();
        check(Phone.start(reopened.disk).text.isEmpty(), "normal Send leaves a cleared draft even after restart");
    }

    private static void wiring(String button, String link) {
        check(link.contains("if (\"task.draft\".equals(event)) {") && link.contains("if (draft != null && linked == this) draft.accept(data);"), "the linked PC's event reaches the draft");
        String start = between(button, "void start()", "void close()"), close = between(button, "void close()", "private void sync()");
        check(start.contains("UseLink.onDraft(event -> main.post(() -> { if (shared.news(event)) syncDraft(); }));"), "an event starts a round");
        check(start.contains("for (TodoPost.Item item : shared.restore(before.sync)) post.keep(item);"), "the agreement and the PC's files come back with the words");
        check(close.contains("UseLink.onDraft(null);") && close.contains("syncWork.shutdownNow();") && close.contains("main.removeCallbacks(draftRound);"), "closing ends the rounds");
        check(between(button, "private void sync()", "\n    }").contains("shared.news(null); // and the line meets the PC's\n") && between(button, "private void sync()", "\n    }").contains("syncDraft();"), "a link starts a round");
        check(between(button, "private void open()", "private void collapse()").contains("shared.news(null);\n        syncDraft();"), "opening the bubble reads the PC's line");
        check(between(button, "private void setBusy(", "\n    }").contains("if (!on) { joinLater(); syncDraft(); }"), "what waited for a send meets after it (the camera's shots too)");
        check(button.contains("return closed || busy || !BubbleLock.readable(locked());"), "a locked phone shows and sends nothing of it");
        String keep = between(button, "private void keepDraft()", "\n    }");
        check(keep.indexOf("shared.state()") > 0 && keep.indexOf("shared.state()") < keep.indexOf("syncDraftSoon();"), "every change is on the phone's disk before it goes out");
        String soon = between(button, "private void syncDraftSoon()", "\n    }");
        check(soon.contains("if (syncSoon && !empty) return;") && soon.contains("main.postDelayed(draftRound, empty ? 0 : SYNC_MS);"), "typing goes out once a second, a sent line at once");
        String ended = between(button, "private void syncEnded(", "\n    }");
        check(ended.contains("if (syncAgain) syncDraft();") && ended.contains("else if (later) main.postDelayed(draftRound, Again.againIn(syncTries, Again.SEND));"), "what came meanwhile runs once more, what waits comes again");
        String recover = between(button, "private void recoverTakes()", "private String heldLine()");
        check(recover.indexOf("attach(recordings)") > 0 && recover.indexOf("attach(recordings)") < recover.indexOf("shared.back();"), "the recordings are back before anything is compared");
        check(between(button, "private boolean attach(List", "private void dropFile").contains("item.pc = shared.known(one.file.getName());"), "a recording that was up stays the same one");
        String drop = between(button, "private void dropFile(", "\n    }");
        check(drop.contains("if (!item.here()) return;"), "a file of the PC has nothing to delete here");
        check(drop.indexOf("sound.drop(file);") > 0 && drop.indexOf("sound.drop(file);") < drop.indexOf("keepDraft();") && drop.indexOf("keepDraft();") < drop.indexOf("afterDraft(() -> sound.forgotten(name));"), "a deleted recording stays marked until the draft without it is written");
        check(recover.indexOf("shared.known(name)") > 0 && recover.indexOf("shared.known(name)") < recover.indexOf("shared.back();"), "the PC's copy of a deleted recording does not bring it back");
        String forget = between(button, "void forgetDraft(String origin)", "private void draftSent()");
        check(forget.contains("shared.forget();") && forget.indexOf("shared.forget();") < forget.indexOf("draftSent();"), "Forget ends the agreement before it clears the line");
        check(button.contains("if (!item.here() && !shares) throw new Failed("), "a file of another company's PC is never sent to this one");
        check(between(button, "private void recoverHold(", "\n    }").contains("waitAlone(company(), text, voice, said,") && !between(button, "private void recoverHold(", "\n    }").contains("setText("), "a hold that did not go out is an entry of its own, never a part of the draft");
        check(!between(button, "private void holdCut(", "\n    }").contains("attach(") && between(button, "private void holdCut(", "\n    }").contains("waitAlone(company(), words, voice, said,"), "nor is one that was cut off");
        String round = between(button, "private void roundEnded(", "\n    }");
        check(!round.contains("recoverTakes()") && !round.contains("setText(") && !round.contains("attach("), "nothing of a refused task flows back into the draft");
        String alone = between(button, "private void waitAlone(String company,", "\n    }");
        check(alone.indexOf("put(company, text, said, null, voice,") > 0 && alone.indexOf("put(company, text, said, null, voice,") < alone.indexOf("if (done && taken != null) taken.run();") && alone.indexOf("putWords(text)") > alone.indexOf("if (stands) waitsChanged();"), "its take goes once the entry stands, and the draft has the words only when it does not");
        String send = between(button, "private void submit(UseLink pc, String text,", "private Outbox.Entry put(");
        check(send.contains("boolean line = to == null && at <= 0 && text.equals(currentText().trim());") && send.contains("line ? shared.agreed(pc.origin()) : null, true);") && !send.contains("picture.omitted() &&") && send.indexOf("shared.sent(state);") > send.indexOf("entry = put(") && send.indexOf("shared.sent(state);") < send.indexOf("draftSent();"), "the line as agreed leaves the page too, with a screenshot as well");
        check(between(button, "private Outbox.Entry put(", "\n    }").contains("boolean exact = same && body.equals(text) && parts.size() == from.files().size();"), "only with nothing added it goes under its one id");
        String moon = between(button, "private void moonwalk()", "\n    }");
        check(moon.indexOf("if (!mayUseDraft(pc)) return;") > 0 && moon.indexOf("if (!mayUseDraft(pc)) return;") < moon.indexOf("openMoon(pc, currentText())"), "Moonwalk guards against the captured link before any RPC");
        check(send.indexOf("!shared.maySubmit(pc.origin())") > 0 && send.indexOf("if (pc != UseLink.linked()) throw") > 0
                && send.indexOf("if (pc != UseLink.linked()) throw") < send.indexOf("entry = put("), "normal Send checks the captured link again after waiting for the screenshot");
        String voice = between(button, "private final class WakeHost", "private String turnLine;");
        check(voice.contains("!shared.maySubmit(link.origin())") && between(button, "private final class MicDraft", "private void dictate()").contains("!shared.maySubmit(link.origin())"), "Hey Autark and dictated send orders cannot borrow a foreign draft");
        check(button.contains("new Outbox.Refused(refused.getMessage(), refused.code)"), "the outbox hears why");
    }

    private static String between(String source, String from, String to) {
        int start = source.indexOf(from), end = start < 0 ? -1 : source.indexOf(to, start);
        check(end > start, "the source has " + from);
        return source.substring(start, end);
    }

    private static String source(String name) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/phoneuse/" + name + ".java")), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }
}
