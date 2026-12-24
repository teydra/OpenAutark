// Owns: hearing "Hey Autark" in 16 kHz sound, on the phone itself – every 20 ms 40 numbers of how the sound is spread over
// the pitches, set against how loud it was just before (so a whisper and a shout look alike), then a small net
// (res/raw/hey_autark.bin; apps/android/hotword/train.py made it) that looks back about 1.7 s and says how likely the words
// just ended. Pure Java: nothing to load, nothing leaves the phone, host-tested with sound (WordEarTest).
// Never: keeps sound, touches Android, or is used by two threads at once. The numbers must stay those of hotword/front.py.
package com.teydralab.autark.android.phoneuse;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;

final class WordEar implements WakeEar.Spotter {
    /** The limit on the locked phone, lower than the file's 0.66. A wrong reaction there opens nothing and says nothing (the text
     *  check folds it away, WakeCheck), while a miss leaves the person talking to a phone they cannot tap. Measured 23.12.2026,
     *  360 German calls of computer voices: 94 instead of 93 of 100 heard, for 9.0 instead of 6.1 wrong reactions in an
     *  hour of talk and music; the text check let 0 of all 77 through. Each one sends four seconds of the room to the hearing,
     *  parts of them more than once (WakeCheck.CUTS; hotword/README.md). */
    static final float LOCKED = 0.56f;
    static final int HOP = 320;
    static final int WINDOW = 512;
    static final int MELS = 40;
    private static final int RATE = 16_000;
    private static final int BINS = WINDOW / 2 + 1;
    private static final float[] HANN = new float[WINDOW];
    private static final float[][] FILTERS = new float[MELS][BINS];
    private static final int[] FROM = new int[MELS], TO = new int[MELS]; // the bins a filter lets through
    private static final float[] COS = new float[WINDOW / 2];
    private static final float[] SIN = new float[WINDOW / 2];

    static {
        for (int i = 0; i < WINDOW; i++) HANN[i] = (float) (0.5 - 0.5 * Math.cos(2 * Math.PI * i / WINDOW));
        for (int i = 0; i < WINDOW / 2; i++) {
            COS[i] = (float) Math.cos(2 * Math.PI * i / WINDOW);
            SIN[i] = (float) -Math.sin(2 * Math.PI * i / WINDOW);
        }
        double low = mel(80), high = mel(7600);
        double[] hertz = new double[MELS + 2];
        for (int i = 0; i < hertz.length; i++) hertz[i] = 700 * (Math.pow(10, (low + (high - low) * i / (MELS + 1)) / 2595) - 1);
        for (int m = 0; m < MELS; m++) for (int b = 0; b < BINS; b++) {
            double f = (double) b * RATE / WINDOW;
            FILTERS[m][b] = (float) Math.max(0, Math.min((f - hertz[m]) / (hertz[m + 1] - hertz[m]), (hertz[m + 2] - f) / (hertz[m + 2] - hertz[m + 1])));
            if (FILTERS[m][b] > 0) {
                if (TO[m] == 0) FROM[m] = b;
                TO[m] = b + 1;
            }
        }
    }

    private static double mel(double hertz) { return 2595 * Math.log10(1 + hertz / 700); }

    /** One layer that looks back: `size` rows of its input, `step` rows apart; each channel alone (`own`) or all of them. */
    private static final class Layer {
        final float[] weights, bias, out;
        final float[][] past;
        final int step, size, in;
        final boolean own;
        int at;

        Layer(ByteBuffer file, int in, int size, int step, boolean own) {
            this.weights = tensor(file);
            this.bias = tensor(file);
            this.out = new float[bias.length];
            this.in = in;
            this.size = size;
            this.step = step;
            this.own = own;
            this.past = new float[(size - 1) * step + 1][in];
            if (weights.length != out.length * size * (own ? 1 : in)) throw new IllegalArgumentException("hey_autark.bin does not fit");
        }

        float[] next(float[] row) {
            System.arraycopy(row, 0, past[at], 0, in);
            for (int c = 0; c < out.length; c++) out[c] = bias[c];
            for (int k = 0; k < size; k++) { // weight 0 belongs to the oldest row
                float[] then = past[(at + past.length - (size - 1 - k) * step) % past.length];
                if (own) {
                    for (int c = 0; c < out.length; c++) out[c] += weights[c * size + k] * then[c];
                } else {
                    for (int c = 0; c < out.length; c++) {
                        float sum = 0;
                        for (int i = 0, w = c * in * size + k; i < in; i++, w += size) sum += weights[w] * then[i];
                        out[c] += sum;
                    }
                }
            }
            at = (at + 1) % past.length;
            return out;
        }
    }

    private static float[] tensor(ByteBuffer file) {
        float scale = file.getFloat();
        float[] out = new float[file.getInt()];
        for (int i = 0; i < out.length; i++) out[i] = file.getShort() * scale;
        return out;
    }

    /** So many of the latest rows decide what next() answers; whatever came before them is forgotten. */
    final int reach;
    private final float limit;
    private final Layer first, last;
    private final Layer[] depth, point;
    private final float[] window = new float[WINDOW];
    private int filled;
    private final float[] re = new float[WINDOW], im = new float[WINDOW];
    private final float[] level = new float[MELS], row = new float[MELS];
    private boolean started;
    private final float[] lately = new float[3];
    private int rows;
    private float sure;

