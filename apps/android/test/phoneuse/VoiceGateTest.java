// Owns: host checks of VoiceGate with the app's own two nets: a real hiss without a voice that the words' net alone takes for "Hey
// Autark" starts nothing, and the call right after it is heard as ever; every call the ear hears it still hears, near, far, in noise
// and softly; a voice counts where the words were and not before them, a trace of one only where the words' net is sure; it asks the
// voice net at hits only and hears no sound twice; the net has run before the first hit comes, and the log says how long a look took;
// a phone without the voice net listens as before.
// The calls are WordEarTest's clips, hiss.wav is a recording of a hiss by Zabuhailo (Freesound 146963, CC0).
// Never: the measurement the limit was chosen by (hotword/README.md has it), or a real person on a real phone.
package com.teydralab.autark.android.phoneuse;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;

public final class VoiceGateTest {
    private static final Path ROOT = Paths.get(System.getProperty("autark.android"));
    private static final Path CLIPS = ROOT.resolve("test/phoneuse/hotword");
    private static final int RATE = SpokenAudio.RATE;
    private static int assertions;
    private static byte[] words, voice;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** 16 kHz mono PCM16 behind a plain 44-byte header (WordEarTest checks that). */
    private static short[] sound(String name) throws Exception {
        ByteBuffer wav = ByteBuffer.wrap(Files.readAllBytes(CLIPS.resolve(name))).order(ByteOrder.LITTLE_ENDIAN);
        wav.position(44);
        short[] out = new short[wav.remaining() / 2];
        wav.asShortBuffer().get(out);
        return out;
    }

    /** `sound`, times `by`, `from` samples into a room that hisses this loud, and two seconds of the room behind it. */
    private static short[] in(double loud, long seed, short[] sound, double by, int from) {
        Random random = new Random(seed);
        short[] out = new short[from + sound.length + 2 * RATE];
        for (int i = 0; i < out.length; i++) {
            double one = loud * random.nextGaussian() + (i >= from && i - from < sound.length ? by * sound[i - from] : 0);
            out[i] = (short) Math.max(-32768, Math.min(32767, Math.round(one)));
        }
        return out;
    }

    private static short[] join(short[] first, short[] then) {
        short[] out = java.util.Arrays.copyOf(first, first.length + then.length);
        System.arraycopy(then, 0, out, first.length, then.length);
        return out;
    }

    /** Counts what the gate tells the log: [0] hits let go, [1] looks. */
    private static java.util.function.Consumer<String> log(int[] told) {
        return (line) -> {
            boolean gone = line.equals("a hit let go, there was no voice in it");
            check(gone || line.matches("the look for a voice took \\d+ ms, (first|later)"), "a line of the log: " + line);
            told[gone ? 0 : 1]++;
        };
    }

    private static WakeEar.Spotter alone(float limit) { return new SoundGate(new WordEar(words, limit)); }

    /** The blocks, as the microphone gives them, at which `spotter` hears the words. */
    private static List<Integer> heard(WakeEar.Spotter spotter, short[] sound) { return heard(spotter, sound, LiveMic.BLOCK); }

    private static List<Integer> heard(WakeEar.Spotter spotter, short[] sound, int size) {
        List<Integer> out = new ArrayList<>();
        short[] block = new short[size];
        for (int at = 0; at + size <= sound.length; at += size) {
            System.arraycopy(sound, at, block, 0, size);
            if (spotter.heard(block, size)) out.add(at / size);
        }
        return out;
    }

