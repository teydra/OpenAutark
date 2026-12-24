package com.teydralab.autark.android.phoneuse;

import java.io.File;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Locale;
import java.util.Random;

/** Noise <wake net> <voice net> <limit> <room dBFS> <folder of wavs, any rate, mono 16 bit>: each sound at three speeds, seven loudnesses and four
 *  places in an even room, through the listener as before and with the lift. One line per sound. */
public final class Noise {
    static final int R = 16_000;

    static double[] wav(File f) throws Exception {
        java.nio.ByteBuffer b = java.nio.ByteBuffer.wrap(Files.readAllBytes(f.toPath())).order(java.nio.ByteOrder.LITTLE_ENDIAN);
        int rate = b.getInt(24), ch = b.getShort(22), pos = 12;
        if (b.getShort(34) != 16) throw new IllegalArgumentException("16 bit only: " + f);
        while (b.getInt(pos) != 0x61746164) pos += 8 + b.getInt(pos + 4) + (b.getInt(pos + 4) & 1);
        int n = Math.min(b.getInt(pos + 4), b.limit() - pos - 8) / 2 / ch;
        double[] x = new double[n];
        for (int i = 0; i < n; i++) x[i] = b.getShort(pos + 8 + 2 * ch * i);
        return at(x, rate);
    }

    static double[] at(double[] x, double rate) {
        double step = rate / R, cut = 0.95 / Math.max(1, step);
        int half = 48;
        double[] o = new double[(int) (x.length / step)];
        for (int i = 0; i < o.length; i++) {
            double c = i * step, s = 0;
            int m = (int) c;
            for (int k = Math.max(0, m - half); k <= Math.min(x.length - 1, m + half); k++) {
                double d = k - c, y = Math.PI * d * cut;
                s += x[k] * (Math.abs(y) < 1e-9 ? 1 : Math.sin(y) / y) * cut * (0.5 + 0.5 * Math.cos(Math.PI * d / (half + 1)));
            }
            o[i] = s;
        }
        return o;
    }

    static double top(double[] x) {
        double[] e = new double[Math.max(1, x.length / 1600)];
        for (int i = 0; i < e.length; i++) {
            double s = 0;
            int n = Math.min(1600, x.length - i * 1600);
            for (int k = 0; k < n; k++) s += x[i * 1600 + k] * x[i * 1600 + k];
            e[i] = Math.sqrt(s / n);
        }
        Arrays.sort(e);
        return e[(int) Math.min(e.length - 1, 0.95 * e.length)];
    }

    public static void main(String[] a) throws Exception {
        byte[] net = Files.readAllBytes(Paths.get(a[0])), vn = Files.readAllBytes(Paths.get(a[1]));
        float limit = Float.parseFloat(a[2]);
        double room = 32768 * Math.pow(10, Double.parseDouble(a[3]) / 20);
        File[] files = new File(a[4]).listFiles((d, n) -> n.endsWith(".wav"));
        Arrays.sort(files);
        System.out.printf(Locale.ROOT, "limit %.2f, room %s dBFS%nsound | loudness | played | starts | today: voice in 4 s, in a cut, open s | with the lift: starts, voice in 4 s, in a cut, open s%n", limit, a[3]);
        for (File f : files) {
            double[] whole = wav(f);
            if (whole.length > 7 * R) whole = Arrays.copyOf(whole, 7 * R);
            for (double loud : new double[] { 30, 60, 120, 250, 500, 1000, 2000 }) {
                Through.Sum was = new Through.Sum(), now = new Through.Sum();
                int played = 0;
                for (double by : new double[] { .85, 1, 1.15 }) {
                    double[] x = by == 1 ? whole : at(whole, R * by);
                    double g = loud / Math.max(1e-6, top(x));
                    for (int seed = 0; seed < 4; seed++) {
                        Random random = new Random(seed * 7919L + 1);
                        short[] s = new short[3 * R + x.length + 6 * R];
                        for (int i = 0; i < s.length; i++) {
                            int p = i - 3 * R - seed * 256;
                            s[i] = (short) Math.max(-32768, Math.min(32767, Math.round(random.nextGaussian() * room + (p >= 0 && p < x.length ? g * x[p] : 0))));
                        }
                        played++;
                        Through.through(net, vn, limit, s, false, "", false, was);
                        Through.through(net, vn, limit, s, true, "", false, now);
                    }
                }
                if (was.starts + now.starts > 0) System.out.printf(Locale.ROOT, "%s | %4.0f dBFS | %d | %d | %d, %d, %.0f | %d, %d, %d, %.0f%n", f.getName(), 20 * Math.log10(loud / 32768), played,
                    was.starts, was.voiced, was.cut, was.open, now.starts, now.voiced, now.cut, now.open);
            }
        }
    }
}