    /** `net`: hey_autark.bin, at the limit in it. */
    WordEar(byte[] net) { this(net, 0); }

    /** `limit`: from how likely on the words count (0 to 1); 0: the file's own. */
    WordEar(byte[] net, float limit) {
        ByteBuffer file = ByteBuffer.wrap(net).order(ByteOrder.LITTLE_ENDIAN);
        if (file.get() != 'H' || file.get() != 'A' || file.get() != '0' || file.get() != '1') throw new IllegalArgumentException("not hey_autark.bin");
        float own = file.getFloat();
        this.limit = limit > 0 ? limit : own;
        int channels = file.getInt();
        int[] steps = new int[file.getInt()];
        for (int i = 0; i < steps.length; i++) steps[i] = file.getInt();
        first = new Layer(file, MELS, 3, 1, false);
        depth = new Layer[steps.length];
        point = new Layer[steps.length];
        for (int i = 0; i < steps.length; i++) {
            depth[i] = new Layer(file, channels, 5, steps[i], true);
            point[i] = new Layer(file, channels, 1, 1, false);
        }
        last = new Layer(file, channels, 1, 1, false);
        int back = first.past.length + lately.length - 1;
        for (Layer layer : depth) back += layer.past.length - 1;
        reach = back;
    }

    /** The next samples; true when the words just ended in them. */
    @Override public boolean heard(short[] block, int count) {
        sure = 0;
        for (int i = 0; i < count; i++) {
            float[] numbers = add(block[i]);
            if (numbers != null) sure = Math.max(sure, next(numbers));
        }
        return sure >= limit;
    }

    @Override public float sure() { return sure; }

    /** The next sample; every 20 ms the numbers of the last 32 ms, else null. */
    float[] add(short sample) {
        window[filled++] = sample / 32768f;
        if (filled < WINDOW) return null;
        numbers();
        System.arraycopy(window, HOP, window, 0, WINDOW - HOP);
        filled = WINDOW - HOP;
        return row;
    }

    /**
     * How likely the words just ended (0 to 1): the mean of the last three rows, so one odd row opens nothing. The first row
     * counts as if it had been so for a while: a net that remembers nothing at all is deaf for its first 1.7 s.
     */
    float next(float[] numbers) {
        if (rows == 0) for (int i = 0; i < reach; i++) likely(numbers);
        lately[rows++ % lately.length] = likely(numbers);
        return (lately[0] + lately[1] + lately[2]) / 3;
    }

    /**
     * SoundGate's: whether the words just ended in row `at` of a ring, the newest, when next() was spared the `missed` rows
     * before it. It is given those of them its answer hangs on first, so the answer is the one it would have had all along.
     */
    boolean heard(float[][] ring, int at, int missed) {
        for (int back = Math.min(missed, reach - 1); back > 0; back--) next(ring[(at + ring.length - back) % ring.length]);
        sure = next(ring[at]);
        return sure >= limit;
    }

    private float likely(float[] numbers) {
        float[] x = relu(first.next(numbers)).clone();
        for (int i = 0; i < depth.length; i++) {
            float[] add = relu(point[i].next(relu(depth[i].next(x))));
            for (int c = 0; c < x.length; c++) x[c] += add[c];
        }
        return (float) (1 / (1 + Math.exp(-last.next(x)[0])));
    }

    private static float[] relu(float[] x) {
        for (int i = 0; i < x.length; i++) if (x[i] < 0) x[i] = 0;
        return x;
    }

    /** The window as it stands, as the net wants it (front.py's bytes over 64), into `row`. */
    private void numbers() {
        for (int i = 0; i < WINDOW; i++) {
            int to = Integer.reverse(i) >>> 23; // 9 bits for 512
            re[to] = window[i] * HANN[i];
            im[to] = 0;
        }
        for (int size = 2; size <= WINDOW; size *= 2) {
            int half = size / 2, turn = WINDOW / size;
            for (int from = 0; from < WINDOW; from += size) for (int k = 0; k < half; k++) {
                int a = from + k, b = a + half;
                float c = COS[k * turn], s = SIN[k * turn];
                float r = re[b] * c - im[b] * s, j = re[b] * s + im[b] * c;
                re[b] = re[a] - r;
                im[b] = im[a] - j;
                re[a] += r;
                im[a] += j;
            }
        }
        float scale = 1f / ((WINDOW / 2) * (WINDOW / 2));
        for (int m = 0; m < MELS; m++) {
            float band = 0;
            for (int b = FROM[m]; b < TO[m]; b++) band += FILTERS[m][b] * (re[b] * re[b] + im[b] * im[b]) * scale;
            level[m] = started ? level[m] + 0.04f * (band - level[m]) : band;
            double out = Math.sqrt(band / Math.pow(1e-10 + level[m], 0.98) + 2) - Math.sqrt(2);
            row[m] = (float) (Math.min(255, Math.rint(out * 48)) / 64);
        }
        started = true;
    }

    /** As if just made: what was heard before is forgotten. */
    void clear() {
        filled = rows = 0;
        started = false;
        Arrays.fill(lately, 0);
        for (Layer layer : new Layer[] { first, last }) for (float[] then : layer.past) Arrays.fill(then, 0);
        for (Layer layer : depth) for (float[] then : layer.past) Arrays.fill(then, 0);
        for (Layer layer : point) for (float[] then : layer.past) Arrays.fill(then, 0);
    }
}
