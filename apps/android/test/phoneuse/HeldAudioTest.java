// Owns: host checks of HeldAudio, a take's queue (Einfach-Runde 29.11.2026): the pieces nobody could hear wait in the order
// they were spoken, a piece is heard only when none before it waits, heard pieces leave and unheard ones stay, and two
// hearings never hear one piece twice. 19.12.2026, a take on the disk: what a crash leaves is found with its words and its
// sound, never both for one piece; a left take takes nothing more; taken, drop and wipe leave only what they should; and
// when a take is full. 24.12.2026, a take of the locked phone waits for its company's PC, over a crash too, and comes to nobody else. A crash is a copy of the take's folder at that moment. Never: the network or a real hearer (fakes).
package com.teydralab.autark.android.phoneuse;

import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.Map;

public final class HeldAudioTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static byte[] wav(int id) { return new byte[] { 'R', 'I', 'F', 'F', (byte) id }; }

    public static void main(String[] args) throws Exception {
        order();
        before();
        leaving();
        concurrent();
        temp = Files.createTempDirectory("held-audio-test").toFile();
        try { crash(); left(); taken(); wipe(); full(); later(); } finally { deleteAll(temp); }
        System.out.println("HeldAudioTest: " + assertions + " assertions passed");
    }

    private static void order() throws Exception {
        HeldAudio held = new HeldAudio();
        byte[] a = wav(1), b = wav(2), c = wav(3);
        held.add(a); held.add(b); held.add(c);
        List<Integer> asked = new ArrayList<>();
        boolean[] aWorks = { false };
        HeldAudio.Hearer hearer = (bytes, before) -> {
            asked.add((int) bytes[4]);
            if (bytes == a && !aWorks[0]) throw new HeldAudio.Unheard("no PC");
            return "w" + bytes[4];
        };
        check("".equals(held.hear(hearer, "")), "nothing heard while the first piece fails");
        check(asked.equals(List.of(1)), "a failing first piece blocks the later ones");
        check(held.size() == 3 && !held.isEmpty(), "all three still wait");
        aWorks[0] = true;
        String words = held.hear(hearer, "");
        check(SpokenAudio.join(SpokenAudio.join("w1", "w2"), "w3").equals(words), "words joined in spoken order: " + words);
        check(asked.equals(List.of(1, 1, 2, 3)), "after the first succeeds the rest follow in order");
        check(held.isEmpty() && held.size() == 0, "all heard, none wait");
        check("".equals(held.hear(hearer, "")) && asked.size() == 4, "an empty list hears nothing");
        HeldAudio none = new HeldAudio();
        none.add(null); none.add(new byte[0]);
        check(none.isEmpty(), "null and empty pieces are not held");
    }

    private static void before() throws Exception {
        HeldAudio held = new HeldAudio();
        held.add(wav(1)); held.add(wav(2)); held.add(wav(3));
        List<String> befores = new ArrayList<>();
        held.hear((bytes, before) -> { befores.add(before); return "w" + bytes[4]; }, "start");
        check(befores.get(0).equals("start"), "the first piece gets the words before the take");
        check(befores.get(1).equals(SpokenAudio.join("start", "w1")), "the second gets the first's words after them");
        check(befores.get(2).equals(SpokenAudio.join(SpokenAudio.join("start", "w1"), "w2")), "the third gets all earlier words");
    }

    private static void leaving() throws Exception {
        HeldAudio held = new HeldAudio();
        byte[] a = wav(1), b = wav(2), c = wav(3);
        held.add(a); held.add(b); held.add(c);
        String words = held.hear((bytes, before) -> {
            if (bytes == c) throw new HeldAudio.Unheard("down");
            return bytes == a ? "one" : "";
        }, "");
        check(SpokenAudio.join("one", "").equals(words), "the heard words, a silent piece adds none");
        List<HeldAudio.Piece> left = held.pieces();
        check(left.size() == 1 && left.get(0).read() == c && left.get(0).bytes == c.length, "heard pieces left, the unheard stays (same object)");
        left.clear();
        check(held.size() == 1, "pieces() is a copy");
        check("one".equals(held.words()), "words() has what was heard");
        HeldAudio kept = new HeldAudio();
        kept.add(a);
        try { kept.hear((bytes, before) -> { throw new InterruptedException(); }, ""); check(false, "interrupt passes"); }
        catch (InterruptedException expected) { check(kept.size() == 1, "an interrupted piece stays"); }
    }

    private static void concurrent() throws Exception {
        HeldAudio held = new HeldAudio();
        int pieces = 5;
        for (int i = 1; i <= pieces; i++) held.add(wav(i));
        Map<Integer, AtomicInteger> calls = new ConcurrentHashMap<>();
        HeldAudio.Hearer slow = (bytes, before) -> {
            calls.computeIfAbsent((int) bytes[4], k -> new AtomicInteger()).incrementAndGet();
            Thread.sleep(40);
            return "w" + bytes[4];
        };
        CountDownLatch go = new CountDownLatch(1);
        String[] results = new String[2];
        Throwable[] failed = new Throwable[1];
        Thread[] threads = new Thread[2];
        for (int t = 0; t < 2; t++) {
            int slot = t;
            threads[t] = new Thread(() -> {
                try { go.await(); results[slot] = held.hear(slow, ""); } catch (Throwable error) { failed[0] = error; }
            });
            threads[t].start();
        }
        go.countDown();
        for (Thread thread : threads) thread.join(10_000);
        check(failed[0] == null, "no thread failed: " + failed[0]);
        check(calls.size() == pieces, "every piece was heard");
        for (Map.Entry<Integer, AtomicInteger> entry : calls.entrySet()) check(entry.getValue().get() == 1, "piece " + entry.getKey() + " heard once, not twice");
        check(held.isEmpty(), "none waits afterwards");
        int total = (results[0] == null ? 0 : results[0].length()) + (results[1] == null ? 0 : results[1].length());
        check(results[0] != null && results[1] != null && total > 0, "both hearings returned; one carries the words");
        check((results[0].isEmpty()) != (results[1].isEmpty()), "exactly one of the two heard words");
    }

    private static File temp;
    private static int copies;

    private static List<String> names(File folder) {
        String[] names = folder.list();
        if (names == null) return List.of();
        Arrays.sort(names);
        return List.of(names);
    }

    private static void deleteAll(File file) {
        File[] files = file.listFiles();
        if (files != null) for (File child : files) deleteAll(child);
        file.delete();
    }

    /** What the disk holds at this moment: the app died here. */
    private static File died(File root) throws Exception {
        File copy = new File(temp, "died" + ++copies);
        for (File take : root.listFiles()) {
            File to = new File(copy, take.getName());
            to.mkdirs();
            for (File file : take.listFiles()) Files.copy(file.toPath(), new File(to, file.getName()).toPath());
        }
        return copy;
    }

    private static HeldAudio only(List<HeldAudio> takes) {
        check(takes.size() == 1, "one take is found: " + takes.size());
        return takes.get(0);
    }

    private static void crash() throws Exception {
        File root = new File(temp, "crash");
        HeldAudio take = HeldAudio.take(root, 1_000);
        check(!root.exists(), "a take without voice leaves nothing behind");
        take.add(wav(1)); take.add(wav(2)); take.add(wav(3));
        File folder = new File(root, "t1000");
        check(names(folder).equals(List.of("p000001.wav", "p000002.wav", "p000003.wav")), "every piece is a file before anybody hears it: " + names(folder));
        check(HeldAudio.left(root).isEmpty(), "a running take is nobody's to recover");
        HeldAudio found = only(HeldAudio.left(died(root)));
        check(found.size() == 3 && found.words().isEmpty() && found.pieces().get(2).read()[4] == 3, "nothing heard yet: all the sound is found");

        take.hear((bytes, before) -> { if (bytes[4] == 2) throw new HeldAudio.Unheard("down"); return "Grüße, one"; }, take.words());
        check(names(folder).equals(List.of("h000001.wav", "p000002.wav", "p000003.wav", "words.txt")), "a heard piece waits no more once its words stand; its sound stays for the words' owner: " + names(folder));
        found = only(HeldAudio.left(died(root)));
        check("Grüße, one".equals(found.words()) && found.size() == 2 && found.pieces().get(0).read()[4] == 2, "the words so far and the sound after them are found");

        File between = died(root); // it died after the words were written and before the piece went
        Files.write(new File(between, "t1000/p000001.wav").toPath(), wav(1));
        Files.write(new File(between, "t1000/p000004.wav.tmp").toPath(), new byte[] { 'R' }); // and while the next one was being written
        found = only(HeldAudio.left(between));
        check(found.size() == 2 && found.pieces().get(0).read()[4] == 2, "a piece is never both words and sound, half a piece is none");
        found.add(wav(9));
        check(names(new File(between, "t1000")).contains("p000004.wav"), "a later piece comes after the found ones");

        List<String> befores = new ArrayList<>();
        found.hear((bytes, before) -> { befores.add(before); return "w" + bytes[4]; }, found.words());
        check(befores.get(0).equals("Grüße, one"), "hearing goes on after the words that are there");
        check(found.words().equals(SpokenAudio.join(SpokenAudio.join(SpokenAudio.join("Grüße, one", "w2"), "w3"), "w9")), "and words() has all of them: " + found.words());

        HeldAudio empty = HeldAudio.take(new File(temp, "empty"), 1);
        new File(temp, "empty/t7").mkdirs();
        check(HeldAudio.left(new File(temp, "empty")).isEmpty() && !new File(temp, "empty/t7").exists(), "a take without words and sound goes");
        empty.drop();
        check(HeldAudio.left(new File(temp, "never")).isEmpty(), "no folder, no takes");
    }

    private static void left() throws Exception {
        File root = new File(temp, "left");
        HeldAudio take = HeldAudio.take(root, 5), twin = HeldAudio.take(root, 5);
        take.add(wav(1)); twin.add(wav(7));
        check(names(root).equals(List.of("t5", "t5-2")), "two takes of one moment stay two: " + names(root));
        twin.drop();
        check(names(root).equals(List.of("t5")), "drop() leaves nothing");
        String heard = take.hear((bytes, before) -> { take.leave(); return "late"; }, "");
        check(heard.isEmpty() && take.words().isEmpty(), "words that come after the take was left count for nothing");
        take.add(wav(2));
        HeldAudio found = only(HeldAudio.left(root));
        check(found.size() == 1 && found.pieces().get(0).read()[4] == 1 && found.words().isEmpty(), "a left take is found with its sound, without what came after");
        check(HeldAudio.left(root).isEmpty(), "one recovers it, never two");
        found.leave();
        check(only(HeldAudio.left(root)).size() == 1, "and it can be left again");
    }

    private static void taken() throws Exception {
        File root = new File(temp, "taken");
        HeldAudio whole = HeldAudio.take(root, 1);
        whole.add(wav(1));
        whole.hear((bytes, before) -> "all", "");
        whole.taken();
        check(names(root).isEmpty(), "all heard and taken: nothing stays");
        HeldAudio part = HeldAudio.take(root, 2);
        part.add(wav(1)); part.add(wav(2)); part.add(wav(3));
        part.hear((bytes, before) -> { if (bytes[4] == 2) throw new HeldAudio.Unheard("down"); return "one"; }, "");
        part.packed(new ArrayList<>(part.pieces().subList(0, 1))); // the recording of piece 2 stands, piece 3 found no room
        check(part.size() == 1, "packed pieces go");
        part.taken();
        HeldAudio found = only(HeldAudio.left(root));
        check(found.words().isEmpty() && found.size() == 1 && found.pieces().get(0).read()[4] == 3, "the words are not there twice, the sound without a recording stays");
    }

    private static void wipe() throws Exception {
        File root = new File(temp, "wipe"), other = new File(temp, "other");
        HeldAudio runs = HeldAudio.take(root, 1), lies = HeldAudio.take(root, 2), elsewhere = HeldAudio.take(other, 1);
        runs.add(wav(1)); lies.add(wav(2)); elsewhere.add(wav(3));
        lies.leave();
        HeldAudio.wipe(root);
        check(!root.exists(), "Forget: every take goes");
        runs.add(wav(4));
        check(!root.exists() && runs.isEmpty() && runs.hear((bytes, before) -> "x", "").isEmpty(), "also a running one, and it writes nothing more");
        check(elsewhere.size() == 1 && names(new File(other, "t1")).size() == 1, "nothing else does");
        elsewhere.drop();
    }

    private static void later() throws Exception {
        String home = "https://home.example", other = "https://other.example";
        File root = new File(temp, "later");
        HeldAudio take = HeldAudio.take(root, 1_000);
        take.later(home);
        check(!root.exists(), "a locked take without voice leaves nothing behind, either");
        check(!take.waits(), "and nothing waits");
        take.add(wav(1)); take.add(wav(2)); take.add(wav(3));
        File died = died(root); // in the middle of it
        check(HeldAudio.left(died).isEmpty(), "it is no recording of the draft");
        check(only(HeldAudio.later(died, home)).size() == 3, "the phone started anew: it waits with all its sound");
        take.hear((bytes, before) -> { if (bytes[4] == 2) throw new HeldAudio.Unheard("the link went away"); return "one"; }, "");
        check(HeldAudio.later(root, home).isEmpty(), "a running take is nobody's yet");
        check(take.waits() && !take.waits(), "over: it waits, once");
        take.add(wav(9));
        check(HeldAudio.left(root).isEmpty() && HeldAudio.later(root, other).isEmpty(), "not the draft's, not another company's");
        HeldAudio found = only(HeldAudio.later(root, home));
        check(found.words().equals("one") && found.size() == 2 && found.pieces().get(0).read()[4] == 2, "what was heard are its words, the rest waits, nothing came after");
        check(HeldAudio.later(root, home).isEmpty(), "one hears it, never two");
        List<Integer> asked = new ArrayList<>();
        found.hear((bytes, before) -> { asked.add((int) bytes[4]); return "w" + bytes[4]; }, found.words());
        check(asked.equals(List.of(2, 3)) && found.words().equals(SpokenAudio.join(SpokenAudio.join("one", "w2"), "w3")), "the link is back in the middle: no word lost and none twice: " + found.words());
        found.leave();
        found = only(HeldAudio.later(root, home));
        check(found.isEmpty() && found.words().endsWith("w3"), "heard on the locked phone it waits with its words");
        found.taken();
        check(names(root).isEmpty(), "in the line: it is gone");

        HeldAudio sent = HeldAudio.take(root, 2_000);
        sent.later(home);
        sent.add(wav(1));
        sent.later(null);
        check(!sent.waits(), "sent by hand meanwhile: it does not wait");
        sent.leave();
        check(HeldAudio.later(root, home).isEmpty() && only(HeldAudio.left(root)).size() == 1, "and it is the draft's as any other");

        // review of 24.12.2026: the power went as the company was written – the take waited for nobody and was never seen again
        for (boolean unreadable : new boolean[] { false, true }) {
            File broken = new File(temp, "later-broken-" + unreadable);
            HeldAudio lost = HeldAudio.take(broken, 1);
            lost.later(home);
            lost.add(wav(1));
            File after = died(broken);
            File[] marks = after.listFiles(File::isDirectory)[0].listFiles((folder, name) -> name.equals("later.txt"));
            check(marks.length == 1, "it names its company");
            if (unreadable) check(marks[0].delete() && marks[0].mkdir(), "a name nobody can read");
            else Files.write(marks[0].toPath(), new byte[0]);
            check(HeldAudio.later(after, home).isEmpty(), "nobody knows whose it is: no PC hears it by itself");
            found = only(HeldAudio.left(after));
            check(found.size() == 1 && found.pieces().get(0).read()[4] == 1, "it is the draft's as any other take, with its sound");
            found.drop();
        }
        File emptied = new File(temp, "later-emptied");
        HeldAudio anew = HeldAudio.take(emptied, 1);
        anew.later(home);
        anew.add(wav(1));
        Files.write(new File(emptied.listFiles(File::isDirectory)[0], "later.txt").toPath(), new byte[0]);
        check(anew.waits() && only(HeldAudio.later(emptied, home)).size() == 1, "a running take writes the name again when it ends");

        File forget = new File(temp, "later-forget");
        HeldAudio gone = HeldAudio.take(forget, 1);
        gone.later(home);
        gone.add(wav(1));
        check(gone.waits(), "it waits");
        HeldAudio.wipe(forget);
        check(HeldAudio.later(forget, home).isEmpty() && !forget.exists(), "Forget: it goes, too");

        File blocked = new File(temp, "later-blocked");
        Files.write(blocked.toPath(), new byte[] { 1 });
        HeldAudio memory = HeldAudio.take(blocked, 1);
        memory.later(home);
        memory.add(wav(1)); memory.add(wav(2));
        check(!memory.waits() && memory.size() == 2, "a phone that takes no file: nothing waits there, and nothing is lost");
        blocked.delete();
        check(memory.waits(), "there is room again");
        found = only(HeldAudio.later(blocked, home));
        check(found.size() == 2 && found.pieces().get(1).read()[4] == 2, "and all of it waits on the disk");
        found.drop();
    }

    private static void full() throws Exception {
        long small = HeldAudio.WAITING_SMALL, room = HeldAudio.ROOM;
        check(!HeldAudio.full(0, 500L * 1024 * 1024, room), "hours nobody hears are fine while the phone has room");
        check(!HeldAudio.full(0, small - 1, 0) && HeldAudio.full(0, small, room - 1), "a phone nearly full ends it after a few minutes");
        check(!HeldAudio.full(HeldAudio.MEMORY_MAX - 1, 0, room) && HeldAudio.full(HeldAudio.MEMORY_MAX, 0, room), "pieces in memory have a small limit");
        File blocked = new File(temp, "blocked");
        Files.write(blocked.toPath(), new byte[] { 1 }); // no folder can be made here
        HeldAudio take = HeldAudio.take(blocked, 1);
        for (int i = 1; i < HeldAudio.MEMORY_MAX; i++) take.add(wav(i));
        check(!take.full() && take.size() == HeldAudio.MEMORY_MAX - 1, "a phone that takes no file: the pieces wait in memory");
        take.add(wav(50));
        check(take.full() && take.pieces().get(HeldAudio.MEMORY_MAX - 1).read()[4] == 50, "until it is full, with nothing lost");
        blocked.delete();
        take.leave(); // there is room again
        check(only(HeldAudio.left(blocked)).size() == HeldAudio.MEMORY_MAX, "left with room again, they reach the disk after all");
    }
}
