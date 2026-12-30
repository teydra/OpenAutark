// Friends over the public relays (29.12.2026): two phones with the real Friends, FriendTexts, relay/Texts and relay/Found, on small relays in this
// process and with real threads. No link and no server connects them.
// Owns: that a line, its confirmation and a ring get through the join of these four, also when an app was closed or My ID's thread is gone.
// Never: what a line may say (FriendsTest), the pieces and repeats on the relays (relay/TextsTest, relay/find/FindTest).
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.People.pub;

import com.teydralab.autark.android.relay.DeviceKey;
import com.teydralab.autark.android.relay.Found;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Pipe;
import com.teydralab.autark.android.relay.ProofV2;
import com.teydralab.autark.android.relay.Texts;
import com.teydralab.autark.android.relay.find.PlayedPc;
import java.io.File;
import java.lang.reflect.Constructor;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;

public final class FriendTextsTest {
    private static final int SPEED = 10;

    /** One phone; its disk and its folder of waiting texts outlive the app. */
    private static final class App implements Friends.Around, Found.Side {
        final PlayedPc.World world;
        final String root, name, key;
        final Phone.TestDisk disk = new Phone.TestDisk();
        final File folder = Files.createTempDirectory("friend-texts").toFile();
        final List<String> came = new CopyOnWriteArrayList<>();
        final List<Object> calls = new CopyOnWriteArrayList<>();
        final List<String> links = new CopyOnWriteArrayList<>();
        Loop loop;
        Friends friends;
        Found found;

        App(PlayedPc.World world, String root, String name) throws Exception {
            this.world = world;
            this.root = root;
            this.name = name;
            key = pub(name);
        }

        void open() throws Exception {
            loop = new Loop();
            Constructor<?> made = null;
            for (Constructor<?> one : Found.class.getDeclaredConstructors()) if (one.getParameterCount() == 4) made = one;
            made.setAccessible(true);
            found = (Found) made.newInstance(world.finding(), DeviceKey.of(People.seed(name)), false, this);
            on(() -> {
                friends = new Friends(disk, () -> People.listOf(steps(root, name)), key, System::currentTimeMillis, this);
                friends.opens(new FriendTexts(new Texts(folder), found, loop, friends));
                return null;
            });
        }
        void close() throws Exception {
            if (found == null) return;
            if (loop != null) { on(() -> { friends.close(); return null; }); loop.stop(); }
            found.close();
            found = null;
        }

        /** On My ID's thread, as everything of Friends. */
        <T> T on(Supplier<T> work) {
            FutureTask<T> task = new FutureTask<>(work::get);
            check(loop.set(task, 0) != null, "the thread runs");
            try { return task.get(20, TimeUnit.SECONDS); } catch (Exception bad) { throw new AssertionError(bad); }
        }

        void knows(App other) {
            on(() -> friends.add(pub(other.root), other.key, other.root, steps(other.root, other.name), note(other, this), note(this, other)));
        }
        void writes(App to, String text) { check(on(() -> friends.send(pub(to.root), "l-" + text.replace(' ', '-'), text)) != null, name + " writes"); }
        List<String> chat(App with) {
            return on(() -> {
                List<String> shown = new ArrayList<>();
                for (Object one : (List<?>) friends.chat(pub(with.root), null).get("lines")) {
                    Map<?, ?> line = (Map<?, ?>) one;
                    shown.add((line.get("mine") == null ? "< " : line.get("got") == null ? "> " : ">+ ") + line.get("text"));
                }
                return shown;
            });
        }

        @Override public void changed() {}
        @Override public void lines(String friend, FriendBook.Said said) { if (said != null) came.add(said.text); }
        @Override public void called(Map<String, Object> call) { calls.add(call.get("do")); }
        @Override public void ready(String fp) { links.add("ready"); }
        @Override public void came(String fp, Pipe pipe) { links.add("came"); }
        @Override public void word(String fp, Map<String, Object> word, Runnable stored) { links.add("word " + word.get("w")); }
    }

