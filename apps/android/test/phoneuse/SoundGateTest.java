// Owns: host checks of SoundGate: with it "Hey Autark" is heard on exactly the rows on which the net alone hears it – near, far
// across a room and in noise, on the locked and the lit phone, however long it was quiet before –, while in a still room and
// beside a soft fan the net does not run at all; and it is right for a net of any width and depth. The clips are WordEarTest's.
// Never: the measurement the limit was chosen by (SoundGate has its result), or a real person on a real phone.
package com.teydralab.autark.android.phoneuse;

import java.lang.reflect.Field;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Random;

public final class SoundGateTest {
    private static final Path ROOT = Paths.get(System.getProperty("autark.android"));
    private static final Path CLIPS = ROOT.resolve("test/phoneuse/hotword");
    private static final int RATE = SpokenAudio.RATE;
    private static int assertions;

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

    /** How often the net ran: WordEar's own count of rows. */
    private static int runs(WordEar ear) throws Exception {
        Field rows = WordEar.class.getDeclaredField("rows");
        rows.setAccessible(true);
        return rows.getInt(ear);
    }

    /** The rows, counted from 0, on which `spotter` hears the words. */
    private static List<Integer> heard(WakeEar.Spotter spotter, short[] sound) {
        List<Integer> out = new ArrayList<>();
        short[] block = new short[WordEar.HOP];
        for (int at = 0; at + block.length <= sound.length; at += block.length) {
            System.arraycopy(sound, at, block, 0, block.length);
            if (spotter.heard(block, block.length)) out.add(at / block.length);
        }
        return out;
    }

    private static double rms(double[] sound) {
        double sum = 0;
        for (double one : sound) sum += one * one;
        return Math.sqrt(sum / sound.length);
    }

    /** A room without a voice: the hiss of the microphone over a low rumble, this loud on average. */
    private static double[] room(int samples, double loud, long seed) {
        Random random = new Random(seed);
        double[] out = new double[samples];
        double low = 0;
        for (int i = 0; i < samples; i++) {
            low = 0.97 * low + 0.18 * random.nextGaussian();
            out[i] = low + 0.7 * random.nextGaussian();
        }
        double by = loud / rms(out);
        for (int i = 0; i < samples; i++) out[i] *= by;
        return out;
    }

    /** As it arrives across a room: the direct sound and twice as much of its echo, half a second long. */
    private static double[] far(short[] near) {
        Random random = new Random(5);
        double[] echo = new double[RATE * 2 / 5];
        double all = 0;
        for (int i = 80; i < echo.length; i++) {
            echo[i] = random.nextGaussian() * Math.pow(10, -3.0 * i / (RATE / 2.0));
            all += echo[i] * echo[i];
        }
        echo[0] = Math.sqrt(all / 2);
        double[] out = new double[near.length + echo.length];
        for (int i = 0; i < near.length; i++) for (int k = 0; k < echo.length; k++) out[i + k] += near[i] * echo[k];
        return out;
    }

    private static double[] plain(short[] sound) {
        double[] out = new double[sound.length];
        for (int i = 0; i < out.length; i++) out[i] = sound[i];
        return out;
    }

    /** `voice`, this loud on average, in `room` from the sample `from` on. */
    private static short[] in(double[] room, double[] voice, double loud, int from) {
        double by = loud / rms(voice);
        short[] out = new short[room.length];
        for (int i = 0; i < out.length; i++) {
            double one = room[i] + (i >= from && i - from < voice.length ? voice[i - from] * by : 0);
            out[i] = (short) Math.max(-32768, Math.min(32767, Math.round(one)));
        }
        return out;
    }

    /** The same rows with the gate as without, at both limits; at how many of the two the words were heard. */
    private static int same(byte[] net, short[] sound, String what) throws Exception {
        int hits = 0;
        for (float limit : new float[] { 0, WordEar.LOCKED }) {
            WordEar alone = new WordEar(net, limit), behind = new WordEar(net, limit);
            List<Integer> without = heard(alone, sound), with = heard(new SoundGate(behind), sound);
            check(with.equals(without), what + ", limit " + limit + ": heard on rows " + with + " instead of " + without);
            check(runs(behind) <= runs(alone), what + ": the net never runs more often for the gate");
            if (!without.isEmpty()) hits++;
        }
        return hits;
    }

    private static void words(byte[] net) throws Exception {
        int near = 0, far = 0, noise = 0, asked = 0;
        for (String line : new String(Files.readAllBytes(CLIPS.resolve("clips.txt")), StandardCharsets.UTF_8).split("\r?\n")) {
            if (line.isEmpty() || line.startsWith("#")) continue;
            String[] parts = line.split("\t"); // file, the sample where the words end or -, what is said
            short[] clip = sound(parts[0]);
            int from = RATE * 3, all = from + clip.length + RATE;
            int cold = same(net, clip, parts[0] + " right after the start");
            int close = same(net, in(room(all, 6, 1), plain(clip), 1_500, from), parts[0] + " near");
            int across = same(net, in(room(all, 6, 2), far(clip), 12, from), parts[0] + " across the room");
            int loud = same(net, in(room(all, 200, 3), plain(clip), 400, from), parts[0] + " in noise");
            if (parts[1].equals("-")) continue;
            asked += 2;
            near += close;
            far += across;
            noise += loud;
            check(cold == 2, parts[0] + " is heard right after the start");
        }
        System.out.println("heard of " + asked + " with the gate as without: near " + near + ", across the room " + far + ", in noise " + noise);
        check(near >= asked * 3 / 4 && far >= asked / 2 && noise >= asked / 2, "the scenes hold words the net hears");
    }

