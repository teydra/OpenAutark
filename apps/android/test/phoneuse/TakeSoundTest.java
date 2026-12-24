// Owns: host checks of TakeSound (19.12.2026): the microphone's thread never waits for the disk – with a disk that hangs, minutes
// of sound go on being taken – and the pieces still come out whole and in order; the take's end, its limit and its silence.
// Never: a measurement of how often a slow disk lost sound on a phone (that stays unproven).
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;

public final class TakeSoundTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static final int BLOCK = LiveMic.BLOCK;
    private static int said;

    private static short[] block() {
        short[] block = new short[BLOCK];
        for (int i = 0; i < BLOCK; i++) block[i] = (short) (said++ % 30_000 + 1);
        return block;
    }

    public static void main(String[] args) throws Exception {
        long most = SpokenAudio.samples(600_000);
        CountDownLatch disk = new CountDownLatch(1);
        List<short[]> kept = Collections.synchronizedList(new ArrayList<>());
        List<Thread> writers = Collections.synchronizedList(new ArrayList<>());
        TakeSound take = new TakeSound((pcm, count) -> {
            try { disk.await(); } catch (InterruptedException stop) { return; }
            writers.add(Thread.currentThread());
            kept.add(java.util.Arrays.copyOf(pcm, count));
        }, most);
        long slowest = 0;
        int blocks = 3 * SpokenAudio.samples(SpokenAudio.PIECE_MS) / BLOCK; // three pieces, the disk hangs all the while
        for (int i = 0; i < blocks; i++) {
            short[] block = block();
            long from = System.nanoTime();
            check(!take.heard(block, BLOCK), "not full");
            slowest = Math.max(slowest, System.nanoTime() - from);
        }
        check(kept.isEmpty(), "the disk hung");
        check(slowest < 250_000_000L, "no block waited for it: " + slowest / 1_000_000 + " ms");
        disk.countDown();
        check(take.close() && !take.close() && take.closed(), "ended once");
        check(!take.heard(block(), BLOCK), "nothing after the end");
        take.rest();
        take.rest();
        int next = 0;
        for (short[] piece : kept) for (short one : piece) if (one != next++ % 30_000 + 1) throw new AssertionError("out of order at " + next);
        check(next == blocks * BLOCK && kept.size() >= 3, "every sample, in order: " + next + " in " + kept.size());
        for (Thread one : writers) check(one != Thread.currentThread() && one == writers.get(0), "one writing thread, not the microphone's");
        check(!take.silent(), "there was sound");

        // somebody speaks on while the words so far are read: no word is cut in two, and nothing of it is lost
        List<short[]> cuts = Collections.synchronizedList(new ArrayList<>());
        TakeSound talk = new TakeSound((pcm, count) -> cuts.add(java.util.Arrays.copyOf(pcm, count)), most);
        int gap = 0, all = 0;
        for (int i = 0; i < 40; i++) {
            short[] block = new short[BLOCK];
            boolean quiet = i == 36; // the edge of the last word
            if (quiet) gap = all;
            for (int n = 0; n < BLOCK; n++) block[n] = (short) (quiet ? 1 : n % 2 == 0 ? 6_000 : -6_000);
            talk.heard(block, BLOCK);
            all += BLOCK;
        }
        talk.cut(true);
        talk.written();
        check(cuts.size() == 1 && cuts.get(0).length > gap && cuts.get(0).length < gap + BLOCK, "running talk is cut between two words: " + cuts.get(0).length + " of " + gap);
        talk.cut(false);
        talk.written();
        check(cuts.size() == 2 && cuts.get(0).length + cuts.get(1).length == all, "the rest of it opens the next piece, and a pause takes all of it");
        talk.cut(true);
        talk.written();
        check(cuts.size() == 2, "nothing new, no piece");
        for (int i = 0; i < 40; i++) talk.heard(new short[BLOCK], BLOCK);
        talk.cut(true);
        talk.rest();
        int later = 0;
        for (int i = 2; i < cuts.size(); i++) later += cuts.get(i).length;
        check(cuts.size() == 4 && cuts.get(2).length >= 40 * BLOCK - SpokenAudio.samples(TakeSound.AMID_MS) && later == 40 * BLOCK, "never more than the last second is left for later");

        TakeSound silent = new TakeSound((pcm, count) -> { }, 2 * SpokenAudio.RATE);
        boolean full = false;
        for (int i = 0; i < 40; i++) full |= silent.heard(new short[BLOCK], BLOCK);
        check(full && silent.silent(), "its limit is told, and digital silence");
        silent.drop();
        check(silent.closed(), "dropped");

        String dictation = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"),
                "app/src/main/java/com/teydralab/autark/android/phoneuse/Dictation.java")), StandardCharsets.UTF_8).replace("\r\n", "\n");
        String mic = dictation.substring(dictation.indexOf("    private void heard(short[] block"), dictation.indexOf("    /** The worker:"));
        check(mic.contains("take.heard(block, count)") && !mic.contains("held.") && !mic.contains("wav("), "the microphone's thread neither cuts nor writes itself");
        System.out.println("TakeSoundTest: " + assertions + " assertions passed");
    }
}
