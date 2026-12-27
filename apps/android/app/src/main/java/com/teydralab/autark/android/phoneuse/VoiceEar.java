// Owns: whether somebody near the phone is speaking, in 16 kHz sound (22.12.2026, task 2.1.99). Loudness alone cannot say it: a
// fan or a television is as loud as a person, and then a pause never comes. So two things have to hold, every 32 ms: a small net
// says it is a voice (Silero VAD 6.3, MIT, © Silero Team; res/raw/silero_vad.bin, hotword/silero.py made it from the published
// file), and it is about as loud as the person who began – a television talks too, but further away. Pure Java: nothing to load,
// nothing leaves the phone, host-tested against the published net's own numbers (VoiceEarTest).
// Never: keeps sound, touches Android, decides what a pause means (SpokenTurn), or is used by two threads at once.
package com.teydralab.autark.android.phoneuse;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;

final class VoiceEar {
    static final int BLOCK = 512;
    /** From how likely on it is a voice: the net's own usual limit. */
    static final float LIKELY = 0.5f;
    /** How much quieter than the person's loudest lately still counts as them (0.2: 14 dB). Measured 22.12.2026 on 200 takes per
     *  language: from 0.3 on a person's own soft words count as a pause, below 0.15 a television in the room never becomes one. */
    static final float NEAR = 0.2f;
    /** After the hit the phone vibrates (WakeLine.woke): until the motor starts, runs and stands still again. The listener reads
     *  its microphone seldom, so the hit is noticed up to REST_MS after its place in the sound. How long the listener then took to
     *  make sure comes on top (MicSource.late). */
    static final int HUM_MS = 400 + (int) LiveMic.REST_MS;
    /** A voice below NEAR so soon after the person is the soft end of his sentence; one that begins later is perhaps the soft
     *  beginning of the next ("oh, no wait"), for ONSET_MS, and that is over when none is heard for SOFT_MS. Shorter than GAP_MS is no gap. */
    static final int SOFT_MS = 300, ONSET_MS = 400, GAP_MS = 200;
    /** The loudest fades, about 1 dB in 5 s: a person may turn away or walk off. */
    private static final float FADE = 0.99926f;
    private static final int CONTEXT = 64, WINDOW = 256, HOP = 128, BINS = WINDOW / 2 + 1, FRAMES = 4, CELLS = 128;
    private static final float[][] COS = new float[BINS][WINDOW], SIN = new float[BINS][WINDOW];