    /** The first words after a quiet the net was spared. */
    private static void afterQuiet(byte[] net) throws Exception {
        short[] clip = sound("kerstin-1.wav");
        for (int seconds : new int[] { 1, 2, 60 }) {
            int from = RATE * seconds + 111;
            short[] sound = in(room(from + clip.length + RATE, 6, 4), plain(clip), 300, from);
            check(same(net, sound, "after " + seconds + " s of quiet") == 2, "heard after " + seconds + " s of quiet");
        }
    }

    /** The microphone gave digital silence for a minute (switched off in Android's quick settings) and is there again: the first room noise
     *  after it stands out from nothing at all, and words may come with it or right after. */
    private static void afterNothing(byte[] net) throws Exception {
        short[] clip = sound("kerstin-1.wav");
        int quiet = RATE * 60 + 77;
        for (int behind : new int[] { 0, RATE / 4, RATE * 2, RATE * 6 }) {
            short[] room = in(room(behind + clip.length + RATE, 40, 9), plain(clip), 900, behind);
            short[] sound = new short[quiet + room.length];
            System.arraycopy(room, 0, sound, quiet, room.length);
            int hits = same(net, sound, "a minute of digital silence, " + behind + " samples of room, then the words");
            check(behind < RATE * 2 || hits == 2, "heard " + behind + " samples after digital silence: " + hits);
        }
        WordEar ear = new WordEar(net);
        heard(new SoundGate(ear), new short[quiet]);
        check(runs(ear) == 0, "nothing at all is nothing to run for: " + runs(ear));
    }

    /** What the phone's log says of it: a word nobody heard shows there whether the gate opened at all. */
    private static void tally(byte[] net) throws Exception {
        double[] knock = new double[RATE / 20];
        for (int i = 0; i < knock.length; i++) knock[i] = Math.sin(i * 0.3) * Math.exp(-i / 100.0);
        WordEar ear = new WordEar(net);
        SoundGate gate = new SoundGate(ear);
        check(gate.tally().equals("the net ran for 0 of 0 rows, the gate opened 0 times"), "nothing yet: " + gate.tally());
        short[] still = in(room(RATE * 10, 6, 7), knock, 0, 0), once = in(room(RATE * 10, 6, 7), knock, 2_000, RATE * 5);
        heard(gate, still);
        String before = gate.tally();
        int opened = number(before, 2), given = number(before, 0), seen = number(before, 1);
        check(seen == still.length / WordEar.HOP - 1 || seen == still.length / WordEar.HOP, "every row counts: " + before);
        for (int i = 1; i <= 3; i++) {
            heard(gate, once);
            check(number(gate.tally(), 2) == opened + i, "a knock opens it once: " + gate.tally());
        }
        check(number(gate.tally(), 1) >= seen + 3 * (once.length / WordEar.HOP), "and the rows go on: " + gate.tally());
        int more = number(gate.tally(), 0) - given;
        check(more > 3 * SoundGate.HOLD && more <= 3 * (SoundGate.HOLD + 2 * SoundGate.ROWS), "the net ran for the knocks alone: " + gate.tally());
        check(number(gate.tally(), 0) <= runs(ear), "the rows it was spared and got later count as spared");
        check(new WakeEar(null, gate, 0).tally().equals(gate.tally()), "the listener hands it on");
    }

    private static int number(String tally, int which) { return Integer.parseInt(tally.replaceAll("[^0-9]+", " ").trim().split(" ")[which]); }

