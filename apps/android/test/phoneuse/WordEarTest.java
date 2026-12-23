// Owns: host checks of WordEar with the app's own net (res/raw/hey_autark.bin) on sound files (test/phoneuse/hotword): "Hey
// Autark" said in German and English (clips.txt says by whom) is heard once, within half a second of its end, though it begins
// right after the ear was started (each clip is only 1.3 s long up to there); other sentences – look-alikes among them – are
// not, or the text check refuses them; the numbers are front.py's; blocks of any size give the same.
// Never: the measurement (hotword/README.md has it: hits and false alarms over hours) or a real person on a real phone.
package com.teydralab.autark.android.phoneuse;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;

public final class WordEarTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static final Path ROOT = Paths.get(System.getProperty("autark.android"));
    private static final Path CLIPS = ROOT.resolve("test/phoneuse/hotword");

    /** 16 kHz mono PCM16 behind a plain 44-byte header, as the clips are. */
    private static short[] sound(String name) throws IOException {
        byte[] file = Files.readAllBytes(CLIPS.resolve(name));
        ByteBuffer wav = ByteBuffer.wrap(file).order(ByteOrder.LITTLE_ENDIAN);
        check(wav.getInt(24) == SpokenAudio.RATE && wav.getShort(22) == 1 && wav.getShort(34) == 16, name + " is 16 kHz mono PCM16");
        short[] out = new short[(file.length - 44) / 2];
        wav.position(44);
        wav.asShortBuffer().get(out);
        return out;
    }

    /** Where the words were heard, in samples. */
    private static List<Integer> heard(WordEar ear, short[] sound, int size) {
        List<Integer> out = new ArrayList<>();
        short[] block = new short[size];
        int last = -SpokenAudio.RATE;
        for (int at = 0; at < sound.length; at += size) {
            int count = Math.min(size, sound.length - at);
            System.arraycopy(sound, at, block, 0, count);
            if (!ear.heard(block, count)) continue;
            if (at + count - last > 2 * WordEar.HOP) out.add(at + count); // a block within a hop says nothing new
            last = at + count;
        }
        return out;
    }

    /** One call. The net may cross its limit twice around the end of it; the app asks it no more after the first time (WakeEar). */
    private static boolean once(List<Integer> at) { return !at.isEmpty() && at.get(at.size() - 1) - at.get(0) <= SpokenAudio.RATE / 2; }

    public static void main(String[] args) throws Exception {
        byte[] net = Files.readAllBytes(ROOT.resolve("app/src/main/res/raw/hey_autark.bin"));
        WordEar ear = new WordEar(net);
        int yes = 0, no = 0;
        String first = null;
        for (String line : new String(Files.readAllBytes(CLIPS.resolve("clips.txt")), StandardCharsets.UTF_8).split("\r?\n")) {
            if (line.isEmpty() || line.startsWith("#")) continue;
            String[] parts = line.split("\t"); // file, the sample where the words end or - or ~, what is said
            if (first == null) first = parts[0];
            short[] sound = sound(parts[0]);
            ear.clear();
            List<Integer> at = heard(ear, sound, 320);
            if (parts[1].equals("~")) { // so close that the ear takes it: then the text check has to know better
                no++;
                check(!at.isEmpty(), parts[0] + " is not taken any more: write - for it in clips.txt");
                check(!WakeWord.heard(parts[2]), parts[0] + " (“" + parts[2] + "”) is not the words for the text check");
            } else if (parts[1].equals("-")) {
                no++;
                check(at.isEmpty(), parts[0] + " (“" + parts[2] + "”) is not the words, heard at " + at);
            } else {
                yes++;
                int end = Integer.parseInt(parts[1]);
                check(once(at), parts[0] + " (“" + parts[2] + "”) is heard once, not " + at);
                check(at.get(0) > end - 3_200 && at.get(0) < end + 8_000, parts[0] + " is heard as the words end (" + end + "), not at " + at);
                ear.clear();
                List<Integer> small = heard(ear, sound, 7);
                check(once(small) && Math.abs(small.get(0) - at.get(0)) <= 320, "blocks of 7 samples hear the same: " + small + " " + at);
            }
        }
        check(yes >= 4 && no >= 4, "clips of both kinds: " + yes + " " + no);

        // a room's hiss over the words, as loud as named here, and the net is only fairly sure (0.63, 0.62): too little for a phone
        // whose panel would open, enough for the locked one (WordEar.LOCKED). Another net or limit needs another loudness.
        for (String one : new String[] { "kerstin-room-3.wav 370", "vctk-room-7.wav 2100" }) {
            String name = one.split(" ")[0];
            int loud = Integer.parseInt(one.split(" ")[1]);
            short[] hiss = sound(name);
            Random random = new Random(1);
            for (int i = 0; i < hiss.length; i++) hiss[i] = (short) Math.max(-32768, Math.min(32767, hiss[i] + Math.round(loud * random.nextGaussian())));
            check(heard(new WordEar(net), hiss, 320).isEmpty(), name + " with a hiss is below the file's limit");
            check(once(heard(new WordEar(net, WordEar.LOCKED), hiss, 320)), name + " with a hiss is heard on the locked phone");
        }

        // rows.u8: front.py's bytes for the first clip. A byte may differ by one where the two round a half differently.
        byte[] rows = Files.readAllBytes(CLIPS.resolve("rows.u8"));
        WordEar fresh = new WordEar(net);
        int row = 0, off = 0;
        for (short sample : sound(first)) {
            float[] numbers = fresh.add(sample);
            if (numbers == null) continue;
            for (int m = 0; m < WordEar.MELS; m++) {
                int far = Math.abs(Math.round(numbers[m] * 64) - (rows[row * WordEar.MELS + m] & 255));
                check(far <= 1, "row " + row + ", pitch " + m + " is front.py's");
                off += far;
            }
            row++;
        }
        check(row * WordEar.MELS == rows.length, "as many rows: " + row);
        check(off < rows.length / 500, "nearly all exactly the same, off by one: " + off + " of " + rows.length);

        // silence, and a loud hum: nothing
        ear.clear();
        check(heard(ear, new short[SpokenAudio.RATE * 5], 320).isEmpty(), "silence says nothing");
        short[] hum = new short[SpokenAudio.RATE * 5];
        for (int i = 0; i < hum.length; i++) hum[i] = (short) (12_000 * Math.sin(i * 0.08));
        check(heard(ear, hum, 320).isEmpty(), "a hum says nothing");

        byte[] other = net.clone();
        other[0] = 'X';
        try { new WordEar(other); check(false, "another file is refused"); } catch (IllegalArgumentException refused) { check(true, ""); }
        System.out.println("WordEarTest: " + assertions + " assertions passed");
    }
}