    /** What started the phone without anybody speaking: without the gate it still does, with it nothing happens and one line is
     *  written; and who calls right after it is heard at the very moment the ear alone hears them. */
    private static void hiss() throws Exception {
        short[] hiss = sound("hiss.wav"), call = in(5, 9, sound("kerstin-1.wav"), 1, RATE / 2);
        int fooled = 0;
        for (float limit : new float[] { 0, WordEar.LOCKED }) for (long seed = 1; seed <= 6; seed++) {
            short[] sound = join(in(5, seed, hiss, seed % 2 == 0 ? 1 : 0.4, 3 * RATE), call);
            int until = (sound.length - call.length) / LiveMic.BLOCK;
            List<Integer> without = heard(alone(limit), sound);
            int[] told = { 0, 0 };
            VoiceGate gate = new VoiceGate(alone(limit), () -> new VoiceEar(voice), log(told));
            List<Integer> with = heard(gate, sound);
            boolean wrong = !without.isEmpty() && without.get(0) < until;
            if (wrong) fooled++;
            check(with.isEmpty() || with.get(0) >= until, "a hiss is no call, limit " + limit + ", room " + seed + ": " + with);
            check(told[0] == (wrong ? 1 : 0), "a hit without a voice is told once, when it is over: " + told[0]);
            check(gate.tally().endsWith(", " + told[0] + " hits let go for want of a voice"), "and counted: " + gate.tally());
            without.removeIf(at -> at < until);
            check(!without.isEmpty() && with.equals(without), "the call right after it is heard: " + with + " instead of " + without);
        }
        System.out.println("a hiss alone would have started the phone in " + fooled + " of 12 rooms, and did in none");
        check(fooled >= 6, "the hiss fools the net of the words, else this shows nothing: " + fooled);
    }

    /** Every call the ear hears, at the same block. */
    private static void calls() throws Exception {
        int all = 0;
        for (String line : new String(Files.readAllBytes(CLIPS.resolve("clips.txt")), StandardCharsets.UTF_8).split("\r?\n")) {
            if (line.isEmpty() || line.startsWith("#")) continue;
            String[] parts = line.split("\t"); // file, the sample where the words end or -, what is said
            if (parts[1].equals("-")) continue;
            short[] clip = sound(parts[0]);
            short[][] scenes = { clip, in(5, 1, clip, 1, 3 * RATE), in(5, 2, clip, 0.05, 3 * RATE), in(200, 3, clip, 0.4, 3 * RATE) };
            for (int scene = 0; scene < scenes.length; scene++) for (float limit : new float[] { 0, WordEar.LOCKED }) {
                List<Integer> without = heard(alone(limit), scenes[scene]);
                int[] told = { 0, 0 };
                List<Integer> with = heard(new VoiceGate(alone(limit), () -> new VoiceEar(voice), log(told)), scenes[scene]);
                check(with.equals(without), parts[0] + ", scene " + scene + ", limit " + limit + ": heard at " + with + " instead of " + without);
                check(told[0] == 0, "nobody is told of a call that was heard");
                if (!without.isEmpty()) all++;
            }
        }
        System.out.println("calls heard with the gate as without: " + all);
        check(all >= 40, "the scenes hold calls the net hears: " + all);
    }

    /** An ear that is sure from the block `from` to the one before `to`, to see what the gate does then. */
    private static WakeEar.Spotter cue(int from, int to) { return cue(from, to, 0.7f); }

    private static WakeEar.Spotter cue(int from, int to, float sure) {
        return new WakeEar.Spotter() {
            @Override public float sure() { return at > from && at <= to ? sure : 0; }
            private int at;
            @Override public boolean heard(short[] block, int count) {
                int now = at++;
                return now >= from && now < to;
            }
            @Override public String tally() { return "on cue"; }
        };
    }

