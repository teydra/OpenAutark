// Texts over the public relays between two devices that no link connects (29.12.2026): two whole Found with a box each, on small relays
// in this process. Here: 50 texts while both apps close in between, each there once and in order; what a pair that only writes says and
// does not say; what a reader refuses or cannot keep yet; texts that count for a while; what is taken back.
// Not here: the word's pieces and repeats (find/FindTest), the PC's box (the desktop's texts.test.ts), who may write what.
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

public final class TextsTest {
    private static final int SPEED = 10;
    private static int assertions;

    /** One app: its key and its disk outlive it. */
    private static final class App implements Found.Side {
        final PlayedPc.World world;
        final byte[] seed = Crypto.newSeed();
        final String key = Crypto.b64url(Crypto.ed25519Public(seed));
        final File disk = Files.createTempDirectory("texts").toFile();
        /** What a reader kept, by the id in the text, as every reader has to. */
        final List<String> kept = new CopyOnWriteArrayList<>();
        final List<String> links = new CopyOnWriteArrayList<>(), sent = new CopyOnWriteArrayList<>();
        volatile Texts.Read says = Texts.Read.KEPT;
        volatile int asked;
        Texts texts;
        Found found;

        App(PlayedPc.World world) throws Exception { this.world = world; }

        void open(String... writes) {
            texts = new Texts(disk);
            texts.onSent((to, id) -> sent.add(id));
            texts.reads("friend", (from, msg) -> {
                asked++;
                if (says == Texts.Read.KEPT && !kept.contains((String) msg.get("id"))) kept.add((String) msg.get("id"));
                return says;
            });
            found = new Found(world.finding(), DeviceKey.of(seed), false, this);
            found.carries(texts);
            found.writes(Arrays.asList(writes));
        }

        boolean write(App to, String id, Long until) { return texts.send(to.key, id, Json.map("kind", "friend", "id", id, "body", "Line " + id + " ä 😀"), until); }

        void close() {
            if (found != null) found.close();
            found = null;
        }

        @Override public void ready(String fp) { links.add("ready"); }
        @Override public void came(String fp, Pipe pipe) { links.add("came"); }
        @Override public void word(String fp, Map<String, Object> word, Runnable stored) { links.add("word " + word.get("w")); }
    }

    private interface Scene { void play(PlayedPc.World world, App one, App two) throws Exception; }

    public static void main(String[] args) throws Exception {
        play("fifty", TextsTest::fifty);
        play("only texts", TextsTest::onlyTexts);
        play("reader", TextsTest::reader);
        play("for a while", TextsTest::forAWhile);
        play("disk", TextsTest::disk);
        System.out.println("Texts over the relays: " + assertions + " assertions");
        System.exit(0);
    }

    private static void play(String name, Scene scene) throws Exception {
        try (PlayedPc.World world = new PlayedPc.World(SPEED)) {
            App one = new App(world), two = new App(world);
            try { scene.play(world, one, two); }
            catch (AssertionError wrong) { throw new AssertionError(name + ": " + wrong.getMessage(), wrong); }
            finally {
                one.close();
                two.close();
                for (App app : Arrays.asList(one, two)) wipe(app.disk);
            }
        }
    }

    /** The other app is closed at first, then the writing one closes and comes back, then the reading one. */
    private static void fifty(PlayedPc.World world, App one, App two) throws Exception {
        List<String> all = new ArrayList<>();
        one.open(two.key);
        for (int each = 1; each <= 50; each++) {
            all.add("t" + each);
            check(one.write(two, "t" + each, null), "kept until it is there");
        }
        Thread.sleep(1_000);
        check(one.texts.waiting(two.key).equals(all) && one.sent.isEmpty(), "nobody is there: all of them wait");
        two.open(one.key);
        within(60_000, () -> two.kept.size() >= 10, "they come as soon as the other app runs");
        one.close();
        int before = two.kept.size();
        Thread.sleep(500);
        one.open(two.key);
        within(60_000, () -> two.kept.size() >= Math.max(25, before + 5), "and go on after the writing app was closed");
        two.close();
        Thread.sleep(500);
        check(!one.texts.waiting(two.key).isEmpty(), "the rest waits again");
        two.open(one.key);
        within(120_000, () -> one.texts.waiting(two.key).isEmpty(), "until every one is confirmed: " + two.kept.size());
        check(two.kept.equals(all), "each once and in order: " + two.kept);
        check(two.links.isEmpty() && one.links.isEmpty(), "and no link was tried");
        // The other way round, on the same way.
        two.write(one, "back", null);
        within(30_000, () -> one.kept.contains("back"), "an answer goes back");
    }

