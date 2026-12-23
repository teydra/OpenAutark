"""The app's WordEar.java as it would hear with INT8 weights and INT8 numbers between the layers (throwaway, for the measurement).

eight.py <WordEar.java> <where the changed one goes>

Weights: one scale an output channel, -127..127. Between the layers: 0..255, one scale a place (after every relu and every sum);
the net's input is bytes already. -Dlearn=<file> writes how large the numbers get in each place, -Dtops=<file> uses that.
"""
import os, sys

source = open(sys.argv[1], encoding="utf-8").read().replace("\r\n", "\n")


def swap(old, new):
    global source
    assert source.count(old) == 1, (source.count(old), old)
    source = source.replace(old, new)


swap("            if (weights.length != out.length * size * (own ? 1 : in))", """            int each = weights.length / out.length;
            for (int c = 0; c < out.length; c++) {
                float top = 1e-9f;
                for (int i = c * each; i < (c + 1) * each; i++) top = Math.max(top, Math.abs(weights[i]));
                for (int i = c * each; i < (c + 1) * each; i++) weights[i] = Math.round(weights[i] / top * 127) * top / 127;
            }
            if (weights.length != out.length * size * (own ? 1 : in))""")
swap("        float[] x = relu(first.next(numbers)).clone();", "        float[] x = eight(relu(first.next(numbers)).clone(), 0);")
swap("relu(point[i].next(relu(depth[i].next(x))))", "eight(relu(point[i].next(eight(relu(depth[i].next(x)), 3 * i + 1))), 3 * i + 2)")
swap("            for (int c = 0; c < x.length; c++) x[c] += add[c];", "            for (int c = 0; c < x.length; c++) x[c] += add[c];\n            eight(x, 3 * i + 3);")
swap("    private static float[] relu(float[] x) {", """    private static final int FINE = 64;
    private static final long[][] SEEN = System.getProperty("learn") == null ? null : new long[64][FINE * 256];
    private static final float[] TOPS = System.getProperty("tops") == null ? null : tops();

    static {
        if (SEEN != null) Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            StringBuilder text = new StringBuilder();
            for (long[] place : SEEN) { // the least value that 99.99 of 100 numbers above zero stay under
                long all = 0, sum = 0;
                for (int i = 1; i < place.length; i++) all += place[i];
                if (all == 0) break;
                int top = 1;
                while (top < place.length - 1 && (sum += place[top]) < all * 0.9999) top++;
                text.append((top + 1f) / FINE).append('\\n');
            }
            try { java.nio.file.Files.write(java.nio.file.Paths.get(System.getProperty("learn")), text.toString().getBytes()); }
            catch (java.io.IOException e) { throw new IllegalStateException(e); }
        }));
    }

    private static float[] tops() {
        try {
            java.util.List<String> lines = java.nio.file.Files.readAllLines(java.nio.file.Paths.get(System.getProperty("tops")));
            float[] out = new float[lines.size()];
            for (int i = 0; i < out.length; i++) out[i] = Float.parseFloat(lines.get(i));
            return out;
        } catch (java.io.IOException e) { throw new IllegalStateException(e); }
    }

    private static float[] eight(float[] x, int place) {
        if (SEEN != null) for (float v : x) SEEN[place][Math.min(SEEN[place].length - 1, (int) (v * FINE))]++;
        if (TOPS != null) for (int i = 0; i < x.length; i++) x[i] = Math.min(255, Math.round(x[i] * 255 / TOPS[place])) * TOPS[place] / 255;
        return x;
    }

    private static float[] relu(float[] x) {""")
os.makedirs(os.path.dirname(sys.argv[2]), exist_ok=True)
open(sys.argv[2], "w", encoding="utf-8").write(source)
