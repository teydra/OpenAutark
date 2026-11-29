// Owns: host checks of HeldAudio (Einfach-Runde 29.11.2026): the pieces nobody could hear wait in the order they were
// spoken, a piece is heard only when none before it waits, heard pieces leave and unheard ones stay, drop is by identity,
// and two hearings never hear one piece twice. Never: the network or a real hearer (fakes).
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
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
        dropping();
        adding();
        concurrent();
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
        List<byte[]> left = held.wavs();
        check(left.size() == 1 && left.get(0) == c, "heard pieces left, the unheard stays (same object)");
        List<byte[]> copy = held.wavs();
        copy.clear();
        check(held.size() == 1, "wavs() is a copy");
        HeldAudio kept = new HeldAudio();
        kept.add(a);
        try { kept.hear((bytes, before) -> { throw new InterruptedException(); }, ""); check(false, "interrupt passes"); }
        catch (InterruptedException expected) { check(kept.size() == 1, "an interrupted piece stays"); }
    }

    private static void dropping() {
        HeldAudio held = new HeldAudio();
        byte[] a = wav(1), twin = wav(1), b = wav(2);
        held.add(a); held.add(b);
        held.drop(List.of(twin));
        check(held.size() == 2, "an equal but other array is not dropped (identity)");
        held.drop(List.of(a));
        List<byte[]> left = held.wavs();
        check(left.size() == 1 && left.get(0) == b, "the dropped one is gone, the other stays");
        held.drop(List.of(a));
        check(held.size() == 1, "dropping twice drops nothing more");
    }

    private static void adding() throws Exception {
        HeldAudio first = new HeldAudio(), second = new HeldAudio();
        byte[] a = wav(1), b = wav(2), c = wav(3);
        first.add(a);
        second.add(b); second.add(c);
        first.addAll(second);
        List<byte[]> all = first.wavs();
        check(all.size() == 3 && all.get(0) == a && all.get(1) == b && all.get(2) == c, "the other's pieces follow after this one's");
        check(second.size() == 2, "the other keeps its pieces too");
        first.addAll(first);
        first.addAll(null);
        check(first.size() == 3, "itself and null add nothing");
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
}
