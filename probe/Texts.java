// THROWAWAY: soft calls and soft noises through the app's own listener, take and word check, with a real recognizer behind it.
package com.teydralab.autark.android.phoneuse;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Locale;
import java.util.Random;

/** Texts <wake net> <voice net> <limit> <room dBFS> <calls|noises> <loudness,...> <folder of wavs> <python> <read.py> <model>
 *  A line for every start: was it kept by the word check (WakeCheck.words with its cuts, no PC's model), as it is and with the lift. */
public final class Texts {
    static final int R = 16_000, B = LiveMic.BLOCK;
    static BufferedReader in;
    static PrintStream out;
    static int asked;

    static String hear(byte[] wav) throws Exception {
        java.nio.file.Path file = Paths.get("/tmp/piece-" + ProcessHandle.current().pid() + ".wav");
        Files.write(file, wav);
        out.println(file);
        out.flush();
        asked++;
        String line = in.readLine();
        if (line == null) throw new IllegalStateException("the recognizer is gone");
        return line;
    }

    /** starts, kept, takes whose first four seconds came back with any text */
    static final class Sum { int starts, kept, near, text; }

    static void one(byte[] net, byte[] vn, float limit, short[] s, boolean lifts, String name, Sum all) throws Exception {
        int pos = 0;
        MicSource.Sink[] sink = new MicSource.Sink[1];
        MicSource mic = new MicSource() {
            @Override public boolean start(Sink to, Runnable lost) { sink[0] = to; return true; }
            @Override public void stop() { }
        };
        boolean[] heard = new boolean[1];
        WakeEar ear = new WakeEar(mic, new VoiceGate(new SoundGate(new WordEar(net, limit)), () -> new VoiceEar(vn), (x) -> { }), SpokenAudio.samples(Hotword.BACK_MS), lifts);
        ear.start(() -> heard[0] = true, () -> { }, () -> { });
        short[] block = new short[B];
        while (pos + B <= s.length && !heard[0]) {
            System.arraycopy(s, pos, block, 0, B);
            sink[0].heard(block, B);
            pos += B;
        }
        if (!heard[0]) return;
        all.starts++;
        String tally = ear.tally();
        MicSource take = ear.take();
        WakeCheck check = new WakeCheck();
        StringBuilder said = new StringBuilder();
        check.words(take.words());
        check.again((wav, before) -> {
            try {
                String text = hear(wav);
                said.append(" | cut: ").append(text);
                return text;
            } catch (Exception e) { throw new IllegalStateException(e); }
        });
        boolean[] near = new boolean[1];
        check.near((text) -> { near[0] = true; return false; });
        short[][] first = new short[1][];
        take.start((b, n) -> {
            short[] whole = check.heard(b, n);
            check.cuttable();
            if (whole != null) first[0] = whole;
        }, () -> { });
        while (pos + B <= s.length && first[0] == null) {
            System.arraycopy(s, pos, block, 0, B);
            sink[0].heard(block, B);
            pos += B;
        }
        if (first[0] == null) throw new IllegalStateException("sound over before the first seconds: " + name);
        boolean[] any = new boolean[1];
        Boolean kept = check.words(first[0], (wav, before) -> {
            try {
                String text = hear(wav);
                any[0] = !text.trim().isEmpty();
                said.append(" | 4 s: ").append(text);
                return text;
            } catch (Exception e) { throw new IllegalStateException(e); }
        });
        if (Boolean.TRUE.equals(kept)) all.kept++;
        if (near[0]) all.near++;
        if (any[0]) all.text++;
        System.out.printf(Locale.ROOT, "start\t%s\t%s\t%s\t%s%s%n", lifts ? "lift" : "as is", name, Boolean.TRUE.equals(kept) ? "KEPT" : near[0] ? "near" : "dropped",
            tally.contains("lifted") ? tally.substring(tally.indexOf("a soft")) : "not lifted", said);
    }

    public static void main(String[] a) throws Exception {
        byte[] net = Files.readAllBytes(Paths.get(a[0])), vn = Files.readAllBytes(Paths.get(a[1]));
        float limit = Float.parseFloat(a[2]);
        double room = 32768 * Math.pow(10, Double.parseDouble(a[3]) / 20);
        boolean calls = a[4].equals("calls");
        ProcessBuilder make = new ProcessBuilder(a[7], a[8], a[9]);
        make.redirectError(ProcessBuilder.Redirect.INHERIT);
        Process python = make.start();
        in = new BufferedReader(new InputStreamReader(python.getInputStream(), StandardCharsets.UTF_8));
        out = new PrintStream(python.getOutputStream(), true, "UTF-8");
        if (!"ready".equals(in.readLine())) throw new IllegalStateException("no recognizer");
        File[] files = new File(a[6]).listFiles((d, n) -> n.endsWith(".wav"));
        Arrays.sort(files);
        double[] speeds = calls ? new double[] { 1 } : new double[] { .85, 1, 1.15 };
        int seeds = calls ? 1 : 4;
        for (String level : a[5].split(",")) {
            double loud = 32768 * Math.pow(10, Double.parseDouble(level) / 20);
            Sum was = new Sum(), now = new Sum();
            int played = 0;
            for (File f : files) {
                double[] whole = Noise.wav(f);
                if (whole.length > 7 * R) whole = Arrays.copyOf(whole, 7 * R);
                for (double by : speeds) {
                    double[] x = by == 1 ? whole : Noise.at(whole, R * by);
                    double g = loud / Math.max(1e-6, Noise.top(x));
                    for (int seed = 0; seed < seeds; seed++) {
                        Random random = new Random(seed * 7919L + 1);
                        short[] s = new short[3 * R + x.length + 8 * R];
                        for (int i = 0; i < s.length; i++) {
                            int p = i - 3 * R - seed * 256;
                            s[i] = (short) Math.max(-32768, Math.min(32767, Math.round(random.nextGaussian() * room + (p >= 0 && p < x.length ? g * x[p] : 0))));
                        }
                        played++;
                        String name = f.getName() + "\t" + level + " dBFS";
                        one(net, vn, limit, s, false, name, was);
                        one(net, vn, limit, s, true, name, now);
                    }
                }
            }
            System.out.printf(Locale.ROOT, "SUM\troom %s\t%s\t%s dBFS\tplayed %d\tas is: starts %d, text %d, KEPT %d, near %d\tlift: starts %d, text %d, KEPT %d, near %d\theard %d pieces%n",
                a[3], a[4], level, played, was.starts, was.text, was.kept, was.near, now.starts, now.text, now.kept, now.near, asked);
        }
        out.close();
        python.waitFor();
    }
}
