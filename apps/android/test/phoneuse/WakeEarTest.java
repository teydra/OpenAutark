// Owns: host checks of the handover from "Hey Autark" to the take (19.12.2026): one recorder at a time – stop() comes back only
// once the listener's is released, whoever opens the microphone next finds it free, and the old order (open while the listener
// still holds it) does overlap on the same fake phone; the take goes on with the listener's own microphone and has every sample
// from before the words on; a late stop of the old listener leaves the new take alone. The real WakeEar, MicRun and LiveMic on
// their real threads, over a fake microphone that runs ten times as fast as the clock and takes a moment to release. Never: a
// device test (whether Android's recorder overlapped on the owner's phone stays unproven).
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

public final class WakeEarTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** The phone's one microphone: what is said is a running number, whoever records it. */
    private static final class Phone {
        static final int PER_MS = 160, TURN = 30_000, RELEASE_MS = 40;
        private final long began = System.nanoTime();
        private int open, most, opens;
        volatile boolean refuses, breaks;

        long said() { return (System.nanoTime() - began) / 1_000 * PER_MS / 1_000; }

        LiveMic.Recorder open() {
            if (refuses) return null;
            synchronized (this) { open++; opens++; most = Math.max(most, open); }
            long[] next = { said() };
            return new LiveMic.Recorder() {
                @Override public int read(short[] into, int from, int count) {
                    if (breaks) return -6;
                    int ready = (int) Math.min(count, said() - next[0]);
                    for (int i = 0; i < ready; i++) into[from + i] = (short) (next[0]++ % TURN + 1);
                    return ready;
                }
                @Override public void close() {
                    sleep(RELEASE_MS); // Android's release takes a moment too
                    synchronized (Phone.this) { open--; }
                }
            };
        }

        MicRun mic() { return new MicRun(this::open, this::open, CLOCK); }

        synchronized int openNow() { return open; }
        synchronized int most() { return most; }
        synchronized int opens() { return opens; }
    }

    private static final LiveMic.Clock CLOCK = new LiveMic.Clock() {
        @Override public long now() { return System.nanoTime() / 1_000_000; }
        @Override public void pause(long ms) throws InterruptedException { Thread.sleep(1); }
    };

    private static void sleep(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException stop) { throw new IllegalStateException(stop); }
    }

    /** Sound comes, and goes on coming: twice more than there was. A busy machine starts a reader late, so it gets two seconds. */
    private static boolean recordsOn(Heard take) {
        for (int more = 0; more < 2; more++) {
            int then = take.samples();
            for (int wait = 0; wait < 200 && take.samples() == then; wait++) sleep(10);
            if (take.samples() == then) return false;
        }
        return true;
    }

    /** What a take recorded. */
    private static final class Heard implements MicSource.Sink {
        private final List<short[]> blocks = new ArrayList<>();
        @Override public synchronized void heard(short[] block, int count) { blocks.add(java.util.Arrays.copyOf(block, count)); }

        synchronized int samples() { int all = 0; for (short[] block : blocks) all += block.length; return all; }

        synchronized int first() { return blocks.get(0)[0]; }

        /** Every sample follows the one before: nothing missing, nothing twice. */
        synchronized boolean whole() {
            int last = 0;
            for (short[] block : blocks) for (short one : block) {
                if (last != 0 && one != last % Phone.TURN + 1) return false;
                last = one;
            }
            return last != 0;
        }
    }

    /** Hears the words in the block that holds the sample `at` blocks after the start. */
    private static WakeEar.Spotter after(int blocks, int[] lastSample) {
        int[] count = { 0 };
        return (block, n) -> {
            lastSample[0] = block[n - 1];
            return ++count[0] == blocks;
        };
    }

    private static void await(CountDownLatch latch, String what) throws InterruptedException { check(latch.await(10, TimeUnit.SECONDS), what); }

    public static void main(String[] args) throws Exception {
        nothingLost();
        madeSure();
        justBegun();
        endedAtOnce();
        oneAtATime();
        lateStop();
        stoppedMeanwhile();
        goesAway();
        fallsSilent();
        softly();
        lookedAt();
        System.out.println("WakeEarTest: " + assertions + " assertions passed");
    }

    /** The panel needs a moment to open: what was said in it, and the words themselves, are in the take, on one recorder. */
    private static void nothingLost() throws Exception {
        Phone phone = new Phone();
        CountDownLatch words = new CountDownLatch(1);
        AtomicInteger times = new AtomicInteger();
        int[] at = { 0 };
        int back = 10 * LiveMic.BLOCK;
        WakeEar ear = new WakeEar(phone.mic(), after(40, at), back);
        check(ear.start(() -> { times.incrementAndGet(); words.countDown(); }, () -> check(false, "lost")), "it listens");
        check(ear.take() == null, "no take before the words");
        await(words, "the words are heard");
        sleep(120); // the panel opens: 1.2 seconds of speech
        MicSource source = ear.take();
        check(source != null && ear.take() == null, "one take gets the microphone");
        Heard take = new Heard();
        check(source.start(take, () -> check(false, "lost")), "it starts at once");
        sleep(100);
        source.stop();
        check(phone.openNow() == 0, "the take's stop releases it");
        check(take.whole(), "every sample once and in order across the handover");
        int before = Math.floorMod(at[0] - take.first(), Phone.TURN) + 1;
        check(before == back && source.words() == back, "it begins just before the words were known, and says so: " + before + " samples, " + source.words());
        check(take.samples() > back + 180 * Phone.PER_MS, "and has what was said while the panel opened: " + take.samples());
        check(phone.opens() == 1 && phone.most() == 1 && times.get() == 1, "one recorder from the listening to the take's end");
    }

    /** The Spotter needs a moment to make sure of the words (VoiceGate): the take knows how much later the phone answered, and has all
     *  that was said meanwhile. */
    private static void madeSure() throws Exception {
        Phone phone = new Phone();
        CountDownLatch words = new CountDownLatch(1);
        int[] at = { 0 };
        long[] took = { 0 };
        WakeEar.Spotter quick = after(20, at);
        WakeEar ear = new WakeEar(phone.mic(), (block, count) -> {
            long from = System.nanoTime();
            if (!quick.heard(block, count)) return false;
            sleep(300);
            took[0] = System.nanoTime() - from;
            return true;
        }, 10 * LiveMic.BLOCK);
        ear.start(words::countDown, () -> { });
        await(words, "heard");
        MicSource source = ear.take();
        int least = SpokenAudio.samples((int) (took[0] / 1_000_000));
        check(took[0] > 200_000_000L && source.late() >= least && source.late() < least + SpokenAudio.samples(2_000), "it took " + took[0] / 1_000_000 + " ms, the take says " + source.late() + " samples");
        check(source.words() == 10 * LiveMic.BLOCK, "the words still end where they were heard: " + source.words());
        Heard take = new Heard();
        source.start(take, () -> { });
        sleep(60);
        source.stop();
        check(take.whole(), "and nothing said meanwhile is lost");
        check(new MicRun(phone::open, phone::open, CLOCK).late() == 0, "a microphone without the words answers nothing late");
    }

    /** The words are the first thing it hears after it began: less lies before them than a take keeps, and the take knows how much. */
    private static void justBegun() throws Exception {
        Phone phone = new Phone();
        CountDownLatch words = new CountDownLatch(1);
        int[] at = { 0 };
        WakeEar ear = new WakeEar(phone.mic(), after(6, at), 10 * LiveMic.BLOCK);
        ear.start(words::countDown, () -> { });
        await(words, "heard");
        sleep(60); // the panel opens
        MicSource source = ear.take();
        Heard take = new Heard();
        source.start(take, () -> { });
        sleep(30);
        source.stop();
        int before = Math.floorMod(at[0] - take.first(), Phone.TURN) + 1;
        check(take.whole() && before < 10 * LiveMic.BLOCK && source.words() == before, "the words end " + before + " samples into the take, it says " + source.words());
        check(new MicRun(phone::open, phone::open, CLOCK).words() == -1, "a microphone without the words says that it knows none");
    }

    /** A take that ends before the microphone gave another block still has what was said until then. */
    private static void endedAtOnce() throws Exception {
        Phone phone = new Phone();
        CountDownLatch words = new CountDownLatch(1);
        WakeEar ear = new WakeEar(phone.mic(), after(10, new int[1]), 4 * LiveMic.BLOCK);
        ear.start(words::countDown, () -> { });
        await(words, "heard");
        sleep(30);
        MicSource source = ear.take();
        Heard take = new Heard();
        source.start(take, () -> { });
        source.stop();
        source.stop();
        check(take.whole() && take.samples() >= 4 * LiveMic.BLOCK, "nothing is dropped: " + take.samples());
    }

    /** Every other take (the dot's hold, an audio recording, the phone's sound): the listener stops, then they open. */
    private static void oneAtATime() throws Exception {
        for (int round = 0; round < 10; round++) {
            Phone phone = new Phone();
            WakeEar ear = new WakeEar(phone.mic(), (block, count) -> false, LiveMic.BLOCK);
            ear.start(() -> { }, () -> { });
            sleep(5 + round);
            ear.stop();
            check(phone.openNow() == 0, "released when stop() returns");
            MicRun next = phone.mic();
            Heard take = new Heard();
            check(next.start(take, () -> { }), "the next one opens");
            boolean records = recordsOn(take);
            next.stop();
            check(phone.most() == 1 && records && take.whole(), "never two at once: " + phone.most());
        }
        // the same phone with the order before this change: stop() only asks, the next one opens in the same turn
        Phone phone = new Phone();
        LiveMic old = new LiveMic(phone::open, (block, count) -> { }, () -> { }, CLOCK);
        LiveMic.Recorder recorder = phone.open();
        Thread reader = new Thread(() -> old.run(recorder));
        reader.start();
        sleep(10);
        old.stop();
        MicRun next = phone.mic();
        next.start((block, count) -> { }, () -> { });
        check(phone.most() == 2, "the old order does open a second recorder beside the first, and this phone sees it");
        next.stop();
        reader.join();
    }

    private static void lateStop() throws Exception {
        Phone phone = new Phone();
        CountDownLatch words = new CountDownLatch(1);
        WakeEar ear = new WakeEar(phone.mic(), after(5, new int[1]), LiveMic.BLOCK);
        ear.start(words::countDown, () -> { });
        await(words, "heard");
        MicSource source = ear.take();
        Heard take = new Heard();
        source.start(take, () -> { });
        ear.stop(); // late
        check(recordsOn(take) && phone.openNow() == 1, "the take records on after a late stop of its listener");
        source.stop();
        check(take.whole() && phone.openNow() == 0, "and ends by its own stop");
        MicRun next = phone.mic();
        Heard second = new Heard();
        next.start(second, () -> { });
        ear.stop(); // later still
        source.stop();
        check(recordsOn(second) && phone.openNow() == 1, "nor does it reach the next recording");
        next.stop();
    }

    private static void stoppedMeanwhile() throws Exception {
        Phone phone = new Phone();
        CountDownLatch words = new CountDownLatch(1);
        WakeEar ear = new WakeEar(phone.mic(), after(5, new int[1]), LiveMic.BLOCK);
        ear.start(words::countDown, () -> { });
        await(words, "heard");
        ear.stop();
        check(phone.openNow() == 0 && ear.take() == null, "heard, then stopped: the microphone is free and nobody gets it");
        // a stop from the microphone's own thread must not wait for itself
        WakeEar[] own = new WakeEar[1];
        CountDownLatch back = new CountDownLatch(1);
        own[0] = new WakeEar(phone.mic(), after(5, new int[1]), LiveMic.BLOCK);
        own[0].start(() -> { own[0].stop(); back.countDown(); }, () -> { });
        await(back, "a stop inside the callback comes back");
        for (int i = 0; i < 200 && phone.openNow() > 0; i++) sleep(5);
        check(phone.openNow() == 0, "and the recorder goes");
    }

    /** The emulator's Android 16 (run 51156563294) and a phone whose microphone is switched off in the quick settings: it was heard,
     *  then only zeros came, for minutes, and the notice said "Listening". */
    private static void fallsSilent() {
        MicSource.Sink[] to = { null };
        MicSource mic = new MicSource() {
            @Override public boolean start(Sink sink, Runnable lost) { to[0] = sink; return true; }
            @Override public void stop() { }
            @Override public String why() { return null; }
            @Override public String name() { return null; }
        };
        WakeEar ear = new WakeEar(mic, (block, count) -> false, LiveMic.BLOCK);
        int[] turned = { 0 };
        ear.start(() -> { }, () -> { }, () -> turned[0]++);
        short[] silence = new short[LiveMic.BLOCK], quiet = new short[LiveMic.BLOCK];
        quiet[LiveMic.BLOCK - 1] = -1;
        int blocks = WakeEar.MUTE / LiveMic.BLOCK;
        check(!ear.sounds() && !ear.mute(), "just opened: nothing known yet");
        to[0].heard(quiet, LiveMic.BLOCK);
        check(ear.sounds() && !ear.mute(), "it hears");
        check(turned[0] == 1, "and says so: on a dark phone nobody asks"); // WakeLook
        for (int i = 0; i < blocks; i++) to[0].heard(silence, LiveMic.BLOCK);
        check(ear.sounds() && !ear.mute() && ear.why() == null, "not yet half a minute of zeros");
        to[0].heard(quiet, LiveMic.BLOCK);
        for (int i = 0; i < blocks; i++) to[0].heard(silence, LiveMic.BLOCK);
        check(ear.sounds() && !ear.mute(), "the quietest room is never all zeros: it counts anew");
        check(turned[0] == 1, "nothing changed, nothing is said");
        to[0].heard(silence, LiveMic.BLOCK);
        check(ear.mute() && !ear.sounds() && "fell silent".equals(ear.why()), "half a minute of zeros: open, and deaf");
        for (int i = 0; i < 20; i++) to[0].heard(silence, LiveMic.BLOCK);
        check(turned[0] == 2, "said once, not with every block: " + turned[0]);
        to[0].heard(quiet, LiveMic.BLOCK);
        check(!ear.mute() && ear.sounds() && ear.why() == null, "sound again: it hears");
        check(turned[0] == 3, "and says that too");
        for (int i = 0; i <= blocks; i++) to[0].heard(silence, LiveMic.BLOCK);
        int said = turned[0];
        ear.stop();
        to[0].heard(quiet, LiveMic.BLOCK);
        check(said == 4 && turned[0] == 4, "a stopped one has nothing more to say");
        ear.start(() -> { }, () -> { });
        check(!ear.mute() && !ear.sounds(), "a new start knows nothing of the old one");
        for (int i = 0; i <= blocks; i++) to[0].heard(silence, LiveMic.BLOCK);
        check(ear.mute() && "gave only silence".equals(ear.why()), "zeros from the start on: the log tells the two apart");
        to[0].heard(quiet, LiveMic.BLOCK);
        check(ear.sounds() && !ear.mute(), "and still open: it hears once there is sound");
        WakeEar hit = new WakeEar(mic, (block, count) -> true, LiveMic.BLOCK);
        int[] order = { 0, 0, 0 };
        hit.start(() -> order[1] = ++order[0], () -> { }, () -> order[2] = ++order[0]);
        to[0].heard(quiet, LiveMic.BLOCK);
        for (int i = 0; i <= blocks; i++) to[0].heard(silence, LiveMic.BLOCK);
        check(order[2] == 1 && order[1] == 2 && order[0] == 2, "from the words on it is the take's");
    }

    /** Soft words (Lift): the take has the same samples, louder, its words end at the same place; the Spotter heard them as they were.
     *  Loud ones, and a listener that starts at any voice, hand the microphone's own sound on. */
    private static void softly() {
        for (int amplitude : new int[] { 60, 6_000 }) for (boolean lifts : new boolean[] { true, false }) {
            MicSource.Sink[] to = { null };
            MicSource mic = new MicSource() {
                @Override public boolean start(Sink sink, Runnable lost) { to[0] = sink; return true; }
                @Override public void stop() { }
            };
            int[] blocks = { 0 }, loudest = { 0, 0 };
            WakeEar ear = new WakeEar(mic, (block, count) -> {
                for (int i = 0; i < count; i++) loudest[0] = Math.max(loudest[0], Math.abs(block[i]));
                return ++blocks[0] == 40;
            }, 30 * LiveMic.BLOCK, lifts);
            ear.start(() -> { }, () -> { });
            short[] sound = new short[LiveMic.BLOCK];
            for (int i = 0; i < sound.length; i++) sound[i] = (short) Math.round(amplitude * Math.sin(2 * Math.PI * 500 * i / SpokenAudio.RATE));
            for (int i = 0; i < 43; i++) to[0].heard(sound, sound.length); // three blocks while the panel opens
            MicSource source = ear.take();
            Heard take = new Heard();
            source.start((block, count) -> {
                for (int i = 0; i < count; i++) loudest[1] = Math.max(loudest[1], Math.abs(block[i]));
                take.heard(block, count);
            }, () -> { });
            to[0].heard(sound, sound.length);
            boolean soft = amplitude == 60 && lifts;
            check(loudest[0] <= amplitude, "the words' net hears the sound as it is: " + loudest[0]);
            check(take.samples() == 34 * LiveMic.BLOCK && source.words() == 30 * LiveMic.BLOCK, "as many samples, the words at their place: " + take.samples() + ", " + source.words());
            check(soft ? loudest[1] > 10 * amplitude : loudest[1] <= amplitude, amplitude + (lifts ? "" : " at any voice") + ": handed on as " + loudest[1]);
            check(ear.tally().contains("lifted by") == soft, "the log says so: " + ear.tally());
            if (soft) { // the phone's own line, far louder than he spoke: his answer is lifted as his call was
                short[] line = new short[LiveMic.BLOCK];
                for (int i = 0; i < line.length; i++) line[i] = (short) (100 * sound[i]);
                source.own(true);
                for (int i = 0; i < 40; i++) to[0].heard(line, line.length);
                source.own(false);
                loudest[1] = 0;
                for (int i = 0; i < 6; i++) to[0].heard(sound, sound.length);
                check(loudest[1] > 10 * amplitude, "after the phone's own line: " + loudest[1]);
            }
            source.stop();
        }
    }

    /** A microphone whose sound the test hands over, block by block. */
    private static final class Hand implements MicSource {
        Sink to;
        int stops;
        volatile boolean quick;
        private int said;
        @Override public boolean start(Sink sink, Runnable lost) { to = sink; return true; }
        @Override public void stop() { stops++; }
        @Override public void quick() { quick = true; }

        /** A rising tone, loud enough to be a voice, each block another. */
        void says(int blocks) {
            for (int b = 0; b < blocks; b++) {
                short[] block = new short[LiveMic.BLOCK];
                for (int i = 0; i < block.length; i++, said++) {
                    double t = (double) said / SpokenAudio.RATE;
                    block[i] = (short) (6_000 * Math.sin(2 * Math.PI * (150 + 10 * t) * t));
                }
                to.heard(block, block.length);
            }
        }
    }

    /** What a Spotter says to the blocks it hears: 1 a certain hit, 2 one to look at. */
    private static WakeEar.Spotter hits(java.util.Map<Integer, Integer> at) {
        return new WakeEar.Spotter() {
            private int block, last;
            @Override public boolean heard(short[] sound, int count) { return (last = at.getOrDefault(++block, 0)) > 0; }
            @Override public boolean unsure() { return last == 2; }
        };
    }

    /** Hears what the test puts in, one text for each hearing, and nobody else judges. */
    private static final class Hearing implements WakeProof.Help {
        final java.util.concurrent.BlockingQueue<String> says = new java.util.concurrent.LinkedBlockingQueue<>();
        final AtomicInteger asked = new AtomicInteger();
        volatile String meant = "no";
        @Override public String hear(byte[] wav) throws InterruptedException { asked.incrementAndGet(); return says.take(); }
        @Override public Boolean named(String text) { return false; }
        @Override public String meant(String text) { return meant; }
        @Override public boolean reachable() { return true; }
    }

    private static void until(java.util.function.BooleanSupplier so, String what) {
        for (int i = 0; i < 1_000 && !so.getAsBoolean(); i++) sleep(10);
        check(so.getAsBoolean(), what);
    }

    /** A hit the ear is not certain of (WakeProof): nobody hears of it before it was looked at, and the sound runs on meanwhile. */
    private static void lookedAt() throws Exception {
        int back = 40 * LiveMic.BLOCK;
        Hand mic = new Hand();
        Hearing ears = new Hearing();
        AtomicInteger woke = new AtomicInteger(), turned = new AtomicInteger();
        WakeEar ear = new WakeEar(mic, hits(java.util.Map.of(50, 2, 51, 2, 52, 2)), back, true, new WakeProof(() -> ears));
        ear.start(woke::incrementAndGet, () -> { }, turned::incrementAndGet);
        mic.says(60);
        until(() -> ears.asked.get() == 1, "the name is heard");
        check(ear.proving() && woke.get() == 0 && !mic.quick && ear.take() == null, "nobody else knows of it yet, and the microphone keeps its slow pace");
        mic.says(5);
        ears.says.add("Hey Autark.");
        until(() -> woke.get() == 1, "it was a call");
        check(!ear.proving() && mic.quick, "now the phone answers");
        MicSource source = ear.take();
        Heard take = new Heard();
        source.start(take, () -> { });
        mic.says(1); // with it comes all that was there before
        check(source.words() == back && source.late() == 15 * LiveMic.BLOCK && take.samples() == back + 16 * LiveMic.BLOCK, "the take begins where it would have begun, with all that was said since: " + source.words() + ", " + source.late() + ", " + take.samples());
        check(source.proved() != null && source.proved().alone && ear.tally().contains("1 looked at first, 0 of them no call"), "and knows what was found: " + ear.tally());
        source.stop();

        // no call: nothing happened, it listens on, and a later hit is a new one
        Hand again = new Hand();
        Hearing talk = new Hearing();
        AtomicInteger other = new AtomicInteger(), told = new AtomicInteger();
        WakeEar on = new WakeEar(again, hits(java.util.Map.of(50, 2, 80, 2, 140, 1)), back, true, new WakeProof(() -> talk));
        on.start(other::incrementAndGet, () -> { }, told::incrementAndGet);
        again.says(120);
        for (int i = 0; i < 5; i++) talk.says.add("Autark"); // three times the name, the first seconds, the whole
        until(() -> talk.asked.get() == 6, "the second one is looked at once the first is over: " + talk.asked);
        check(on.proving() && other.get() == 0, "still nobody woke");
        again.says(15); // the whole goes to 3.5 s behind the hit
        for (int i = 0; i < 5; i++) talk.says.add("Autark");
        until(() -> !on.proving(), "over");
        until(() -> told.get() == 2, "whoever waited for its end hears of it (the first was the first sound): " + told);
        check(other.get() == 0 && on.tally().contains("2 looked at first, 2 of them no call"), "two that were none: " + on.tally());
        again.says(4);
        check(other.get() == 0 && !again.quick, "it listens on as before");
        again.says(1);
        check(other.get() == 1 && on.take().words() == back, "a certain one wakes at once, and brings no more than it always did");

        // three of them during one long look: each gets its own, and the last one's take has all that was said since
        Hand crowd = new Hand();
        Hearing many = new Hearing();
        AtomicInteger third = new AtomicInteger();
        WakeEar each = new WakeEar(crowd, hits(java.util.Map.of(50, 2, 80, 2, 110, 2)), back, true, new WakeProof(() -> many));
        each.start(third::incrementAndGet, () -> { });
        crowd.says(120);
        for (int i = 0; i < 5; i++) many.says.add("Autark");
        until(() -> many.asked.get() == 6, "the second one: " + many.asked);
        crowd.says(15);
        for (int i = 0; i < 5; i++) many.says.add("Autark");
        until(() -> many.asked.get() == 11, "and the third: " + many.asked);
        check(each.proving() && third.get() == 0, "nobody woke before");
        many.says.add("Hey Autark.");
        until(() -> third.get() == 1, "it was the call");
        MicSource last = each.take();
        check(last.words() == back && last.late() == 25 * LiveMic.BLOCK && each.tally().contains("3 looked at first, 2 of them no call"), "with its own beginning: " + last.words() + ", " + last.late() + ", " + each.tally());

        // a certain hit while an uncertain one is looked at; and a stop meanwhile
        for (boolean stop : new boolean[] { false, true }) {
            Hand hand = new Hand();
            Hearing slow = new Hearing();
            AtomicInteger once = new AtomicInteger();
            WakeEar both = new WakeEar(hand, hits(java.util.Map.of(50, 2, 70, 1)), back, true, new WakeProof(() -> slow));
            both.start(once::incrementAndGet, () -> { });
            hand.says(65);
            until(() -> slow.asked.get() == 1, "looked at");
            if (stop) both.stop(); else hand.says(5);
            check(!both.proving() && once.get() == (stop ? 0 : 1), stop ? "a stop ends the look" : "certain: it waits for nobody");
            slow.says.add("Hey Autark.");
            sleep(50);
            check(once.get() == (stop ? 0 : 1), "what the look still finds counts no more");
            MicSource sure = both.take();
            check(stop ? sure == null : sure.words() == back && sure.late() < SpokenAudio.RATE && sure.proved() == null, "the certain one is the take's");
        }

        // nobody could say it: it wakes, and the take gets what was heard, for its doubt
        Hand near = new Hand();
        Hearing unsure = new Hearing();
        unsure.meant = "unsure";
        AtomicInteger maybe = new AtomicInteger();
        WakeEar doubt = new WakeEar(near, hits(java.util.Map.of(50, 2)), back, true, new WakeProof(() -> unsure));
        doubt.start(maybe::incrementAndGet, () -> { });
        near.says(120);
        for (int i = 0; i < 5; i++) unsure.says.add("Hey Ottawa.");
        until(() -> maybe.get() == 1, "it wakes");
        WakeProof.Answer open = doubt.take().proved();
        check(open != null && !open.known && open.written.size() == WakeCheck.CUTS.length && "Hey Ottawa.".equals(open.first), "the take knows that nobody could say it");

        // nobody takes it for so long that the first of it is gone: the words lie so much earlier
        Hand slow = new Hand();
        WakeEar waits = new WakeEar(slow, hits(java.util.Map.of(50, 1)), back, true, null);
        waits.start(() -> { }, () -> { });
        slow.says(50);
        int keep = 20 * SpokenAudio.RATE, blocks = (keep - back) / LiveMic.BLOCK + 11, gone = back + blocks * LiveMic.BLOCK - keep;
        slow.says(blocks);
        check(gone > 0 && waits.take().words() == back - gone, "the place of the words moves with what is kept");

        // nobody to ask, or a look that breaks: as before there was one
        for (java.util.function.Supplier<WakeProof.Help> nobody : List.<java.util.function.Supplier<WakeProof.Help>>of(() -> null, () -> { throw new IllegalStateException("broken"); })) {
            Hand hand = new Hand();
            AtomicInteger once = new AtomicInteger();
            WakeEar alone = new WakeEar(hand, hits(java.util.Map.of(50, 2)), back, true, new WakeProof(nobody));
            alone.start(once::incrementAndGet, () -> { });
            hand.says(50);
            until(() -> once.get() == 1, "it wakes");
            check(alone.take().proved() == null, "and the take checks itself");
        }
    }

    private static void goesAway() throws Exception {
        Phone refusing = new Phone();
        refusing.refuses = true;
        check(!new WakeEar(refusing.mic(), (block, count) -> false, 1).start(() -> { }, () -> { }), "no microphone: it says so");
        Phone phone = new Phone();
        CountDownLatch lost = new CountDownLatch(1);
        WakeEar ear = new WakeEar(phone.mic(), (block, count) -> false, 1);
        ear.start(() -> { }, lost::countDown);
        sleep(10);
        phone.breaks = true;
        phone.refuses = true;
        await(lost, "a microphone that went is told");
        ear.stop();
        check(phone.openNow() == 0 && ear.take() == null, "and nothing stays open");
    }
}
