// Owns: what the Tasks page hears of the bubble's unsent tasks and what its steps do to them (BubbleTasks). Never: Android, the wire.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public final class BubbleTasksTest {
    private static int passed;
    private static final String HERE = "https://here", THERE = "https://there";

    private static void check(boolean ok, String what) { if (!ok) throw new AssertionError(what); passed++; }

    private static final class Phone implements BubbleTasks.Bubble {
        final Outbox outbox;
        String company = HERE;
        boolean locked;
        int changed;
        final List<String> took = new ArrayList<>(), leaves = new ArrayList<>();
        Map<String, Object> gone;
        Phone(Outbox outbox) { this.outbox = outbox; }
        @Override public Outbox outbox() { return outbox; }
        @Override public String company() { return company; }
        @Override public boolean locked() { return locked; }
        @Override public void changed() { changed++; }
        @Override public void took(String store, long rev) { took.add(store + "-" + rev); }
        @Override public void gone(String store, long rev, boolean words, List<String> files) { leaves.add(store + "-" + rev + " " + words + " " + files); }
        @Override public Map<String, Object> gone() { return gone; }
    }

    private static List<?> list(String message) { return (List<?>) Json.object(message).get("list"); }
    @SuppressWarnings("unchecked") private static Map<String, Object> at(String message, int i) { return (Map<String, Object>) list(message).get(i); }
    private static String last(List<String> heard) { return heard.get(heard.size() - 1); }

    public static void main(String[] args) throws Exception {
        File root = Files.createTempDirectory("bubble-tasks").toFile();
        Outbox outbox = new Outbox(root);
        List<String> heard = new ArrayList<>();
        BubbleTasks.Page page = heard::add;
        BubbleTasks.listen(page);
        check(heard.size() == 1 && list(last(heard)).isEmpty() && Boolean.TRUE.equals(Json.object(last(heard)).get("away")), "no bubble runs: nothing to show, said at once");

        String held = outbox.putAll(HERE, "water the plants", List.of(new Outbox.Part("dictation.wav", "audio/wav", new byte[] {1}), new Outbox.Part("shot.jpg", "image/jpeg", new byte[] {2}), new Outbox.Part("a.pdf", "application/pdf", new byte[] {3})), 1_000, Json.map(Outbox.WAIT, true)).get(0).id;
        String goes = outbox.putAll(HERE, "call Ben", List.of(), 2_000, null, Json.map("store", "s1", "rev", 7L), true).get(0).id;
        String chat = outbox.putAll(HERE, "on my way", List.of(), 3_000, Json.map("chat", "ch_1", "name", "Mia", "chatRef", "mia")).get(0).id;
        outbox.putAll(THERE, "of the other company", List.of(), 4_000);
        outbox.putLine(HERE, "job", "a line for a run", 5_000);
        outbox.putLog(HERE, 6_000, "tap", Json.map());
        int[] news = { 0 };
        outbox.onChange(() -> news[0]++);
        Phone phone = new Phone(outbox);
        BubbleTasks.open(phone);
        String all = last(heard);
        check(heard.size() == 2 && "bubble.tasks".equals(Json.object(all).get("t")) && !Json.object(all).containsKey("away"), "the bubble runs");
        check(list(all).size() == 3 && at(all, 0).get("id").equals(held) && at(all, 1).get("id").equals(goes) && at(all, 2).get("id").equals(chat), "his own of this company, oldest first; no line, no log");
        check(!all.contains("other company"), "never another company's");
        check(at(all, 0).get("state").equals("held") && at(all, 1).get("state").equals("waiting"), "what waits for him, what goes by itself");
        check(at(all, 0).get("text").equals("water the plants") && ((Number) at(all, 0).get("at")).longValue() == 1_000 && !at(all, 0).containsKey("line") && !at(all, 0).containsKey("note"), "its words");
        check(Json.write(at(all, 0).get("files")).equals("[{\"name\":\"dictation.wav\",\"kind\":\"audio\"},{\"name\":\"shot.jpg\",\"kind\":\"image\"},{\"name\":\"a.pdf\",\"kind\":\"file\"}]"), "its files: " + Json.write(at(all, 0).get("files")));
        check(Json.write(at(all, 1).get("line")).equals("{\"store\":\"s1\",\"rev\":7}") && !at(all, 1).containsKey("more"), "the agreed line it was");
        Outbox shots = new Outbox(Files.createTempDirectory("bubble-tasks-shot").toFile());
        shots.putAll(HERE, "call Ben", List.of(new Outbox.Part("shot.jpg", "image/jpeg", new byte[] {2})), 1, null, Json.map("store", "s1", "rev", 7L), false);
        Map<?, ?> shot = (Map<?, ?>) BubbleTasks.list(shots, HERE).get(0);
        check(Json.write(shot.get("line")).equals("{\"store\":\"s1\",\"rev\":7}") && Boolean.TRUE.equals(shot.get("more")), "with a screenshot: that line, and more than it");
        check("Mia".equals(at(all, 2).get("to")), "who it is for");

        BubbleTasks.changed();
        check(heard.size() == 2, "the same list is not told twice");
        phone.locked = true;
        BubbleTasks.changed();
        check(heard.size() == 3 && list(last(heard)).isEmpty() && last(heard).contains("\"away\":true"), "nothing while the phone is locked");
        phone.locked = false;
        phone.company = "";
        BubbleTasks.changed();
        check(heard.size() == 3, "no company: the same");
        phone.company = HERE;
        BubbleTasks.changed();
        check(list(last(heard)).size() == 3, "and back");

        BubbleTasks.act(goes, "text", "call Ben tomorrow");
        check(at(last(heard), 1).get("id").equals(goes) && at(last(heard), 1).get("text").equals("call Ben tomorrow") && !at(last(heard), 1).containsKey("line"), "other words: the same row, but not the agreed line any more");
        check(phone.changed == 1 && news[0] == 1, "the bubble shows it too");
        BubbleTasks.act(held, "send", null);
        check(at(last(heard), 0).get("state").equals("waiting") && phone.changed == 2 && outbox.waiting(HERE).isEmpty(), "Send: it goes by itself now");
        BubbleTasks.act(held, "delete", null);
        check(list(last(heard)).size() == 2 && !new File(root, held).exists(), "Delete: with its recording");
        int before = heard.size(), changed = phone.changed;
        BubbleTasks.act(held, "delete", null);
        check(heard.size() == before + 1 && last(heard).equals(heard.get(before - 1)) && phone.changed == changed, "one that is gone: only the list again");
        String other = null;
        for (Outbox.Entry entry : outbox.entries()) if (entry.place.equals(THERE)) other = entry.id;
        BubbleTasks.act(other, "delete", null);
        check(new File(root, other).exists(), "nor another company's");

        // refused: why; on its way: not to be touched
        List<String> during = new ArrayList<>();
        outbox.round((method, params) -> {
            BubbleTasks.changed();
            during.add(last(heard));
            if (!"tasks.addLine".equals(method)) throw new Outbox.Waiting(); // only the one on its way is not his to touch
            BubbleTasks.act(goes, "delete", null);
            BubbleTasks.act(goes, "text", "something else");
            throw new Outbox.Refused("no room for it", "forbidden");
        }, HERE);
        check(at(during.get(0), 0).get("state").equals("sending"), "on its way");
        check(news[0] == 7, "each step is told: changed, sent, deleted, on its way and back for two: " + news[0]);
        String more = outbox.put(HERE, "x", List.of(), 9_000).id;
        outbox.apart(HERE, "y", List.of(), 9_001);
        outbox.drop(more);
        for (Outbox.Entry entry : outbox.waiting(HERE)) if (entry.text.equals("y")) outbox.drop(entry.id);
        check(news[0] == 11, "a new one, too: " + news[0]);
        BubbleTasks.changed();
        check(at(last(heard), 0).get("id").equals(goes) && at(last(heard), 0).get("text").equals("call Ben tomorrow"), "not deleted or changed on its way");
        check(at(last(heard), 0).get("state").equals("held") && "no room for it".equals(at(last(heard), 0).get("note")), "refused: it waits for him, with why");

        BubbleTasks.took("s1", 7);
        BubbleTasks.took("", 7);
        check(phone.took.equals(List.of("s1-7")), "the page took the line");
        BubbleTasks.gone("s1", 7, true, List.of("fi_1"));
        BubbleTasks.gone(null, 7, true, List.of());
        BubbleTasks.gone("", 7, true, List.of());
        check(phone.leaves.equals(List.of("s1-7 true [fi_1]")) && phone.took.size() == 1, "he deleted some of it on the page: that is no sent line");
        check(!last(heard).contains("\"gone\""), "nothing is deleted here");
        phone.gone = Json.map("store", "s1", "rev", 7L, "files", List.of("fi_2"));
        BubbleTasks.changed();
        check(Json.write(Json.object(last(heard)).get("gone")).equals("{\"store\":\"s1\",\"rev\":7,\"files\":[\"fi_2\"]}") && list(last(heard)).size() == 2, "deleted in the bubble: beside the list");
        phone.locked = true;
        BubbleTasks.changed();
        check(!last(heard).contains("\"gone\""), "not while the phone is locked");
        phone.locked = false;
        phone.gone = null;
        BubbleTasks.changed();

        List<String> next = new ArrayList<>();
        BubbleTasks.Page newer = next::add;
        BubbleTasks.listen(newer);
        check(next.size() == 1 && list(last(next)).size() == 2, "a new page hears the list at once");
        BubbleTasks.unlisten(page);
        BubbleTasks.close(new Phone(outbox));
        phone.locked = true;
        BubbleTasks.changed();
        check(next.size() == 2, "the end of an older page or bubble ends no newer one");
        phone.locked = false;
        BubbleTasks.close(phone);
        BubbleTasks.unlisten(newer);
        BubbleTasks.open(phone);
        check(next.size() == 2, "nobody listens");
        BubbleTasks.close(phone);
        wiring();
        System.out.println("BubbleTasksTest: " + passed + " assertions passed");
    }

    private static String read(String path) throws Exception { return new String(Files.readAllBytes(new File(System.getProperty("autark.android"), path).toPath()), StandardCharsets.UTF_8).replace("\r\n", "\n"); }

    private static void wiring() throws Exception {
        String code = "app/src/main/java/com/teydralab/autark/android/";
        String port = read(code + "NativePort.java"), todo = read(code + "phoneuse/TodoButton.java");
        check(port.contains(".put(\"bubbleTasks\", true)"), "the page knows that this app has them");
        check(port.contains("BubbleTasks.listen(tasks);") && port.contains("BubbleTasks.unlisten(tasks);"), "for the page that is there");
        check(port.contains("case \"bubble.task\": BubbleTasks.act(text(in, \"id\"), text(in, \"act\"), text(in, \"text\")); break;"), "its steps");
        check(port.contains("case \"bubble.took\": BubbleTasks.took(text(in, \"store\"), in.optLong(\"rev\", -1)); break;"), "the line it took");
        check(port.contains("case \"bubble.gone\": BubbleTasks.gone(text(in, \"store\"), in.optLong(\"rev\", -1), in.optBoolean(\"text\"), texts(in.optJSONArray(\"files\"))); break;"), "what he deleted there");
        check(todo.contains("{ shared.gone(store, rev, words, files); }") && todo.contains("return shared.gone(TodoButton.company());"), "the line hears it and says its own");
        check(todo.contains("        syncDraftSoon();\n        restSoon();\n") && todo.contains("        shared.rest();\n        tasksChanged();\n"), "each change of the line is told once it rests");
        check(todo.contains("shared.back();\n                shared.leave();"), "after a restart, too");
        check(todo.contains("sounds && post.count(TodoPost.Item.AUDIO) > 0) say(BACK);") && todo.contains("BACK.contentEquals(line.getText()) && (DraftSync.silent(post.files(), went) || draftEmpty())) say(\"\");"), "a deleted recording is not announced, nor when the page names it later");
        check(todo.contains("notBack(went); // deleted on the page") && todo.contains("renderStrip();\n                notBack(java.util.Collections.singletonList(item));") && todo.contains("keepDraft();\n                notBack(java.util.Collections.emptyList());"), "nor once it is deleted: on the page, in the bubble, or its words by hand");
        check(todo.contains("BubbleTasks.open(tasks);") && todo.contains("BubbleTasks.close(tasks);"), "while the bubble runs");
        check(todo.contains("outbox.onChange(this::tasksChanged);"), "every change of the outbox reaches it");
    }
}
