// Owns: host checks of how seldom "Hey Autark"'s listener wakes the processor (22.12.2026, owner: it listens all day on almost
// no battery): four times a second instead of a hundred, on a counted clock; woken far too late it still has every sample, and
// a microphone that lives is not taken for a dead one; once the words were heard, sound comes at a take's pace; a stop does not
// wait for the sleep to end. A take's own pace stays (LiveMicTest has the rest of it). The clock and the recorder are fakes,
// the recorder's memory as big as Mic's. Never: a device test, or a measure of the battery.
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.LockSupport;

public final class EarPaceTest {
    private static final int PER_MS = SpokenAudio.RATE / 1_000;
    private static final int TURN = 20_000;
    /** The recorders' memory in samples: the listener's (Mic.LISTENER_BYTES, wiring() holds the two together) and a take's. */
    private static final int LISTENER = SpokenAudio.RATE * 2, TAKE = LiveMic.BLOCK * 4;
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** One microphone for `end` ms, on a clock that only a sleep moves; what is said is a running number, from 1 on. */
    private static final class Room {
        final long end;
        final int memory;
        final boolean listener;
        /** So much later than asked a rest ends, every `lateEvery`th time. */
        long late;
        int lateEvery = 1;
        /** Until then the recorder gives digital silence, as one that is just waking up. */
        long silentUntil;
        /** Never a sample at all. */
        boolean dead;
        /** The words are heard then: from the sink, as WakeEar does. */
        long wordsAt = Long.MAX_VALUE;

        long now, quickSince = -1, longestAfter;
        int wakes, wakesAfter, rests, opens, lost, samples;
        boolean whole = true;
        private long said;
        private LiveMic mic;

        Room(long end, boolean listener, int memory) { this.end = end; this.listener = listener; this.memory = memory; }

        private LiveMic.Recorder open() {
            opens++;
            long[] next = { now * PER_MS };
            return new LiveMic.Recorder() {
                @Override public int read(short[] into, int from, int count) {
                    if (dead) return 0;
                    long there = now * PER_MS;
                    if (there - next[0] > memory) next[0] = there - memory; // full: the oldest is gone, as in Android's
                    int ready = (int) Math.min(count, there - next[0]);
                    for (int i = 0; i < ready; i++, next[0]++) into[from + i] = (short) (next[0] < silentUntil * PER_MS ? 0 : next[0] % TURN + 1);
                    return ready;
                }
                @Override public void close() { }
            };
        }

        private void heard(short[] block, int count) {
            for (int i = 0; i < count; i++, said++) if (block[i] != (said < silentUntil * PER_MS ? 0 : said % TURN + 1)) whole = false;
            samples += count;
            if (quickSince >= 0) longestAfter = Math.max(longestAfter, now - (said - count) / PER_MS);
            if (quickSince < 0 && now >= wordsAt) { quickSince = now; mic.quick(); }
        }

        private void sleep(long ms) {
            wakes++;
            if (quickSince >= 0) wakesAfter++;
            now += ms;
            if (now >= end) mic.stop();
        }

        Room run() {
            mic = new LiveMic(this::open, this::heard, () -> lost++, new LiveMic.Clock() {
                @Override public long now() { return now; }
                @Override public void pause(long ms) { sleep(ms); }
                @Override public void rest(long ms) { sleep(ms + (++rests % lateEvery == 0 ? late : 0)); }
            }, listener);
            mic.run(open());
            return this;
        }

        double perSecond() { return wakes * 1_000.0 / end; }
    }

    public static void main(String[] args) throws Exception {
        seldom();
        late();
        wakingUp();
        gone();
        wordsHeard();
        handover();
        stopped();
        wiring();
        System.out.println("EarPaceTest: " + assertions + " assertions passed");
    }

    private static void seldom() {
        Room take = new Room(60_000, false, TAKE).run();
        check(take.perSecond() > 95 && take.rests == 0, "a take is read as before, every 10 ms: " + take.perSecond());
        Room ear = new Room(60_000, true, LISTENER).run();
        check(ear.perSecond() <= 4.1, "the listener wakes four times a second, not " + ear.perSecond());
        check(ear.whole && ear.opens == 1 && ear.samples > 59_500 * PER_MS, "and has every sample in order: " + ear.samples);
        System.out.printf(java.util.Locale.ROOT, "wake-ups a second: a take %.1f, the listener %.1f%n", take.perSecond(), ear.perSecond());
    }

    /** A phone busy elsewhere wakes it late: nothing is missing, and the microphone is not opened anew. */
    private static void late() {
        for (long late : new long[] { 600, 1_000, 1_700 }) for (int every : new int[] { 1, 3 }) {
            Room ear = new Room(60_000, true, LISTENER);
            ear.late = late;
            ear.lateEvery = every;
            ear.run();
            check(ear.whole && ear.samples > 57_000 * PER_MS, "woken " + late + " ms late every " + every + ": every sample is there");
            check(ear.opens == 1 && ear.lost == 0, "and it is no dead microphone: " + ear.opens);
        }
        Room small = new Room(60_000, true, TAKE);
        small.late = 600;
        check(!small.run().whole, "a take's small memory would lose sound: this check can fail");
    }

    /** Zeros first, then sound, and all of it read at one late waking: what came last counts. */
    private static void wakingUp() {
        for (long late : new long[] { 0, 600, 1_700 }) {
            Room ear = new Room(10_000, true, LISTENER);
            ear.silentUntil = 450;
            ear.late = late;
            ear.run();
            check(ear.opens == 1 && ear.whole, "a microphone that wakes up within the time is left alone, woken " + late + " ms late: " + ear.opens);
        }
    }

