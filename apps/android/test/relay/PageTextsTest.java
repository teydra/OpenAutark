// A phone's chat lines without a link (29.12.2026): the page's words in, a played PC at the other end of small relays in this process.
// Here: which PC a line goes to and that it goes to one only; 50 lines while the app closes in between, each at the PC once and in
// order; what the PC says waits on the disk until the page took it; a PC that was removed; what a line settled another way leaves.
// Not here: the box and its order (TextsTest), what the PC does with a line (the desktop's text-chats.test.ts), the page (relay-sends.test.ts).
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.relay.find.PlayedPc;
import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;

public final class PageTextsTest {
    private static int assertions;

    /** One device: its key and its disk outlive the app. */
    private static class App implements Found.Side {
        final PlayedPc.World world;
        final byte[] seed = Crypto.newSeed();
        final String key = Crypto.b64url(Crypto.ed25519Public(seed));
        final File disk = Files.createTempDirectory("page-texts").toFile();
        volatile Found found;

        App(PlayedPc.World world) throws Exception { this.world = world; }

        void close() { Found old = found; found = null; if (old != null) old.close(); }

        @Override public void ready(String fp) {}
        @Override public void came(String fp, Pipe pipe) { pipe.close(); }
        @Override public void word(String fp, Map<String, Object> word, Runnable stored) { stored.run(); }
    }

    private static final class Phone extends App {
        final List<Map<String, Object>> page = new CopyOnWriteArrayList<>(), notes = new CopyOnWriteArrayList<>();
        volatile List<String> pcs = Collections.emptyList();
        PageTexts texts;

        Phone(PlayedPc.World world) throws Exception { super(world); }

        void open(String... keys) {
            pcs = Arrays.asList(keys);
            texts = new PageTexts(disk);
            texts.onNote(notes::add);
            texts.page(page::add);
            found = new Found(world.finding(), DeviceKey.of(seed), false, this);
            texts.between(() -> pcs, key -> { Found now = found; return now != null && now.hears(key); });
            found.carries(texts.box());
            found.writes(pcs);
        }

        void line(String id) { texts.said(Json.map("t", "texts", "do", "send", "id", id, "params", Json.map("clientId", id, "body", "Line " + id + " ä 😀"))); }
        void say(String what, String name, Object value) { texts.said(Json.map("t", "texts", "do", what, name, value)); }

        /** The items of the newest word to the page. */
        List<Map<String, Object>> items() {
            List<Map<String, Object>> out = new ArrayList<>();
            if (!page.isEmpty()) for (Object one : (List<?>) page.get(page.size() - 1).get("items")) out.add(cast(one));
            return out;
        }
    }

    private static final class Pc extends App {
        final List<String> got = new CopyOnWriteArrayList<>();
        Texts box;

        Pc(PlayedPc.World world) throws Exception { super(world); }

        void open(Phone phone) {
            box = new Texts(disk);
            box.reads("send", (from, msg) -> {
                Map<String, Object> params = cast(msg.get("params"));
                String id = Json.str(params, "clientId");
                check(("Line " + id + " ä 😀").equals(params.get("body")), "the line is whole");
                if (!got.contains(id)) got.add(id);
                return Texts.Read.KEPT;
            });
            found = new Found(world.finding(), DeviceKey.of(seed), false, this);
            found.carries(box);
            found.writes(Collections.singletonList(phone.key));
        }

        void row(Phone phone, String id) { check(box.send(phone.key, "row|" + id, Json.map("kind", "row", "rows", Collections.singletonList(Json.map("k", "messages", "id", id, "seq", 7))), null), "kept"); }
    }

    private interface Scene { void play(Phone phone, Pc one, Pc two) throws Exception; }

    public static void main(String[] args) throws Exception {
        play("fifty", PageTextsTest::fifty);
        play("which pc", PageTextsTest::whichPc);
        play("to the page", PageTextsTest::toThePage);
        play("removed", PageTextsTest::removed);
        System.out.println("A phone's lines over the relays: " + assertions + " assertions");
        System.exit(0);
    }

    private static void play(String name, Scene scene) throws Exception {
        try (PlayedPc.World world = new PlayedPc.World(10)) {
            Phone phone = new Phone(world);
            Pc one = new Pc(world), two = new Pc(world);
            try { scene.play(phone, one, two); }
            catch (AssertionError wrong) { throw new AssertionError(name + ": " + wrong.getMessage(), wrong); }
            finally { for (App app : Arrays.asList(phone, one, two)) { app.close(); wipe(app.disk); } }
        }
    }