    /** How often the net runs in a minute without a voice, with one knock, and while somebody talks all the time. */
    private static void spared(byte[] net) throws Exception {
        int minute = RATE * 60;
        double[] nothing = { 1 };
        for (int loud : new int[] { 0, 2, 6, 20, 60 }) {
            WordEar ear = new WordEar(net);
            SoundGate gate = new SoundGate(ear);
            short[] still = in(room(minute, loud, 10 + loud), nothing, 0, 0);
            check(heard(gate, Arrays.copyOf(still, RATE * 2)).isEmpty(), "a room says nothing");
            int start = runs(ear); // the first row sets how loud the room is, and may be an odd one
            check(start <= RATE * 2 / WordEar.HOP, "the start costs a moment: " + start);
            check(heard(gate, Arrays.copyOfRange(still, RATE * 2, minute)).isEmpty(), "a room says nothing");
            check(runs(ear) == start, "steady noise of " + loud + " does not start the net: " + (runs(ear) - start));
        }

        double[] knock = new double[RATE / 20];
        for (int i = 0; i < knock.length; i++) knock[i] = Math.sin(i * 0.3) * Math.exp(-i / 100.0);
        WordEar ear = new WordEar(net);
        heard(new SoundGate(ear), in(room(minute, 6, 7), knock, 2_000, RATE * 20));
        check(runs(ear) > SoundGate.HOLD && runs(ear) <= ear.reach + SoundGate.HOLD + 2 * SoundGate.ROWS, "a knock costs a moment: " + runs(ear));

        short[] talk = new short[minute], clip = sound("kerstin-other-9.wav");
        for (int i = 0; i < minute; i++) talk[i] = clip[i % clip.length];
        ear = new WordEar(net);
        heard(new SoundGate(ear), talk);
        check(runs(ear) > 2_700, "while somebody talks it runs nearly always: " + runs(ear));
    }

    /** A net as train.py writes it, of any size, its weights by chance: its answers go up and down with the sound. */
    private static byte[] net(int channels, int... steps) {
        Random random = new Random(channels);
        ByteBuffer out = ByteBuffer.allocate(200_000).order(ByteOrder.LITTLE_ENDIAN);
        out.put(new byte[] { 'H', 'A', '0', '1' }).putFloat(0.5f).putInt(channels).putInt(steps.length);
        for (int step : steps) out.putInt(step);
        tensors(out, random, channels * WordEar.MELS * 3, channels);
        for (int step : steps) {
            tensors(out, random, channels * 5, channels);
            tensors(out, random, channels * channels, channels);
        }
        tensors(out, random, channels, 1);
        byte[] file = new byte[out.position()];
        out.flip();
        out.get(file);
        return file;
    }

    private static void tensors(ByteBuffer out, Random random, int weights, int bias) {
        for (int size : new int[] { weights, bias }) {
            out.putFloat((float) (1 / 16_384.0 / Math.sqrt(weights / (double) bias))).putInt(size);
            for (int i = 0; i < size; i++) out.putShort((short) Math.max(-32768, Math.min(32767, random.nextGaussian() * 16_384)));
        }
    }

    /** The limit half of this net's answers to `sound` reach. */
    private static float middle(byte[] file, short[] sound) {
        WordEar ear = new WordEar(file);
        List<Float> sure = new ArrayList<>();
        for (short one : sound) {
            float[] numbers = ear.add(one);
            if (numbers != null) sure.add(ear.next(numbers));
        }
        sure.sort(null);
        return (sure.get(sure.size() / 2) + sure.get(sure.size() / 2 + 1)) / 2;
    }

    /** Where the gate is open the answer is the net's own, elsewhere there is none, whatever the net's size. */
    private static void anyNet() throws Exception {
        double[] voice = plain(sound("vctk-3.wav"));
        short[] twice = in(room(RATE * 12, 6, 8), voice, 800, RATE * 3), later = in(room(RATE * 12, 6, 8), voice, 800, RATE * 8);
        System.arraycopy(later, RATE * 7, twice, RATE * 7, RATE * 5);
        for (byte[] file : new byte[][] { net(24, 1, 2), net(48, 1, 2, 4, 8, 4), net(64, 1, 2, 4, 8, 16, 8) }) {
            float limit = middle(file, twice);
            WordEar alone = new WordEar(file, limit), behind = new WordEar(file, limit);
            SoundGate gate = new SoundGate(behind);
            int yes = 0, no = 0, closed = 0;
            short[] block = new short[WordEar.HOP];
            for (int at = 0; at + block.length <= twice.length; at += block.length) {
                System.arraycopy(twice, at, block, 0, block.length);
                int before = runs(behind);
                boolean without = alone.heard(block, block.length), with = gate.heard(block, block.length);
                if (runs(behind) == before) {
                    closed++;
                    check(!with, "no answer while it is closed");
                    continue;
                }
                check(with == without, "a net that looks back " + behind.reach + " rows answers the same at " + at);
                if (with) yes++;
                else no++;
            }
            check(closed > 200 && yes + no > 100, "open and closed: " + closed + ", " + yes + " and " + no);
            check(Math.min(yes, no) > 10, "answers of both kinds: " + yes + " and " + no);
        }
    }

    public static void main(String[] args) throws Exception {
        byte[] net = Files.readAllBytes(ROOT.resolve("app/src/main/res/raw/hey_autark.bin"));
        words(net);
        afterQuiet(net);
        afterNothing(net);
        tally(net);
        spared(net);
        anyNet();
        String hotword = new String(Files.readAllBytes(ROOT.resolve("app/src/main/java/com/teydralab/autark/android/phoneuse/Hotword.java")), StandardCharsets.UTF_8);
        check(hotword.contains("if (ear instanceof WordEar) ear = new SoundGate((WordEar) ear);"), "the listener hears through the gate");
        System.out.println("SoundGateTest: " + assertions + " assertions passed");
    }
}
