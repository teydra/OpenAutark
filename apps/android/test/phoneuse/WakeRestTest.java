// Owns: host checks of the listener's nap (24.12.2026): its microphone closes and opens again for one look at a time, never twice at
// once; a look in which nothing stands out ends by itself, a sound keeps it open, and the words are heard as ever after a nap. The
// real SoundGate with the app's own net tells a quiet room from a voice across it, over hundreds of looks whose sound begins as a
// microphone's does: with zeros, then swelling. The microphone is a fake one, block by block on this thread.
// Never: when it naps (WakeNapTest), or what a real phone's microphone does at its start.
package com.teydralab.autark.android.phoneuse;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Random;

public final class WakeRestTest {
    private static final Path ROOT = Paths.get(System.getProperty("autark.android"));
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** A microphone whose sound the test gives. */
    private static final class Fake implements MicSource {
        Sink to;
        Runnable lost;
        int opens;
        boolean refuses;

        @Override public boolean start(Sink sink, Runnable lost) {
            check(to == null, "never a second recording beside the first");
            if (refuses) return false;
            to = sink;
            this.lost = lost;
            opens++;
            return true;
        }

        @Override public void stop() { to = null; }

        /** Blocks in which every sample is `value`, until it is closed; how many were taken. */
        int gives(int blocks, int value) {
            short[] block = new short[LiveMic.BLOCK];
            java.util.Arrays.fill(block, (short) value);
            int taken = 0;
            for (; taken < blocks && to != null; taken++) to.heard(block, block.length);
            return taken;
        }
    }

    /** What stands out is a sample of 1000 or more, the words are one of 2000. */
    private static final class Plain implements WakeEar.Spotter {
        int heard;
        boolean stirs;

        @Override public boolean heard(short[] block, int count) {
            heard++;
            stirs = block[0] >= 1_000;
            return block[0] == 2_000;
        }

        @Override public boolean stirs() { return stirs; }
    }

    private static final int SECOND = SpokenAudio.RATE / LiveMic.BLOCK + 1;
    private static final int LASTS = WakeEar.LASTS / LiveMic.BLOCK + 1, MORE = WakeEar.MORE / LiveMic.BLOCK + 1;

    public static void main(String[] args) throws Exception {
        rests();
        looks();
        stirs();
        instants();
        words();
        wakes();
        silent();
        ends();
        cannotTell();
        byte[] net = Files.readAllBytes(ROOT.resolve("app/src/main/res/raw/hey_autark.bin"));
        for (double loud : new double[] { 12, 60, 250 }) room(net, loud);
        System.out.println("WakeRestTest: " + assertions + " assertions passed");
    }

    private static WakeEar listening(Fake mic, WakeEar.Spotter spotter, int[] heard) {
        WakeEar ear = new WakeEar(mic, spotter, 4 * LiveMic.BLOCK);
        check(ear.start(() -> heard[0]++, () -> heard[1]++, () -> { }), "it listens");
        return ear;
    }

    private static void rests() {
        Fake mic = new Fake();
        WakeEar ear = listening(mic, new Plain(), new int[2]);
        check(ear.still() == 0 && !ear.rest() && mic.to != null, "before it heard the room it does not rest");
        mic.gives(10 * SECOND, 5);
        check(ear.still() >= 10_000 && ear.still() < 11_000, "ten seconds of a still room: " + ear.still());
        mic.gives(1, 1_500);
        check(ear.still() > 10_000 && !ear.rest() && mic.to != null, "an instant's sound leaves the room still, but it does not rest in it");
        mic.gives(LASTS, 1_500);
        check(ear.still() == 0 && !ear.rest() && mic.to != null, "nor while something lasts");
        mic.gives(1, 5);
        MicSource.Sink late = mic.to;
        check(ear.rest() && mic.to == null && ear.sounds() && !ear.mute(), "then the microphone is closed, and it is no lost one");
        long still = ear.still();
        late.heard(new short[LiveMic.BLOCK], LiveMic.BLOCK);
        check(ear.still() == still && ear.rest() && ear.take() == null, "a block that still comes counts for nothing; resting twice is resting");
    }