    private static void fifty(Phone phone, Pc one, Pc two) throws Exception {
        List<String> all = new ArrayList<>();
        phone.open(one.key);
        for (int each = 1; each <= 50; each++) { all.add("t" + each); phone.line("t" + each); }
        // Each line is synced to the disk by itself: 50 took up to 8.6 s on GitHub's Windows machine with nothing beside them.
        within(60_000, () -> phone.texts.box().waiting(one.key).equals(all), () -> "all wait for the PC, but only: " + phone.texts.box().waiting(one.key));
        one.open(phone);
        within(60_000, () -> one.got.size() >= 10, "they leave as soon as it runs");
        phone.close();
        Thread.sleep(500);
        phone.open(one.key);
        for (String id : all) phone.line(id); // the page starts anew and hands over what it still shows with a clock
        within(120_000, () -> phone.texts.box().waiting(one.key).isEmpty() && one.got.size() >= 50, "until the PC has every one: " + one.got.size());
        check(one.got.equals(all), "each once and in order: " + one.got);
    }

    private static void whichPc(Phone phone, Pc one, Pc two) throws Exception {
        phone.open(one.key, two.key);
        phone.texts.rode(two.key);
        phone.line("a");
        within(5_000, () -> phone.texts.box().waiting(two.key).contains("a"), "the PC the page was on last");
        one.open(phone);
        within(30_000, () -> phone.found.hears(one.key), "only the other one runs");
        phone.line("a");
        phone.line("b");
        within(30_000, () -> one.got.contains("b"), "a new line goes to the one that is heard");
        check(!one.got.contains("a") && phone.texts.box().waiting(two.key).equals(Collections.singletonList("a")), "a line stays with one PC");
        phone.say("forget", "ids", Collections.singletonList("a"));
        within(5_000, () -> phone.texts.box().waiting(two.key).isEmpty(), "until it is settled over a link");
    }

    private static void toThePage(Phone phone, Pc one, Pc two) throws Exception {
        phone.open(one.key);
        one.open(phone);
        for (int each = 1; each <= 25; each++) one.row(phone, "m" + each);
        check(one.box.send(phone.key, "note|1", Json.map("kind", "note", "data", Json.map("title", "Ana")), null), "kept");
        within(60_000, () -> one.box.waiting(phone.key).isEmpty(), "all are there");
        check(phone.notes.size() == 1 && "Ana".equals(phone.notes.get(0).get("title")), "a notice is shown once");
        phone.close();
        phone.page.clear();
        phone.open(one.key);
        check(phone.page.isEmpty(), "a page hears nothing before it asks");
        phone.say("next", "ids", null);
        within(5_000, () -> !phone.page.isEmpty(), "what came waits for the next page");
        List<Map<String, Object>> first = phone.items();
        check(first.size() == PageTexts.AT_ONCE && "m1".equals(rowId(first.get(0))) && "m20".equals(rowId(first.get(19))), "in order, not all at once");
        phone.say("next", "ids", null);
        within(5_000, () -> phone.page.size() == 2, "asked again");
        check(phone.items().equals(first), "the same until the page took them");
        List<String> names = new ArrayList<>();
        for (Map<String, Object> item : first) names.add((String) item.get("n"));
        names.add("../pc"); // never a way out of the folder
        phone.say("taken", "names", names);
        within(5_000, () -> phone.page.size() == 3, "then the rest");
        check(phone.items().size() == 5 && "m21".equals(rowId(phone.items().get(0))), "from where it was");
    }

    private static void removed(Phone phone, Pc one, Pc two) throws Exception {
        phone.open(one.key);
        one.open(phone);
        one.row(phone, "m1");
        within(30_000, () -> !phone.page.isEmpty(), "it came");
        phone.pcs = Collections.singletonList(two.key);
        check(phone.texts.unread().isEmpty(), "no word of a PC that was removed since reaches the page");
        phone.pcs = Collections.singletonList(one.key);
        check(phone.texts.unread().isEmpty(), "and it is gone");
        phone.pcs = Collections.emptyList();
        check(!phone.texts.send("x", Json.map("clientId", "x")), "without a PC a line waits for a link");
        phone.pcs = Collections.singletonList(one.key);
        check(!phone.texts.send("x", Json.map("clientId", "y")), "a line has one name");
        char[] long1 = new char[90_000];
        Arrays.fill(long1, 'a');
        check(!phone.texts.send("x", Json.map("clientId", "x", "body", new String(long1))), "too long waits for a link");
    }

    private static String rowId(Map<String, Object> item) { return (String) cast(((List<?>) cast(item.get("msg")).get("rows")).get(0)).get("id"); }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }

    private static void wipe(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File one : inside) wipe(one);
        file.delete();
    }

    private static void within(long ms, BooleanSupplier holds, String what) throws InterruptedException { within(ms, holds, () -> what); }

    /** `what` is asked when the time is over: it can say how far things came. */
    private static void within(long ms, BooleanSupplier holds, Supplier<String> what) throws InterruptedException {
        long end = System.currentTimeMillis() + ms;
        while (!holds.getAsBoolean()) {
            if (System.currentTimeMillis() > end) throw new AssertionError("not in time: " + what.get());
            Thread.sleep(20);
        }
        assertions++;
    }

    private static void check(boolean holds, String what) {
        if (!holds) throw new AssertionError(what);
        assertions++;
    }
}