    /** A friend's device is written to and nothing else: no offer leaves, and what it says beside texts means nothing here. */
    private static void onlyTexts(PlayedPc.World world, App one, App two) throws Exception {
        List<String> offers = new CopyOnWriteArrayList<>();
        PlayedPc pc = new PlayedPc(world, two.seed, Crypto.ed25519Public(one.seed), offer -> { offers.add(offer); return "v=0"; });
        try {
            one.open(two.key);
            within(20_000, () -> pc.got().contains("hello"), "it says that it can be heard");
            pc.say(Json.map("w", "wake"));
            pc.say(Json.map("w", "text", "msg", Json.map("kind", "friend", "id", "only")));
            within(20_000, () -> one.kept.contains("only"), "a text is read");
            Thread.sleep(2_000);
            check(offers.isEmpty() && !pc.got().contains("offer") && !pc.got().contains("answer"), "no link is offered: " + pc.got());
            check(one.links.isEmpty(), "and no other word counts: " + one.links);
        } finally { pc.close(); }
    }

    private static void reader(PlayedPc.World world, App one, App two) throws Exception {
        one.open(two.key);
        two.says = Texts.Read.LATER;
        two.open(one.key);
        one.write(two, "first", null);
        one.write(two, "second", null);
        within(30_000, () -> two.asked >= 1, "it is offered");
        Thread.sleep(1_000);
        check(one.texts.waiting(two.key).equals(Arrays.asList("first", "second")), "what could not be kept is not confirmed, and the next one waits behind it");
        two.says = Texts.Read.KEPT;
        Thread.sleep(3_000);
        one.found.looking(true); // or by itself, at the pace of the other pairs
        within(60_000, () -> two.kept.equals(Arrays.asList("first", "second")), "it comes again: " + two.kept);
        within(20_000, () -> one.sent.equals(Arrays.asList("first", "second")), "and now counts as there");
        two.says = Texts.Read.REFUSED;
        one.write(two, "no", null);
        within(30_000, () -> one.texts.waiting(two.key).isEmpty(), "what is refused is not offered again");
        check(!two.kept.contains("no"), "and was not kept");
    }

    /** A ring passes the older lines; when its time is over it neither goes out nor counts. */
    private static void forAWhile(PlayedPc.World world, App one, App two) throws Exception {
        long now = 1_800_000_000L;
        one.open(two.key);
        one.write(two, "old", now - 5);
        one.write(two, "line", null);
        one.write(two, "ring", now + 100_000);
        check(one.texts.due(two.key, now).size() == 2 && one.texts.waiting(two.key).equals(Arrays.asList("line", "ring")), "one of each row is due, and what is over is gone");
        two.says = Texts.Read.LATER;
        two.open(one.key);
        within(30_000, () -> two.asked >= 2, "both are said, although neither is confirmed");
        one.texts.forget(two.key, (msg, id) -> "ring".equals(msg.get("id")));
        check(one.texts.waiting(two.key).equals(Collections.singletonList("line")), "one can be taken back");
        two.says = Texts.Read.KEPT;
        Thread.sleep(3_000);
        one.found.looking(true);
        within(60_000, () -> one.texts.waiting(two.key).isEmpty(), "the other arrives");
        check(two.kept.equals(Collections.singletonList("line")), "alone: " + two.kept);
    }

    private static void disk(PlayedPc.World world, App one, App two) throws Exception {
        Texts texts = new Texts(one.disk);
        Map<String, Object> said = Json.map("kind", "friend", "id", "a", "at", 1_800_000_000_123L, "body", "x\ny");
        check(texts.send(two.key, "a", said, null) && texts.send(two.key, "a", said, null) && texts.waiting(two.key).size() == 1, "the same text once");
        char[] much = new char[90_000];
        Arrays.fill(much, 'x');
        check(!texts.send(two.key, "long", Json.map("kind", "friend", "body", new String(much)), null), "too long for the relays: said at once");
        check(!texts.send("../../elsewhere", "b", said, null), "a key is no path");
        check(texts.send(two.key, "b", said, null), "a second one");
        File folder = new File(one.disk, two.key);
        Files.write(new File(folder, "000000000000001.part").toPath(), new byte[] { 'x' });
        Files.write(new File(folder, "000000000000002").toPath(), new byte[] { 'x' });
        Texts again = new Texts(one.disk);
        check(again.waiting(two.key).equals(Arrays.asList("a", "b")), "after a restart both wait in order, beside a file that is none: " + again.waiting(two.key));
        Map<?, ?> msg = (Map<?, ?>) again.due(two.key, 0).get(0).word.get("msg");
        check("x\ny".equals(msg.get("body")) && Long.valueOf(1_800_000_000_123L).equals(msg.get("at")), "word for word: " + msg);
        again.forget(two.key);
        check(new Texts(one.disk).waiting(two.key).isEmpty(), "forgotten also on the disk");
    }

    private static void wipe(File folder) {
        File[] inside = folder.listFiles();
        if (inside != null) for (File each : inside) wipe(each);
        folder.delete();
    }

    private static void within(long ms, BooleanSupplier yes, String what) throws InterruptedException {
        for (long until = System.currentTimeMillis() + ms; !yes.getAsBoolean() && System.currentTimeMillis() < until; ) Thread.sleep(20);
        check(yes.getAsBoolean(), what);
    }

    private static void check(boolean yes, String what) {
        assertions++;
        if (!yes) throw new AssertionError(what);
    }
}