    private static void looks() {
        Fake mic = new Fake();
        Plain spotter = new Plain();
        int[] lost = new int[2], told = new int[2];
        WakeEar ear = listening(mic, spotter, lost);
        check(!ear.look(() -> told[0]++, () -> told[1]++), "without a nap there is no look");
        mic.gives(SECOND, 5);
        ear.rest();
        for (int i = 1; i <= 50; i++) {
            check(ear.look(() -> told[0]++, () -> told[1]++) && mic.opens == i + 1, "the microphone opens for a look");
            int before = spotter.heard;
            mic.gives(5, 0);
            mic.gives(1, 1_900);
            mic.gives(WakeEar.START - 1, 5);
            check(spotter.heard == before && told[1] == 0, "its own start, however loud, is not listened to");
            mic.gives(WakeEar.LOOK / LiveMic.BLOCK, 5);
            check(told[0] == i - 1, "it looks for a whole second");
            mic.gives(3, 5);
            check(told[0] == i && told[1] == 0 && mic.to != null, "and says once that all is still");
            check(ear.rest() && mic.to == null, "then it rests again");
        }
        check(lost[0] == 0 && lost[1] == 0, "nobody heard of a word or a lost microphone");
    }

    private static void stirs() {
        Fake mic = new Fake();
        int[] heard = new int[2], told = new int[2];
        WakeEar ear = listening(mic, new Plain(), heard);
        mic.gives(SECOND, 5);
        ear.rest();
        ear.look(() -> told[0]++, () -> told[1]++);
        mic.gives(WakeEar.START, 5);
        mic.gives(2, 5);
        mic.gives(LASTS - 1, 1_500);
        check(told[1] == 0 && told[0] == 0, "an instant's sound ends nothing yet");
        mic.gives(1, 1_500);
        check(told[1] == 1 && told[0] == 0 && !ear.rest(), "one that lasts is told at once, and it does not rest now");
        check(mic.gives(20 * SECOND, 5) == 20 * SECOND && told[0] == 0 && told[1] == 1, "from then on it listens as ever, and says nothing more");
        mic.gives(1, 2_000);
        check(heard[0] == 1, "the call after that sound is heard");
        MicSource take = ear.take();
        int[] samples = { 0 };
        check(take != null && take.start((block, count) -> samples[0] += count, () -> { }), "and its take has the microphone");
        mic.gives(2, 7);
        check(samples[0] == 6 * LiveMic.BLOCK && !ear.rest() && !ear.look(() -> { }, () -> { }) && mic.to != null, "which no nap takes away: " + samples[0]);
    }

    /** A creak, or the last bit of a call: the look goes on for a while, and only what comes then ends the nap. */
    private static void instants() {
        Fake mic = new Fake();
        int[] heard = new int[2], told = new int[2];
        WakeEar ear = listening(mic, new Plain(), heard);
        mic.gives(SECOND, 5);
        ear.rest();
        for (int i = 1; i <= 50; i++) {
            ear.look(() -> told[0]++, () -> told[1]++);
            mic.gives(WakeEar.START + 10, 5);
            mic.gives(LASTS / 2, 1_500);
            mic.gives(MORE - LASTS / 2 - 2, 5);
            check(told[0] == i - 1 && told[1] == 0, "after an instant's sound it looks on for five seconds");
            mic.gives(5, 5);
            check(told[0] == i && told[1] == 0 && ear.rest(), "and rests again when nothing follows");
        }
        ear.look(() -> told[0]++, () -> told[1]++);
        mic.gives(WakeEar.START, 5);
        mic.gives(LASTS / 2 + 1, 1_500);
        mic.gives(2 * SECOND, 5);
        mic.gives(LASTS / 2 + 1, 1_500);
        check(told[0] == 50 && told[1] == 1, "a second one soon after ends the nap");
        mic.gives(MORE + SECOND, 5);
        ear.rest();
        ear.look(() -> told[0]++, () -> told[1]++);
        mic.gives(WakeEar.START, 5);
        mic.gives(2, 1_500);
        mic.gives(3 * SECOND, 5);
        mic.gives(1, 2_000);
        check(heard[0] == 1 && told[0] == 50 && told[1] == 1 && ear.take() != null, "and the call said again is heard");
    }

    private static void words() {
        Fake mic = new Fake();
        int[] heard = new int[2], told = new int[2];
        WakeEar ear = listening(mic, new Plain(), heard);
        mic.gives(SECOND, 5);
        ear.rest();
        ear.look(() -> told[0]++, () -> told[1]++);
        mic.gives(WakeEar.START, 5);
        mic.gives(1, 2_000);
        mic.gives(MORE + SECOND, 5);
        check(heard[0] == 1 && told[0] == 0 && told[1] == 0 && ear.take() != null, "the words in a look are a call, and no look any more");
    }