    static {
        for (int b = 0; b < BINS; b++) for (int i = 0; i < WINDOW; i++) {
            double hann = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / WINDOW), turn = 2 * Math.PI * b * i / WINDOW;
            COS[b][i] = (float) (hann * Math.cos(turn));
            SIN[b][i] = (float) (hann * Math.sin(turn));
        }
    }

    /** One layer over three frames, the first and the last with silence beside them. */
    private static final class Layer {
        final float[] weights, bias;
        final int in, step;

        Layer(ByteBuffer file, int in, int step) {
            weights = tensor(file);
            bias = tensor(file);
            this.in = in;
            this.step = step;
            if (weights.length != bias.length * in * 3) throw new IllegalArgumentException("silero_vad.bin does not fit");
        }

        float[][] of(float[][] frames) {
            float[][] out = new float[(frames.length - 1) / step + 1][bias.length];
            for (int t = 0; t < out.length; t++) for (int c = 0; c < bias.length; c++) {
                float sum = bias[c];
                for (int k = 0; k < 3; k++) {
                    int from = t * step + k - 1;
                    if (from < 0 || from >= frames.length) continue;
                    float[] then = frames[from];
                    for (int i = 0, w = (c * in) * 3 + k; i < in; i++, w += 3) sum += weights[w] * then[i];
                }
                out[t][c] = Math.max(0, sum);
            }
            return out;
        }
    }

    private static float[] tensor(ByteBuffer file) {
        float scale = file.getFloat();
        float[] out = new float[file.getInt()];
        for (int i = 0; i < out.length; i++) out[i] = file.getShort() * scale;
        return out;
    }

    private final Layer[] layers = new Layer[4];
    private final float[] into, back, gates, out, end;
    private final float[] sound = new float[CONTEXT + BLOCK + CONTEXT];
    private final float[][] spread = new float[FRAMES][BINS];
    private int filled = CONTEXT;
    private float[] state = new float[CELLS], cell = new float[CELLS];
    private float own;
    private long at, humFrom, humTo, aheadFrom, aheadTo;
    private volatile boolean ahead;
    private long nearAt, softAt, softFrom, softTo; // the person's last block, the last with any voice, where that voice began, and until where it may be him

    /** `net`: silero_vad.bin. */
    VoiceEar(byte[] net) {
        ByteBuffer file = ByteBuffer.wrap(net).order(ByteOrder.LITTLE_ENDIAN);
        if (file.get() != 'S' || file.get() != 'V' || file.get() != '0' || file.get() != '1') throw new IllegalArgumentException("not silero_vad.bin");
        layers[0] = new Layer(file, BINS, 1);
        layers[1] = new Layer(file, 128, 2);
        layers[2] = new Layer(file, 64, 2);
        layers[3] = new Layer(file, 64, 1);
        into = tensor(file);
        back = tensor(file);
        gates = tensor(file);
        out = tensor(file);
        end = tensor(file);
        if (into.length != 4 * CELLS * CELLS || back.length != into.length || gates.length != 4 * CELLS || out.length != CELLS) throw new IllegalArgumentException("silero_vad.bin does not fit");
    }

    /** The next samples; true when the person was heard speaking in them. */
    boolean heard(short[] block, int count) {
        boolean heard = false;
        for (int i = 0; i < count; i++) {
            sound[filled++] = block[i] / 32768f;
            at++;
            if (filled < CONTEXT + BLOCK) continue;
            heard |= near(likely());
        }
        return heard;
    }

    /** For how many ms from here on a soft voice may still be the person, so that nothing starts that he could not take back
     *  (SpokenTurn.softTo): a whole pause after the soft end of a sentence, a moment after a voice that has just begun. 0: no such voice. */
    long softFor() { return Math.max(0, softTo - at) / 16; }

    /** Where the last voice of any loudness began and where it ended or still is, in samples from the first; 0: none yet (TakeSound.voice). */
    long voiceFrom() { return softAt == 0 ? 0 : softFrom - BLOCK; }
    long voiceTo() { return softAt; }

    /** From sample `from` to `to`, counted from the first, the phone itself vibrates (WakeLine.woke). In its own microphone that can
     *  be louder than the person, and the net often takes it for a voice. A pause then begins a moment later, no more: how loud the
     *  person is it does not say, else whoever speaks softly after it would be nobody. */
    void humming(long from, long to) { humFrom = from; humTo = to; }

    /** From sample `from` to `to`, counted from the first, lies what was said before the take began; ahead(): the person spoke in it. */
    void before(long from, long to) { aheadFrom = from; aheadTo = to; }
    boolean ahead() { return ahead; }

    /** A voice, and as near as the one that began. */
    private boolean near(float likely) {
        own *= FADE;
        if (likely < LIKELY) return false;
        float level = level();
        if (at <= humFrom || at - BLOCK - CONTEXT >= humTo) own = Math.max(own, level);
        boolean near = level >= NEAR * own;
        if (softAt == 0 || at - softAt > SpokenAudio.samples(GAP_MS)) softFrom = at;
        softAt = at;
        if (near) {
            nearAt = at;
            ahead |= at - BLOCK >= aheadFrom && at <= aheadTo;
        } else if (nearAt > 0 && at - nearAt <= SpokenAudio.samples(SOFT_MS)) softTo = at + SpokenAudio.samples((int) SpokenTurn.PAUSE_MS);
        else softTo = Math.max(softTo, Math.min(at + SpokenAudio.samples(SOFT_MS), softFrom + SpokenAudio.samples(ONSET_MS)));
        return near;
    }

    /** How loud the block just judged was (likely() moved its last samples to the front, so all of it lies in the first BLOCK). */
    private float level() {
        float sum = 0;
        for (int i = 0; i < BLOCK; i++) sum += sound[i] * sound[i];
        return (float) Math.sqrt(sum / BLOCK);
    }

    /** How likely the full block is a voice (0 to 1). */
    private float likely() {
        for (int i = 0; i < CONTEXT; i++) sound[CONTEXT + BLOCK + i] = sound[CONTEXT + BLOCK - 2 - i]; // mirrored, as the net learnt it
        for (int t = 0; t < FRAMES; t++) for (int b = 0; b < BINS; b++) {
            float re = 0, im = 0;
            for (int i = 0, at = t * HOP; i < WINDOW; i++, at++) {
                re += COS[b][i] * sound[at];
                im += SIN[b][i] * sound[at];
            }
            spread[t][b] = (float) Math.sqrt(re * re + im * im);
        }
        float[][] x = spread;
        for (Layer layer : layers) x = layer.of(x);
        remember(x[0]);
        System.arraycopy(sound, BLOCK, sound, 0, CONTEXT);
        filled = CONTEXT;
        float sum = end[0];
        for (int c = 0; c < CELLS; c++) sum += out[c] * Math.max(0, state[c]);
        return (float) (1 / (1 + Math.exp(-sum)));
    }

    /** The net's memory (an LSTM cell): what it lets in, forgets, notes and gives out. */
    private void remember(float[] x) {
        float[] next = new float[CELLS];
        for (int c = 0; c < CELLS; c++) {
            double in = squash(gate(0, c, x)), forget = squash(gate(1, c, x)), note = Math.tanh(gate(2, c, x)), give = squash(gate(3, c, x));
            cell[c] = (float) (forget * cell[c] + in * note);
            next[c] = (float) (give * Math.tanh(cell[c]));
        }
        state = next;
    }

    private float gate(int which, int c, float[] x) {
        int row = which * CELLS + c;
        float sum = gates[row];
        for (int i = 0, w = row * CELLS; i < CELLS; i++, w++) sum += into[w] * x[i] + back[w] * state[i];
        return sum;
    }

    private static double squash(double x) { return 1 / (1 + Math.exp(-x)); }

    /** For the test and the measuring: how likely each full block of the sound is a voice. */
    float[] all(short[] pcm) {
        float[] each = new float[pcm.length / BLOCK];
        for (int n = 0; n < each.length; n++) {
            for (int i = 0; i < BLOCK; i++) sound[CONTEXT + i] = pcm[n * BLOCK + i] / 32768f;
            each[n] = likely();
        }
        return each;
    }

    /** As if just made: what was heard before is forgotten. */
    void clear() {
        Arrays.fill(sound, 0);
        Arrays.fill(state, 0);
        Arrays.fill(cell, 0);
        filled = CONTEXT;
        own = 0;
        at = nearAt = softAt = softFrom = softTo = 0;
        ahead = false;
    }
}