    /** The voice net is fetched once, with the first sound; asked again at the next blocks it says the same as asked once. */
    private static void asked() throws Exception {
        short[] still = in(5, 4, new short[0], 0, 8 * RATE), call = in(5, 5, sound("vctk-3.wav"), 1, 3 * RATE);
        int[] loads = { 0 };
        java.util.function.Supplier<VoiceEar> load = () -> { loads[0]++; return new VoiceEar(voice); };
        int[] told = { 0, 0 };
        VoiceGate gate = new VoiceGate(cue(40, 60), load, log(told));
        gate.heard(new short[LiveMic.BLOCK], LiveMic.BLOCK);
        check(loads[0] == 1, "the net is there before the first hit: " + loads[0]);
        check(heard(gate, still).isEmpty() && loads[0] == 1, "a still room has no voice, however sure the ear is; the net is fetched once: " + loads[0]);
        check(told[0] == 1 && gate.tally().equals("on cue, 1 hits let go for want of a voice"), "twenty blocks in a row are one hit: " + told[0]);
        check(told[1] == 1, "and one look for the log: " + told[1]);
        check(heard(new VoiceGate(cue(40, 43, VoiceGate.SURE), load, log(told)), still).size() == 3 && told[0] == 1 && told[1] == 1,
            "an ear that is as sure as this is believed without a voice (a whisper), and without a look");
        VoiceGate whisper = new VoiceGate(cue(40, 41, 0.95f), load, log(new int[] { 0, 0 }));
        check(heard(whisper, still).size() == 1 && whisper.unsure(), "but never certain: without a voice it is looked at first (WakeProof)");
        VoiceGate stopped = new VoiceGate(cue(40, 60), load, log(told));
        heard(stopped, java.util.Arrays.copyOf(still, 50 * LiveMic.BLOCK));
        check(told[0] == 1 && stopped.tally().equals("on cue, 1 hits let go for want of a voice"), "a listener that is stopped meanwhile has counted it: " + stopped.tally());
        int speaks = (3 * RATE - 8_000) / LiveMic.BLOCK - 4;
        VoiceGate late = new VoiceGate(cue(speaks, (3 * RATE + 20_800) / LiveMic.BLOCK), load, log(told));
        check(!heard(late, call).isEmpty() && told[0] == 1 && late.tally().equals("on cue, 0 hits let go for want of a voice"), "a hit whose voice comes a moment later is a call, and none that was let go: " + late.tally());
        SoundGate gated = new SoundGate(new WordEar(words, 0));
        WordEar plain = new WordEar(words, 0);
        short[] block = new short[LiveMic.BLOCK];
        float most = 0;
        for (int at = 0; at + block.length <= call.length; at += block.length) {
            System.arraycopy(call, at, block, 0, block.length);
            boolean hit = gated.heard(block, block.length);
            plain.heard(block, block.length);
            check(!hit || Math.abs(gated.sure() - plain.sure()) < 1e-4, "behind the gate the ear is as sure as without: " + gated.sure() + ", " + plain.sure());
            check(!hit || gated.sure() > 0.6f, "and a hit is one it was sure of: " + gated.sure());
            most = Math.max(most, gated.sure());
        }
        check(most > 0.66f, "it was sure of the call once: " + most);
        int end = 3 * RATE + 20_800;
        for (int size : new int[] { 160, 512, 1_000, LiveMic.BLOCK, 4_000 }) {
            int last = end / size;
            int once = heard(new VoiceGate(cue(last, last + 1), load, (line) -> {}), call, size).size();
            List<Integer> often = heard(new VoiceGate(cue(0, last + 1), load, (line) -> {}), call, size);
            check(once == 1 && often.contains(last), "blocks of " + size + ": a voice is there, asked once or all the time: " + once + ", " + often.size());
            check(often.get(0) * size > 3 * RATE - 8_000, "and not before somebody speaks: " + often.get(0) * size);
        }
    }

    /** A ring of LOOK blocks, the newest before `next`: `many` of them likely to `likely`, the newest of those `ago` blocks back. */
    private static float[] ring(int next, int ago, int many, float likely) {
        float[] out = new float[VoiceGate.LOOK];
        for (int i = 0; i < many; i++) out[(next - 1 - ago - i + 2 * VoiceGate.LOOK) % VoiceGate.LOOK] = likely;
        return out;
    }

    /** What counts as a voice: enough clear blocks among the newest, or a trace where the net of the words is sure to GOOD; wherever the
     *  ring begins. */
    private static void rule() {
        int clear = VoiceGate.ENOUGH, trace = VoiceGate.TRACE, last = VoiceGate.WORDS;
        for (int next : new int[] { 0, 7, 30, VoiceGate.LOOK - 1 }) {
            check(VoiceGate.spoken(ring(next, 0, clear, VoiceGate.CLEAR), next, 0), "a clear voice needs no sure ear, ring at " + next);
            check(!VoiceGate.spoken(ring(next, 0, clear - 1, 1), next, 0.89f), "a voice for a moment is none, ring at " + next);
            check(VoiceGate.spoken(ring(next, last - clear, clear, 1), next, 0), "the whole 0.8 s count, ring at " + next);
            check(!VoiceGate.spoken(ring(next, last - clear + 1, clear, 1), next, 0), "and nothing before them, ring at " + next);
            check(!VoiceGate.spoken(ring(next, last, VoiceGate.LOOK - last, 1), next, 0.89f), "however long somebody spoke before, ring at " + next);
            check(VoiceGate.spoken(ring(next, 0, trace, VoiceGate.FAINT), next, VoiceGate.GOOD), "a trace is enough for a sure ear, ring at " + next);
            check(!VoiceGate.spoken(ring(next, 0, last, 0.39f), next, 0.69f), "and not for an unsure one, ring at " + next);
            check(!VoiceGate.spoken(ring(next, 0, trace - 1, 0.39f), next, 0.89f), "less than a trace is nothing, ring at " + next);
            check(!VoiceGate.spoken(ring(next, 0, last, 0.14f), next, 0.89f), "nor is what is hardly likely, ring at " + next);
        }
    }