    private static void wakes() {
        Fake mic = new Fake();
        int[] heard = new int[2], told = new int[2];
        Plain spotter = new Plain();
        WakeEar ear = listening(mic, spotter, heard);
        mic.gives(SECOND, 5);
        ear.rest();
        check(ear.wake() && mic.to != null, "somebody is there: the microphone opens");
        int before = spotter.heard;
        mic.gives(WakeEar.START, 5);
        check(spotter.heard == before && mic.gives(60 * SECOND, 5) == 60 * SECOND && spotter.heard > before, "and stays open, but for its start");
        check(ear.wake() && mic.opens == 2, "awake it opens nothing");
        ear.rest();
        ear.look(() -> told[0]++, () -> told[1]++);
        mic.gives(WakeEar.START + 1, 5);
        check(ear.wake() && mic.opens == 3 && mic.gives(5 * SECOND, 5) == 5 * SECOND && told[0] == 0 && told[1] == 0, "in the middle of a look: it goes on for good");
        ear.rest();
        mic.refuses = true;
        check(!ear.look(() -> { }, () -> { }), "a microphone that cannot be had: it says so");
        check(!ear.wake() && mic.to == null && ear.sounds(), "somebody is there and it still cannot be had: it says so too, and never that it listens");
        check(!ear.wake() && !ear.look(() -> { }, () -> { }), "each time");
        mic.refuses = false;
        check(ear.wake() && mic.to != null && mic.opens == 4, "there again: it opens");
        before = spotter.heard;
        check(mic.gives(5 * SECOND, 5) == 5 * SECOND && spotter.heard > before && told[0] == 0 && told[1] == 0, "and listens, with nothing left of the looks before");
    }

    private static void silent() {
        Fake mic = new Fake();
        int[] told = new int[2];
        WakeEar ear = listening(mic, new Plain(), new int[2]);
        mic.gives(SECOND, 5);
        ear.rest();
        ear.look(() -> told[0]++, () -> told[1]++);
        mic.gives(2 * SECOND, 0);
        check(told[0] == 0 && told[1] == 0, "a slow microphone gets its time");
        mic.gives(2 * SECOND, 0);
        check(told[0] == 0 && told[1] == 1 && mic.to != null && !ear.mute(), "one that gives no sound ends the nap");
        mic.gives(WakeEar.MUTE / LiveMic.BLOCK, 0);
        check(ear.mute(), "and is found deaf as ever");
    }

    private static void ends() {
        Fake mic = new Fake();
        int[] heard = new int[2], told = new int[2];
        WakeEar ear = listening(mic, new Plain(), heard);
        mic.gives(SECOND, 5);
        ear.rest();
        ear.stop();
        check(!ear.look(() -> { }, () -> { }) && !ear.rest() && mic.to == null, "a stopped listener neither rests nor looks");
        WakeEar other = listening(mic, new Plain(), heard);
        mic.gives(SECOND, 5);
        other.rest();
        other.look(() -> told[0]++, () -> told[1]++);
        mic.lost.run();
        check(heard[1] == 1 && !other.rest(), "a microphone lost in a look is told as ever");
    }

    /** The ear that takes any voice, or a net without the gate: it never naps. */
    private static void cannotTell() {
        Fake mic = new Fake();
        WakeEar ear = listening(mic, (block, count) -> false, new int[2]);
        mic.gives(20 * SECOND, 5);
        check(ear.still() == 0 && !ear.rest() && mic.to != null, "what cannot tell a sound from the room does not rest");
    }

