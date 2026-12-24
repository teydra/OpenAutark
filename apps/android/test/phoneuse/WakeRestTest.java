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

    public static void main(String[] args) throws Exception {
        rests();
        looks();
        stirs();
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
        check(ear.still() == 0 && !ear.rest() && mic.to != null, "nor while something stands out");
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
        mic.gives(1, 1_500);
        check(told[1] == 1 && told[0] == 0 && !ear.rest(), "a sound is told at once, and it does not rest now");
        check(mic.gives(20 * SECOND, 5) == 20 * SECOND && told[0] == 0 && told[1] == 1, "from then on it listens as ever, and says nothing more");
        mic.gives(1, 2_000);
        check(heard[0] == 1, "the call after that sound is heard");
        MicSource take = ear.take();
        int[] samples = { 0 };
        check(take != null && take.start((block, count) -> samples[0] += count, () -> { }), "and its take has the microphone");
        mic.gives(2, 7);
        check(samples[0] == 6 * LiveMic.BLOCK && !ear.rest() && !ear.look(() -> { }, () -> { }) && mic.to != null, "which no nap takes away: " + samples[0]);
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
        mic.gives(2 * SECOND, 5);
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

    /** A night's worth of looks into the same quiet room: none finds a sound; the words said across it are one. */
    private static void room(byte[] net, double loud) throws Exception {
        Fake mic = new Fake();
        int[] heard = new int[2], told = new int[2];
        WakeEar ear = listening(mic, new SoundGate(new WordEar(net, WordEar.LOCKED)), heard);
        Random random = new Random(11);
        double[] low = { 0 };
        for (int i = 0; i < 20 * SECOND; i++) mic.to.heard(hiss(random, low, loud, 1, 1, null, 0), LiveMic.BLOCK);
        check(ear.still() > 10_000 && ear.rest(), "a room at " + loud + " is still: " + ear.still());
        int looks = 600;
        for (int i = 0; i < looks; i++) {
            ear.look(() -> told[0]++, () -> told[1]++);
            look(mic, random, low, loud, null, 0);
            if (mic.to != null && !ear.rest()) ear.stop();
            if (told[1] > 0) break;
        }
        check(told[1] == 0 && told[0] == looks, "at " + loud + ": " + told[0] + " looks were still, " + told[1] + " found a sound");
        short[] call = clip();
        int met = 0, called = 0, tries = 0;
        for (int from = 0; from + LiveMic.BLOCK * 6 < call.length; from += LiveMic.BLOCK * 2) { // the look begins anywhere in the call
            tries++;
            told[1] = heard[0] = 0;
            ear.look(() -> told[0]++, () -> told[1]++);
            look(mic, random, low, loud, call, from);
            for (int i = 0; i < 10 * SECOND; i++) mic.to.heard(hiss(random, low, loud, 1, 1, null, 0), LiveMic.BLOCK);
            if (told[1] + heard[0] > 0) met++;
            if (heard[0] > 0) { // the words themselves, whole enough: a take would follow
                called++;
                ear.stop();
                ear = listening(mic, new SoundGate(new WordEar(net, WordEar.LOCKED)), heard);
                for (int i = 0; i < 20 * SECOND; i++) mic.to.heard(hiss(random, low, loud, 1, 1, null, 0), LiveMic.BLOCK);
            }
            check(ear.rest(), "after the sound it can rest again: still for " + ear.still() + " ms");
        }
        check(tries > 0 && met * 10 >= tries * 8, "at " + loud + ": a look into a call meets it " + met + " of " + tries + " times");
        System.out.println("  a room at " + loud + ": " + looks + " looks still, a call met " + met + " of " + tries + ", heard at once " + called);
    }

    private static void look(Fake mic, Random random, double[] low, double loud, short[] voice, int from) {
        mic.gives(3, 0);
        int blocks = Math.max(2 + SECOND + WakeEar.START, voice == null ? 0 : (voice.length - from) / LiveMic.BLOCK + 1);
        for (int i = 0; i < blocks; i++) {
            double begins = Math.min(1, i / 2.0), ends = Math.min(1, (i + 1) / 2.0); // swelling over 0.13 s
            mic.to.heard(hiss(random, low, loud, begins, ends, voice, from + i * LiveMic.BLOCK), LiveMic.BLOCK);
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