    /** With the real net: a hit while somebody speaks has a voice, one a good second after the last word has none, though that voice is
     *  still in the two seconds the gate keeps. */
    private static void before() throws Exception {
        for (String name : new String[] { "vctk-3.wav", "kerstin-1.wav", "libritts-1.wav" }) {
            short[] words = java.util.Arrays.copyOf(sound(name), 20_800), call = in(5, 11, words, 1, 3 * RATE);
            int end = (3 * RATE + words.length) / LiveMic.BLOCK, late = end + 1_200 * RATE / 1_000 / LiveMic.BLOCK;
            check(heard(new VoiceGate(cue(end, end + 1, 0.6f), () -> new VoiceEar(voice), (line) -> {}), call).size() == 1, name + ": the voice is where the words were");
            for (float sure : new float[] { 0.6f, 0.9f, 0.95f }) {
                VoiceGate gate = new VoiceGate(cue(end, end + 1, sure), () -> new VoiceEar(voice), (line) -> {});
                check(heard(gate, call).size() == 1 && gate.unsure() == (sure < VoiceGate.CERTAIN), name + ": certain is a voice with an ear that is as sure as this: " + sure);
            }
            check(heard(new VoiceGate(cue(late, late + 1, 0.89f), () -> new VoiceEar(voice), (line) -> {}), call).isEmpty(), name + ": a voice before is no call");
        }
    }

    /** The net runs on silence before the first look, a block at a time, and that changes nothing in what it then says: a hit comes at
     *  the 1st, the 10th or the 200th block to the same end. */
    private static void warm() throws Exception {
        short[] clip = sound("vctk-3.wav");
        for (int before : new int[] { 1, 10, 200 }) {
            short[] call = in(5, 7, clip, 1, before * LiveMic.BLOCK);
            int last = (before * LiveMic.BLOCK + 20_800) / LiveMic.BLOCK;
            check(heard(new VoiceGate(cue(last, last + 1), () -> new VoiceEar(voice), (line) -> {}), call).size() == 1, "a voice after " + before + " blocks is one");
            short[] still = in(5, 8, new short[0], 0, (before + 5) * LiveMic.BLOCK);
            check(heard(new VoiceGate(cue(before, before + 3), () -> new VoiceEar(voice), (line) -> {}), still).isEmpty(), "and none is none after " + before);
        }
    }

    /** As on a phone where the net's file cannot be read, or there is no room for it. */
    private static void withoutNet() throws Exception {
        short[] still = in(5, 6, new short[0], 0, 4 * RATE);
        for (boolean full : new boolean[] { false, true }) {
            int[] tries = { 0 };
            VoiceGate gate = new VoiceGate(cue(30, 33), () -> { tries[0]++; if (full) throw new OutOfMemoryError("test"); return new VoiceEar(new byte[64]); }, (line) -> { throw new AssertionError("nothing is let go: " + line); });
            check(heard(gate, still).size() == 3 && tries[0] == 1, "without the voice net every hit counts, as before; it is tried once: " + tries[0]);
        }
    }

    public static void main(String[] args) throws Exception {
        words = Files.readAllBytes(ROOT.resolve("app/src/main/res/raw/hey_autark.bin"));
        voice = Files.readAllBytes(ROOT.resolve("app/src/main/res/raw/silero_vad.bin"));
        hiss();
        calls();
        rule();
        asked();
        before();
        warm();
        withoutNet();
        String hotword = new String(Files.readAllBytes(ROOT.resolve("app/src/main/java/com/teydralab/autark/android/phoneuse/Hotword.java")), StandardCharsets.UTF_8);
        int gate = hotword.indexOf("ear = new VoiceGate(ear, () -> new VoiceEar(net(context, R.raw.silero_vad))");
        check(gate > 0 && gate < hotword.indexOf("return new WakeEar(new Mic(context, true), ear"), "the listener asks for a voice before it reacts");
        System.out.println("VoiceGateTest: " + assertions + " assertions passed");
    }
}