    /** Hundreds of looks into the same quiet room: none finds a sound that lasts, and few go on for an instant's. A call met anywhere
     *  ends the nap or keeps the look open, and said again right after it is heard. */
    private static void room(byte[] net, double loud) throws Exception {
        Fake mic = new Fake();
        int[] heard = new int[2], told = new int[2];
        WakeEar[] ear = { listening(mic, new SoundGate(new WordEar(net, WordEar.LOCKED)), heard) };
        Runnable still = () -> { told[0]++; check(ear[0].rest(), "after a still look it rests"); }, stirred = () -> told[1]++;
        Room room = new Room(mic, loud);
        room.goes(20 * SECOND, null, 0);
        check(ear[0].still() > 10_000 && ear[0].rest(), "a room at " + loud + " is still: " + ear[0].still());
        int looks = 600, longer = 0;
        for (int i = 0; i < looks && told[1] == 0; i++) {
            check(ear[0].look(still, stirred), "it looks");
            room.begins();
            room.goes(WakeEar.START + SECOND, null, 0);
            if (mic.to != null) longer++;
            room.goes(2 * MORE, null, 0);
        }
        System.out.println("  a room at " + loud + ": " + told[0] + " looks were still, " + longer + " of them longer, " + told[1] + " found a sound");
        check(told[1] == 0 && told[0] == looks && longer * 100 <= looks, "a still room ends no nap, and hardly a look in it goes on");
        short[] call = clip();
        int ends = 0, words = 0, open = 0, missed = 0, again = 0;
        for (int from = 0; from + LiveMic.BLOCK * 6 < call.length; from += LiveMic.BLOCK * 2) { // the look begins anywhere in the call
            told[0] = told[1] = heard[0] = 0;
            ear[0].look(still, stirred);
            room.begins();
            room.goes((call.length - from) / LiveMic.BLOCK, call, from);
            if (heard[0] > 0) words++;
            else if (told[1] > 0) ends++;
            else if (mic.to != null) open++;
            else missed++;
            if (heard[0] == 0 && mic.to != null) {
                room.goes(SECOND, null, 0);
                room.goes(call.length / LiveMic.BLOCK, call, 0);
                room.goes(SECOND, null, 0);
                if (heard[0] > 0) again++;
            }
            ear[0].stop(); // a take would have it now
            ear[0] = listening(mic, new SoundGate(new WordEar(net, WordEar.LOCKED)), heard);
            room.goes(20 * SECOND, null, 0);
            check(ear[0].rest(), "then it can rest again: still for " + ear[0].still() + " ms");
        }
        int tries = words + ends + open + missed;
        System.out.println("  of " + tries + " looks into a call " + words + " hear the words, " + ends + " end the nap, " + open + " go on, " + missed
                + " miss it; said again it is heard " + again + " times");
        check(missed * 5 <= tries, "at " + loud + ": a look into a call meets it");
        check(again == ends + open, "at " + loud + ": said again it is heard");
    }

    /** A room with its own hiss, block by block for as long as the microphone is open. */
    private static final class Room {
        final Fake mic;
        final Random random = new Random(11);
        final double[] low = { 0 };
        final double loud;
        int opened;

        Room(Fake mic, double loud) {
            this.mic = mic;
            this.loud = loud;
            this.opened = 2;
        }

        /** A microphone's start: zeros, then sound that swells over 0.13 s. */
        void begins() {
            mic.gives(3, 0);
            opened = 0;
        }

        void goes(int blocks, short[] voice, int from) {
            for (int i = 0; i < blocks && mic.to != null; i++, opened++) {
                double begins = Math.min(1, opened / 2.0), ends = Math.min(1, (opened + 1) / 2.0);
                mic.to.heard(hiss(random, low, loud, begins, ends, voice, from + i * LiveMic.BLOCK), LiveMic.BLOCK);
            }
        }
    }

    /** One block of a room (SoundGateTest.room), the voice in it as loud as speech across a room: ten times the room, at least 300. */
    private static short[] hiss(Random random, double[] low, double loud, double begins, double ends, short[] voice, int from) {
        short[] out = new short[LiveMic.BLOCK];
        for (int i = 0; i < out.length; i++) {
            low[0] = 0.97 * low[0] + 0.18 * random.nextGaussian();
            double one = (low[0] + 0.7 * random.nextGaussian()) * loud;
            if (voice != null && from + i < voice.length) one += voice[from + i] * Math.max(300, loud * 10) / 3_000;
            one *= begins + (ends - begins) * i / out.length;
            out[i] = (short) Math.max(-32768, Math.min(32767, Math.round(one)));
        }
        return out;
    }

    /** One of WordEarTest's clips: a call and what follows it. */
    private static short[] clip() throws Exception {
        ByteBuffer wav = ByteBuffer.wrap(Files.readAllBytes(ROOT.resolve("test/phoneuse/hotword/kerstin-1.wav"))).order(ByteOrder.LITTLE_ENDIAN);
        wav.position(44);
        short[] out = new short[wav.remaining() / 2];
        wav.asShortBuffer().get(out);
        return out;
    }
}
