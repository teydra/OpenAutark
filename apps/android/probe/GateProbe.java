// Throwaway: how high SoundGate's number gets in one look of a nap, for steady noise and for a call in it. Prints tables; changes nothing.
package com.teydralab.autark.android.phoneuse;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Locale;
import java.util.Random;

public final class GateProbe {
    static final int BLOCK = 1024, RATE = 16_000;
    static final float[] LIMITS = { 0.335f, 0.35f, 0.36f, 0.37f, 0.38f, 0.40f, 0.45f, 0.5f };

    static final class Gate {
        final WordEar words;
        final float[] strong = new float[SoundGate.ROWS];
        int next;
        float most;

        Gate(byte[] net) throws Exception { words = new WordEar(net, WordEar.LOCKED); }

        void add(double sample) {
            float[] numbers = words.add((short) Math.max(-32768, Math.min(32767, Math.round(sample))));
            if (numbers == null) return;
            float[] sorted = numbers.clone();
            Arrays.sort(sorted);
            float sum = 0;
            for (int i = sorted.length - SoundGate.STRONGEST; i < sorted.length; i++) sum += sorted[i];
            strong[next] = sum / SoundGate.STRONGEST;
            next = (next + 1) % SoundGate.ROWS;
            float all = 0;
            for (float one : strong) all += one;
            most = Math.max(most, all / SoundGate.ROWS);
        }

        float most() { float out = most; most = 0; return out; }
    }

    static final class Room {
        final Random random;
        final double loud, tilt;
        double low;

        Room(long seed, double loud, double tilt) { random = new Random(seed); this.loud = loud; this.tilt = tilt; }

        /** tilt 0: a hiss; 1: SoundGateTest's room; 3: mostly low, like a fan. */
        double next() {
            low = 0.97 * low + 0.18 * random.nextGaussian();
            return (low * (tilt == 0 ? 0 : tilt) + 0.7 * random.nextGaussian()) * loud / (tilt == 3 ? 2.5 : 1);
        }
    }

    static void row(String name, float[] most) {
        Arrays.sort(most);
        StringBuilder out = new StringBuilder(String.format(Locale.ROOT, "%-34s n %5d  median %.3f  99%% %.3f  99.9%% %.3f  most %.3f  over:", name, most.length,
                most[most.length / 2], most[(int) (most.length * 0.99)], most[(int) (most.length * 0.999)], most[most.length - 1]));
        for (float limit : LIMITS) {
            int over = 0;
            for (float one : most) if (one >= limit) over++;
            out.append(String.format(Locale.ROOT, " %.3f:%.2f%%", limit, 100.0 * over / most.length));
        }
        System.out.println(out);
    }

    /** One look as WakeEar has it: its first 3 blocks with sound are not listened to, then a second. */
    static float look(Gate gate, Room room, double[] voice, int from, double gain) {
        for (int i = 0; i < 3 * BLOCK; i++) room.next();
        for (int i = 3 * BLOCK; i < 3 * BLOCK + RATE; i++) {
            double one = room.next();
            if (voice != null && from + i >= 0 && from + i < voice.length) one += voice[from + i] * gain;
            gate.add(one);
        }
        return gate.most();
    }

    static double[] clip(Path file) throws Exception {
        ByteBuffer wav = ByteBuffer.wrap(Files.readAllBytes(file)).order(ByteOrder.LITTLE_ENDIAN);
        wav.position(44);
        double[] out = new double[Math.min(20_800, wav.remaining() / 2)]; // the words alone: "Hey Autark" ends there
        for (int i = 0; i < out.length; i++) out[i] = wav.getShort();
        int first = 0;
        double top = 0;
        for (double one : out) top = Math.max(top, Math.abs(one));
        while (first < out.length && Math.abs(out[first]) < top / 20) first++;
        out = Arrays.copyOfRange(out, first, out.length);
        double sum = 0;
        for (double one : out) sum += one * one;
        double rms = Math.sqrt(sum / out.length);
        for (int i = 0; i < out.length; i++) out[i] /= rms;
        System.out.println(file.getFileName() + ": the words take " + out.length * 1000 / RATE + " ms");
        return out;
    }

    public static void main(String[] args) throws Exception {
        byte[] net = Files.readAllBytes(Paths.get(args[0], "app/src/main/res/raw/hey_autark.bin"));
        Path clips = Paths.get(args[0], "test/phoneuse/hotword");
        System.out.println("STEADY NOISE, listening without a break: the highest value in each second");
        for (double tilt : new double[] { 0, 1, 3 }) for (double loud : new double[] { 3, 12, 60, 250 }) {
            Gate gate = new Gate(net);
            Room room = new Room(5, loud, tilt);
            float[] most = new float[2_000];
            for (int i = 0; i < 30 * RATE; i++) gate.add(room.next());
            gate.most();
            for (int s = 0; s < most.length; s++) {
                for (int i = 0; i < RATE; i++) gate.add(room.next());
                most[s] = gate.most();
            }
            row("tilt " + tilt + " loud " + loud, most);
        }
        System.out.println("STEADY NOISE, one look each");
        for (double tilt : new double[] { 0, 1, 3 }) for (double loud : new double[] { 3, 12, 60, 250 }) {
            Gate gate = new Gate(net);
            Room room = new Room(6, loud, tilt);
            float[] most = new float[3_000];
            for (int i = 0; i < 30 * RATE; i++) gate.add(room.next());
            gate.most();
            for (int s = 0; s < most.length; s++) most[s] = look(gate, room, null, 0, 0);
            row("tilt " + tilt + " loud " + loud, most);
        }
        System.out.println("A CALL, 'Hey Autark' alone, begun at any moment from 0.9 s before the look to its end; voice so many times the room");
        for (String name : new String[] { "kerstin-1.wav", "libritts-1.wav", "vctk-3.wav" }) {
            double[] voice = clip(clips.resolve(name));
            for (double loud : new double[] { 12, 60 }) for (double times : new double[] { 1, 2, 4, 10, 30 }) {
                Gate gate = new Gate(net);
                Room room = new Room(7, loud, 1);
                double sum = 0;
                Room same = new Room(8, loud, 1);
                for (int i = 0; i < RATE; i++) { double one = same.next(); sum += one * one; }
                double gain = Math.sqrt(sum / RATE) * times;
                for (int i = 0; i < 30 * RATE; i++) gate.add(room.next());
                gate.most();
                int step = 800, begin = -3 * BLOCK + voice.length - step, end = -3 * BLOCK - RATE + step; // the look's first sample within the voice
                float[] most = new float[(begin - end) / step + 1];
                for (int k = 0; k < most.length; k++) {
                    most[k] = look(gate, room, voice, begin - k * step, gain);
                    for (int i = 0; i < 6 * RATE; i++) gate.add(room.next());
                    gate.most();
                }
                row(name.substring(0, name.indexOf('-')) + " loud " + loud + " x" + times, most);
            }
        }
    }
}
