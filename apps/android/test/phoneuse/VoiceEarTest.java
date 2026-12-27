// Owns: host checks of VoiceEar with the app's own net (res/raw/silero_vad.bin) on the clips of test/phoneuse/hotword: the numbers
// are the published net's (voice.txt), a person is heard from their first word on, and what only is loud – a fan, a hum, a
// voice far behind theirs – is a pause.
// Never: the measurement of pauses in whole takes (hotword/README.md has it) or a real room.
package com.teydralab.autark.android.phoneuse;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Random;

public final class VoiceEarTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static final Path ROOT = Paths.get(System.getProperty("autark.android"));
    private static final Path CLIPS = ROOT.resolve("test/phoneuse/hotword");
    private static final int BLOCK = 320;

    private static short[] sound(String name) throws IOException {
        byte[] file = Files.readAllBytes(CLIPS.resolve(name));
        short[] out = new short[(file.length - 44) / 2];
        ByteBuffer wav = ByteBuffer.wrap(file).order(ByteOrder.LITTLE_ENDIAN);
        wav.position(44);
        wav.asShortBuffer().get(out);
        return out;
    }

    /** The last moment somebody was heard, in seconds from the start (-1: nobody). */
    private static double last(VoiceEar ear, short[] sound) {
        double last = -1;
        short[] block = new short[BLOCK];
        for (int at = 0; at + BLOCK <= sound.length; at += BLOCK) {
            System.arraycopy(sound, at, block, 0, BLOCK);
            if (ear.heard(block, BLOCK)) last = (at + BLOCK) / 16_000.0;
        }
        return last;
    }

    private static VoiceEar fresh(VoiceEar ear, int from, int to) {
        ear.clear();
        ear.humming(from, to);
        return ear;
    }

    private static double loud(short[] sound) {
        double sum = 0;
        for (short s : sound) sum += (double) s * s;
        return Math.sqrt(sum / sound.length);
    }

    /** `first`, then `seconds` of nothing, and over all of it `noise` (repeated) at `level`. */
    private static short[] over(short[] first, int seconds, short[] noise, double level) {
        short[] out = Arrays.copyOf(first, first.length + seconds * 16_000);
        double by = noise == null ? 0 : level / loud(noise);
        for (int i = 0; noise != null && i < out.length; i++) out[i] = (short) Math.max(-32768, Math.min(32767, out[i] + Math.round(by * noise[i % noise.length])));
        return out;
    }

    public static void main(String[] args) throws Exception {
        byte[] net = Files.readAllBytes(ROOT.resolve("app/src/main/res/raw/silero_vad.bin"));
        int clips = 0;
        for (String line : new String(Files.readAllBytes(CLIPS.resolve("voice.txt")), StandardCharsets.UTF_8).split("\r?\n")) {
            if (line.isEmpty() || line.startsWith("#")) continue;
            String[] parts = line.split("\t"), numbers = parts[1].split(" ");
            float[] mine = new VoiceEar(net).all(sound(parts[0]));
            check(mine.length == numbers.length, parts[0] + " has as many numbers: " + mine.length);
            for (int i = 0; i < mine.length; i++) check(Math.abs(mine[i] - Float.parseFloat(numbers[i])) < 0.02, parts[0] + ", block " + i + " is the published net's " + numbers[i] + ", not " + mine[i]);
            clips++;
        }
        check(clips == 2, "both clips: " + clips);

        VoiceEar ear = new VoiceEar(net);
        short[] fan = new short[16_000 * 4];
        Random random = new Random(1);
        double low = 0;
        for (int i = 0; i < fan.length; i++) fan[i] = (short) (low = 0.9 * low + 600 * random.nextGaussian()); // a dull rush
        for (String name : new String[] { "kerstin-1.wav", "vctk-3.wav", "libritts-1.wav" }) {
            short[] said = sound(name);
            double ends = said.length / 16_000.0, own = loud(said);
            check(own > SpokenAudio.THRESHOLD, name + " is a voice near the phone");
            for (Object[] room : new Object[][] { { "nothing", null, 0.0 }, { "a fan", fan, own / 4 }, { "a loud fan", fan, own / 2 }, { "somebody far off", sound("kerstin-other-9.wav"), own / 10 } }) {
                short[] take = over(said, 4, (short[]) room[1], (Double) room[2]);
                ear.clear();
                double last = last(ear, take);
                check(last > ends - 1 && last < ends + 0.5, name + " beside " + room[0] + ": the person ends at " + ends + ", heard until " + last);
                if ("a loud fan".equals(room[0])) check(loud(Arrays.copyOfRange(take, said.length + 16_000, take.length)) > SpokenAudio.THRESHOLD, "loudness alone would never hear that pause");
            }
        }
        ear.clear();
        check(last(ear, over(new short[0], 4, fan, 3_000)) < 0, "a fan is nobody");
        ear.clear();
        check(last(ear, new short[16_000 * 4]) < 0, "silence is nobody");
        // the phone's own answer to "Hey Autark" (WakeLine.woke on a dark phone) lands in the take: a motor's hum on a table, the person a few steps away
        for (String name : new String[] { "kerstin-1.wav", "vctk-3.wav", "libritts-1.wav" }) for (int hertz : new int[] { 130, 170, 230 }) for (int look : new int[] { 0, 150, 1_000 }) for (int late : new int[] { look, look + (int) LiveMic.REST_MS }) {
            short[] said = sound(name);
            for (int i = 0; i < said.length; i++) said[i] /= 4;
            int shake = SpokenAudio.samples(WakeSignal.WOKE_MS), hit = said.length, hum = hit + (100 + late) * 16, more = hum + 16_000, until = hit + SpokenAudio.samples(look + VoiceEar.HUM_MS); // the motor starts 100 ms after the hit was noticed and looked at (MicSource.late)
            short[] take = Arrays.copyOf(said, more + said.length);
            System.arraycopy(said, 0, take, more, said.length);
            double quiet = last(fresh(ear, 0, 0), Arrays.copyOf(take, more)), ends = take.length / 16_000.0;
            for (int i = 0; i < shake; i++) take[hum + i] = (short) (12_000 * Math.min(1, Math.min(i, shake - i) / 160.0)
                    * (Math.sin(2 * Math.PI * hertz * i / 16_000) + 0.3 * Math.sin(6 * Math.PI * hertz * i / 16_000)));
            double pause = last(fresh(ear, hit, until), Arrays.copyOf(take, more)), all = last(fresh(ear, hit, until), take);
            check(pause < quiet + 0.4 + late / 1_000.0, name + ": after the vibration a pause begins at most a moment later: " + quiet + ", " + pause);
            check(all > ends - 0.1, name + " is heard to the end after a vibration of " + hertz + " Hz: " + ends + ", " + all);
            if (late > look && look > 0) check(last(fresh(ear, hit, until - SpokenAudio.samples(look)), take) < more / 16_000.0, name + ": a take that knows nothing of a look of " + look + " ms loses them");
            if (late == 0) check(last(fresh(ear, 0, 0), take) < more / 16_000.0, name + ": taken for the person's loudness, " + hertz + " Hz would silence them");
        }
        short[] twice = over(sound("vctk-3.wav"), 3, null, 0), again = Arrays.copyOf(twice, twice.length + 30_000);
        System.arraycopy(sound("vctk-3.wav"), 0, again, twice.length, Math.min(30_000, sound("vctk-3.wav").length));
        ear.clear();
        check(last(ear, again) > again.length / 16_000.0 - 1, "after a pause the person is heard again");

        // the same voice again after a pause, 20 dB softer: not the person speaking, but it may be him beginning – for a moment
        short[] person = sound("vctk-3.wav"), both = Arrays.copyOf(over(person, 2, null, 0), 2 * person.length + 32_000);
        for (int i = 0; i < person.length; i++) both[person.length + 32_000 + i] = (short) (person[i] / 10);
        ear.clear();
        int from = person.length + 32_000, waits = 0;
        check(last(ear, Arrays.copyOf(both, from)) > 0 && ear.softFor() == 0, "2 s of quiet: nothing to wait for");
        check(ear.voiceFrom() > 0 && ear.voiceTo() > ear.voiceFrom() && ear.voiceTo() <= from - SpokenAudio.samples(1_500), "and it knows where the last voice was: " + ear.voiceFrom() + " to " + ear.voiceTo() + " of " + from);
        boolean loud = false;
        for (int at = from; at + BLOCK <= both.length; at += BLOCK) {
            loud |= ear.heard(Arrays.copyOfRange(both, at, at + BLOCK), BLOCK);
            if (ear.softFor() > 0) waits++;
        }
        check(!loud && waits >= 10, "a soft voice begins: waited for, and not taken for the person: " + waits * 20 + " ms");
        check(waits <= 25, "it goes on: somebody else, a television: " + waits * 20 + " ms");

        // a sentence ends softly: from its last soft sound on a whole pause is waited, not only the moment that a new voice gets
        for (String name : new String[] { "kerstin-1.wav", "vctk-3.wav", "libritts-1.wav" }) {
            short[] fades = over(sound(name), 2, null, 0);
            ear.clear();
            long most = 0;
            for (int at = 0; at + BLOCK <= fades.length; at += BLOCK) most = ear.heard(Arrays.copyOfRange(fades, at, at + BLOCK), BLOCK) ? 0 : Math.max(most, ear.softFor());
            check(most > SpokenTurn.PAUSE_MS - 200 && ear.softFor() == 0, name + ": its soft end may still be the person: " + most + " ms");
        }

        // a short request was over before the take began (WakeProof looked at the words first): the take still knows of it
        short[] asked = over(sound("vctk-3.wav"), 2, null, 0);
        int over = sound("vctk-3.wav").length;
        for (int[] part : new int[][] { { 0, asked.length, 1 }, { over / 2, over, 1 }, { over + 8_000, asked.length, 0 }, { 0, 0, 0 } }) {
            VoiceEar late = new VoiceEar(net);
            late.before(part[0], part[1]);
            check(!late.ahead(), "nothing heard yet");
            late.heard(asked, asked.length); // all in one go
            check(late.ahead() == (part[2] == 1), "somebody spoke between " + part[0] + " and " + part[1] + " of " + over + ": " + late.ahead());
        }

        byte[] other = net.clone();
        other[0] = 'X';
        try { new VoiceEar(other); check(false, "another file is refused"); } catch (IllegalArgumentException refused) { check(true, ""); }
        System.out.println("VoiceEarTest: " + assertions + " assertions passed");
    }
}