    /** A dead one is still found and given up as soon as before (LiveMicTest.deafListener has the silent one). */
    private static void gone() {
        Room ear = new Room(120_000, true, LISTENER);
        ear.dead = true;
        ear.run();
        check(ear.opens == 1 + LiveMic.TRIES && ear.lost == 1 && ear.now <= 17_000, "a dead microphone is lost after its tries: " + ear.opens + ", " + ear.now);
    }

    /** After the words the take goes on with this microphone, as quick as its own: a block is 64 ms of sound, a sleep 10. */
    private static void wordsHeard() {
        Room ear = new Room(20_000, true, LISTENER);
        ear.wordsAt = 10_000;
        ear.run();
        check(ear.whole && ear.opens == 1, "no sample is lost where the pace changes");
        double after = ear.wakesAfter * 1_000.0 / (ear.end - ear.quickSince);
        check(after > 95, "read every 10 ms from then on: " + after);
        check(ear.longestAfter <= 64 + LiveMic.REST_MS + 10, "only what came in during the last sleep is late: " + ear.longestAfter);
    }

    /** The real listener, microphone thread and handover: after the words it never rests again. */
    private static void handover() throws Exception {
        long began = System.nanoTime();
        AtomicInteger rests = new AtomicInteger(), pauses = new AtomicInteger();
        LiveMic.Clock clock = new LiveMic.Clock() {
            @Override public long now() { return (System.nanoTime() - began) / 1_000_000; }
            @Override public void pause(long ms) throws InterruptedException { pauses.incrementAndGet(); Thread.sleep(1); }
            @Override public void rest(long ms) throws InterruptedException { rests.incrementAndGet(); Thread.sleep(5); }
        };
        LiveMic.Opener opener = () -> {
            long[] next = { clock.now() * PER_MS };
            return new LiveMic.Recorder() {
                @Override public int read(short[] into, int from, int count) {
                    int ready = (int) Math.min(count, clock.now() * PER_MS - next[0]);
                    for (int i = 0; i < ready; i++) into[from + i] = (short) (next[0]++ % TURN + 1);
                    return ready;
                }
                @Override public void close() { }
            };
        };
        MicRun mic = new MicRun(opener, opener, clock, true);
        CountDownLatch words = new CountDownLatch(1);
        int[] blocks = { 0 };
        int[] restsThen = { -1 };
        WakeEar ear = new WakeEar(mic, (block, count) -> ++blocks[0] == 5, LiveMic.BLOCK);
        check(ear.start(() -> { restsThen[0] = rests.get(); words.countDown(); }, () -> { }), "it listens");
        check(words.await(10, TimeUnit.SECONDS), "the words are heard");
        MicSource take = ear.take();
        AtomicInteger samples = new AtomicInteger();
        take.start((block, count) -> samples.addAndGet(count), () -> { });
        for (int wait = 0; wait < 500 && samples.get() < 8 * LiveMic.BLOCK; wait++) Thread.sleep(10);
        take.stop();
        check(samples.get() >= 8 * LiveMic.BLOCK && restsThen[0] > 0, "the take hears on: " + samples.get());
        check(rests.get() == restsThen[0] && pauses.get() > 0, "and the microphone never rests again: " + rests.get() + " after " + restsThen[0]);
    }

    /** Whoever stops the listener waits until the microphone is free (MicRun), on the phone's main thread: not for a sleep. */
    private static void stopped() throws Exception {
        CountDownLatch resting = new CountDownLatch(1);
        LiveMic.Clock clock = new LiveMic.Clock() {
            @Override public long now() { return System.nanoTime() / 1_000_000; }
            @Override public void pause(long ms) throws InterruptedException { Thread.sleep(1); }
            @Override public void rest(long ms) { resting.countDown(); LockSupport.parkNanos(TimeUnit.SECONDS.toNanos(20)); }
        };
        AtomicInteger closed = new AtomicInteger();
        LiveMic.Opener opener = () -> new LiveMic.Recorder() {
            @Override public int read(short[] into, int from, int count) { return 0; }
            @Override public void close() { closed.incrementAndGet(); }
        };
        MicRun mic = new MicRun(opener, opener, clock, true);
        mic.start((block, count) -> { }, () -> { });
        check(resting.await(10, TimeUnit.SECONDS), "it sleeps");
        long from = System.nanoTime();
        mic.stop();
        long took = (System.nanoTime() - from) / 1_000_000;
        check(closed.get() == 1 && took < MicRun.RELEASE_MS, "a stop ends the sleep and releases the microphone: " + took + " ms");
    }

    private static void wiring() throws Exception {
        String mic = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"),
                "app/src/main/java/com/teydralab/autark/android/phoneuse/Mic.java")), StandardCharsets.UTF_8);
        check(mic.contains("LISTENER_BYTES = SpokenAudio.RATE * 2 * 2;") && mic.contains("listener ? LISTENER_BYTES : LiveMic.BLOCK * 8"),
                "the listener's recorder keeps the two seconds checked here, a take's what it kept before");
        check(mic.contains("LockSupport.parkNanos(") && mic.contains("Thread.sleep(ms)"), "its sleep can be ended, a take's is as before");
        check(mic.contains("public void quick() { run.quick(); }"), "the words reach the reading loop");
    }
}