    private static List<Object> steps(String root, String first) { return new ArrayList<>(Collections.singletonList(People.open(root, first))); }
    private static Map<String, Object> note(App from, App to) {
        return Json.map("me", pub(from.root), "them", pub(to.root), "by", from.key, "signed", People.sign(from.name, ProofV2.friendText(pub(from.root), pub(to.root), from.key)));
    }

    /** Ben's app is closed while Mia writes, hers closes too: all of it comes once and in order, and his answer goes back. */
    private static void lines(App mia, App ben) throws Exception {
        mia.writes(ben, "one");
        ben.close();
        mia.writes(ben, "two");
        mia.close();
        mia.open();
        mia.writes(ben, "three");
        ben.open();
        within(60_000, () -> ben.came.contains("three"), "they come: " + ben.came);
        equal(Arrays.asList("one", "two", "three"), new ArrayList<>(ben.came), "each once and in order");
        within(30_000, () -> mia.chat(ben).equals(Arrays.asList(">+ one", ">+ two", ">+ three")), "and Mia sees that they arrived: " + mia.chat(ben));
        ben.writes(mia, "hello");
        within(30_000, () -> mia.came.contains("hello"), "his answer");
        check(mia.on(() -> mia.friends.call(pub("Ben"), Json.map("call", "c1", "do", "ring"), null)), "she calls");
        within(20_000, () -> ben.calls.contains("ring"), "his phone rings");
        check(mia.links.isEmpty() && ben.links.isEmpty(), "and no link was tried: " + mia.links + ben.links);
    }

    /** My ID was switched off, but the relays still bring something: it is not confirmed and comes again to the next start. */
    private static void switchedOff(App mia, App ben) throws Exception {
        ben.loop.stop();
        mia.writes(ben, "later");
        Thread.sleep(4_000);
        equal(Collections.singletonList("> later"), mia.chat(ben), "nobody said that it arrived");
        ben.loop = null;
        ben.close();
        ben.open();
        within(60_000, () -> mia.chat(ben).equals(Collections.singletonList(">+ later")), "it comes again");
        equal(Collections.singletonList("later"), new ArrayList<>(ben.came), "once");
    }

    /** Whoever was removed is not heard any more, also where the other side was not told. */
    private static void removed(App mia, App ben) throws Exception {
        mia.writes(ben, "hi");
        within(30_000, () -> ben.came.contains("hi"), "friends");
        within(30_000, () -> mia.chat(ben).equals(Collections.singletonList(">+ hi")), "and she sees that it arrived");
        ben.on(() -> { ben.friends.remove(pub("Mia")); return null; });
        mia.writes(ben, "and now");
        Thread.sleep(4_000);
        equal(Collections.singletonList("hi"), new ArrayList<>(ben.came), "nothing more from her");
        equal(Arrays.asList(">+ hi", "> and now"), mia.chat(ben), "and she only sees that it does not arrive");
    }

    private interface Scene { void play(App mia, App ben) throws Exception; }

    private static void play(String name, Scene scene) throws Exception {
        try (PlayedPc.World world = new PlayedPc.World(SPEED)) {
            App mia = new App(world, "Mia", "mia1"), ben = new App(world, "Ben", "ben1");
            try {
                mia.open();
                ben.open();
                mia.knows(ben);
                ben.knows(mia);
                scene.play(mia, ben);
                System.out.println("friends over the relays / " + name + ": ok");
            } catch (AssertionError wrong) { throw new AssertionError(name + ": " + wrong.getMessage(), wrong); }
            finally {
                for (App app : Arrays.asList(mia, ben)) {
                    app.close();
                    wipe(app.folder);
                }
            }
        }
    }
    private static void wipe(File folder) {
        File[] inside = folder.listFiles();
        if (inside != null) for (File each : inside) wipe(each);
        folder.delete();
    }
    private static void within(long ms, BooleanSupplier yes, String what) throws InterruptedException {
        for (long until = System.currentTimeMillis() + ms; !yes.getAsBoolean() && System.currentTimeMillis() < until; ) Thread.sleep(50);
        check(yes.getAsBoolean(), what);
    }

    public static void main(String[] args) throws Exception {
        play("lines", FriendTextsTest::lines);
        play("switched off", FriendTextsTest::switchedOff);
        play("removed", FriendTextsTest::removed);
        System.exit(0);
    }
}
