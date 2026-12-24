// Owns: host checks of WakeSignal: a dark phone shakes as strongly as it can and a lit one lightly, the three signals differ, their
// sounds do not click and stay short and quiet, and the thump at the hit, mixed into the clips of test/phoneuse/hotword as the
// phone's own microphone would take it down, neither hides what is said next, nor counts as speech, nor sounds like the words.
// Never: how strong or loud it feels (only a real phone says that), or whether the PC's hearing model writes the same words.
package com.teydralab.autark.android.phoneuse;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Arrays;

public final class WakeSignalTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static final Path ROOT = Paths.get(System.getProperty("autark.android"));
    private static final int BLOCK = 320;

    private static short[] clip(String name) throws IOException {
        byte[] file = Files.readAllBytes(ROOT.resolve("test/phoneuse/hotword").resolve(name));
        short[] out = new short[(file.length - 44) / 2];
        ByteBuffer wav = ByteBuffer.wrap(file).order(ByteOrder.LITTLE_ENDIAN);
        wav.position(44);
        wav.asShortBuffer().get(out);
        return out;
    }

    private static int peak(short[] sound) {
        int top = 0;
        for (short s : sound) top = Math.max(top, Math.abs(s));
        return top;
    }

    /** How much of `hertz` is in it. */
    private static double part(short[] sound, double hertz) {
        double re = 0, im = 0;
        for (int i = 0; i < sound.length; i++) {
            re += sound[i] * Math.cos(2 * Math.PI * hertz * i / WakeSignal.RATE);
            im += sound[i] * Math.sin(2 * Math.PI * hertz * i / WakeSignal.RATE);
        }
        return Math.hypot(re, im) / sound.length;
    }

    /** As the microphone takes it down: 16 kHz, `loud` at its peak. */
    private static short[] taken(short[] sound, int loud) {
        short[] out = new short[sound.length / 3];
        double by = (double) loud / peak(sound);
        for (int i = 0; i < out.length; i++) out[i] = (short) Math.round(by * (sound[3 * i] + sound[3 * i + 1] + sound[3 * i + 2]) / 3);
        return out;
    }

    private static void mix(short[] into, short[] sound, int at) {
        for (int i = 0; i < sound.length && at + i < into.length; i++) into[at + i] = (short) Math.max(-32768, Math.min(32767, into[at + i] + sound[i]));
    }

    /** The last moment somebody was heard, in seconds (-1: nobody). */
    private static double last(VoiceEar ear, short[] sound, int from, int to) {
        ear.clear();
        ear.humming(from, to);
        double last = -1;
        short[] block = new short[BLOCK];
        for (int at = 0; at + BLOCK <= sound.length; at += BLOCK) {
            System.arraycopy(sound, at, block, 0, BLOCK);
            if (ear.heard(block, BLOCK)) last = (at + BLOCK) / 16_000.0;
        }
        return last;
    }

    private static boolean words(WordEar ear, short[] sound) {
        ear.clear();
        boolean heard = false;
        short[] block = new short[BLOCK];
        for (int at = 0; at + BLOCK <= sound.length; at += BLOCK) {
            System.arraycopy(sound, at, block, 0, BLOCK);
            heard |= ear.heard(block, BLOCK);
        }
        return heard;
    }

    public static void main(String[] args) throws Exception {
        for (WakeSignal signal : WakeSignal.values()) {
            for (boolean dark : new boolean[] { true, false }) {
                long[] shakes = signal.shakes(dark);
                int[] strengths = signal.strengths(dark);
                check(shakes.length == strengths.length, signal + ": a strength for each step");
                for (int i = 0; i < shakes.length; i++) {
                    check(strengths[i] == (i % 2 == 0 ? 0 : dark ? 255 : WakeSignal.LIGHT), signal + ": still in the pauses, else " + (dark ? "full" : "light"));
                    check(i == 0 || shakes[i] > 0, signal + ": no empty step");
                    if (i % 2 == 1 && !dark) check(shakes[i] < signal.shakes(true)[i], signal + " is shorter on a lit phone");
                }
            }
            short[] sound = signal.sound();
            int top = peak(sound), millisecond = WakeSignal.RATE / 1_000;
            check(sound.length <= WakeSignal.RATE / 4, signal + " is over within a quarter of a second: " + sound.length);
            check(top > 3_000 && top < 10_000, signal + " is quiet, with room to spare: " + top);
            check(sound[0] == 0 && sound[sound.length - 1] == 0, signal + " begins and ends at zero");
            check(peak(Arrays.copyOf(sound, millisecond)) < top / 20 && peak(Arrays.copyOfRange(sound, sound.length - millisecond, sound.length)) < top / 20, signal + " fades in and out");
            for (int i = 1; i < sound.length; i++) check(Math.abs(sound[i] - sound[i - 1]) < top / 5, signal + " jumps nowhere: " + i);
        }
        check(WakeSignal.WOKE.shakes(true)[1] >= 2 * 80, "at the hit a dark phone shakes far longer than the faint 80 ms before");
        check(WakeSignal.DONE.shakes(true).length == 2 && WakeSignal.GONE.shakes(true).length == 4, "done shakes once, gone twice");
        check(WakeSignal.THUMP_MS <= WakeSignal.WOKE_MS && 100 + WakeSignal.WOKE_MS + 50 <= VoiceEar.HUM_MS - LiveMic.REST_MS, "motor and thump are still again while the ear expects them");
        short[] thump = WakeSignal.WOKE.sound(), done = WakeSignal.DONE.sound(), gone = WakeSignal.GONE.sound();
        check(part(thump, 220) > 10 * part(thump, 110) && part(thump, 220) > 10 * part(thump, 880), "the thump lies where a phone's speaker begins, and not higher");
        short[] up = Arrays.copyOfRange(done, done.length / 2, done.length), down = Arrays.copyOfRange(gone, gone.length / 2, gone.length), start = Arrays.copyOf(done, done.length / 2);
        check(part(start, 587) > 5 * part(start, 880) && part(up, 880) > 5 * part(up, 587), "done goes up");
        check(part(down, 392) > 5 * part(down, 587), "gone goes down");

        VoiceEar ear = new VoiceEar(Files.readAllBytes(ROOT.resolve("app/src/main/res/raw/silero_vad.bin")));
        WordEar word = new WordEar(Files.readAllBytes(ROOT.resolve("app/src/main/res/raw/hey_autark.bin")), WordEar.LOCKED);
        for (WakeSignal signal : WakeSignal.values()) for (int loud : new int[] { 1_000, 4_000, 12_000 }) {
            short[] alone = new short[16_000 * 3];
            mix(alone, taken(signal.sound(), loud), 16_000);
            check(!words(word, alone), signal + " at " + loud + " is not the words for the listener that comes back");
        }
        // the person a few steps away; the thump comes 100 ms after the hit was noticed, and that up to REST_MS after the words, and
        // after the look for a voice (VoiceGate), which the take knows of (MicSource.late)
        for (String name : new String[] { "kerstin-1.wav", "vctk-3.wav", "libritts-1.wav" }) for (int loud : new int[] { 1_000, 4_000, 12_000 }) for (int look : new int[] { 0, 400 }) for (int late : new int[] { look, look + (int) LiveMic.REST_MS }) {
            String where = name + ", thump at " + loud + ", " + late + " ms late, " + look + " of them for the look: ";
            short[] said = clip(name), own = taken(thump, loud);
            for (int i = 0; i < said.length; i++) said[i] /= 4;
            int hit = said.length, at = hit + (100 + late) * 16, until = hit + SpokenAudio.samples(look + VoiceEar.HUM_MS);
            short[] pause = Arrays.copyOf(said, hit + 32_000);
            double quiet = last(ear, pause, 0, 0);
            mix(pause, own, at);
            double after = last(ear, pause, hit, until);
            check(after < quiet + 0.4 + late / 1_000.0, where + "a pause begins at most a moment later: " + quiet + ", " + after);
            for (int gap : new int[] { 0, 16_000 }) { // the person talks right on, over the thump; or after a breath
                short[] take = Arrays.copyOf(said, hit + gap + said.length);
                System.arraycopy(said, 0, take, hit + gap, said.length);
                double clean = last(ear, take, hit, until);
                mix(take, own, at);
                double mixed = last(ear, take, hit, until);
                check(Math.abs(mixed - clean) < 0.1, where + "what follows is heard to the same end: " + clean + ", " + mixed);
                if (look == 0) check(words(word, Arrays.copyOfRange(take, hit, take.length)), where + "words said right after it are still known, gap " + gap); // later on the loudest thump may cover one of them
            }
        }
        System.out.println("WakeSignalTest: " + assertions + " assertions passed");
    }
}
