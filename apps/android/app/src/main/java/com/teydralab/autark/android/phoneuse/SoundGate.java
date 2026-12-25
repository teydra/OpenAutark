// Owns: when the net of "Hey Autark" runs at all. WordEar's 40 numbers are made for every 20 ms, because each is set against how
// loud it was just before; the net only gets them while something stands out from the room, and for HOLD rows after. When it
// starts again it first gets the rows it was spared (WordEar.heard), so nothing said is cut and it answers as if it had run on.
// It looks at the numbers alone: how loud a room is, or how large the net, makes no difference to it.
// In doubt it opens: a voice across the room hardly stands out, and what the gate misses nobody hears. A nap (WakeEar) asks for more:
// there a room's own hiss that opens the gate for an instant would cost minutes of listening (stirs).
// Never: hears more than the net itself would, keeps sound, touches Android, or is used by two threads at once.
package com.teydralab.autark.android.phoneuse;

import java.util.Arrays;

final class SoundGate implements WakeEar.Spotter {
    /** The mean of the STRONGEST numbers of a row, over ROWS rows, from which on something stands out. Measured 23.12.2026: steady
     *  noise as quiet as a still room stays below 0.25, a soft fan below 0.33; computer voices with a room's echo, as loud as the
     *  noise around them and still heard by the net, all reached 0.39. The mean of all 40 numbers leaves less room between the two. */
    static final float LIMIT = 0.335f;
    /** From here on it is a sound and not the room's own hiss (stirs). Measured 24.12.2026 in 60,000 seconds and looks of steady noise of four
     *  levels and three kinds: at most 0.365, and in the loudest one second in seven reached LIMIT; where a call reaches LIMIT, as loud
     *  as that noise, it nearly always reaches this too. The net still gets all from LIMIT on: running once too often costs it little. */
    static final float CLEAR = 0.37f;
    static final int STRONGEST = 8;
    static final int ROWS = 10;
    /** So many rows (0.8 s) it stays open after the last that stood out: the net was sure at most 26 rows after it. */
    static final int HOLD = 40;

    private final WordEar words;
    /** The last rows, a ring: as many as the net's answer hangs on. */
    private final float[][] rows;
    private int at = -1;
    /** Rows the net was not given since it last ran; more than the ring holds do not count. */
    private int missed;
    private final float[] strong = new float[ROWS];
    private final float[] sorted = new float[WordEar.MELS];
    private int next, open, clear;
    private float sure;
    /** The rows so far, those the net was given, and how often the gate opened. The microphone's thread alone writes them. */
    private volatile int seen, given, opened;

    SoundGate(WordEar words) {
        this.words = words;
        this.rows = new float[words.reach][WordEar.MELS];
    }

    /** What the gate misses nobody hears, and without this nobody could tell: words that never opened it, from words the net did not know. */
    @Override public String tally() { return "the net ran for " + given + " of " + seen + " rows, the gate opened " + opened + " times"; }

    @Override public boolean heard(short[] block, int count) {
        boolean heard = false;
        sure = 0;
        for (int i = 0; i < count; i++) {
            float[] numbers = words.add(block[i]);
            if (numbers != null) heard |= row(numbers);
        }
        return heard;
    }

    private boolean row(float[] numbers) {
        at = (at + 1) % rows.length;
        System.arraycopy(numbers, 0, rows[at], 0, numbers.length);
        seen++;
        float out = standsOut(numbers);
        clear = out >= CLEAR ? HOLD : Math.max(0, clear - 1);
        if (out >= LIMIT) {
            if (open == 0) opened++;
            open = HOLD;
        }
        if (open == 0) {
            missed = Math.min(missed + 1, rows.length);
            return false;
        }
        open--;
        given++;
        boolean heard = words.heard(rows, at, missed);
        sure = Math.max(sure, words.sure());
        missed = 0;
        return heard;
    }

    @Override public float sure() { return sure; }

    @Override public boolean stirs() { return clear > 0; }

    private float standsOut(float[] numbers) {
        System.arraycopy(numbers, 0, sorted, 0, sorted.length);
        Arrays.sort(sorted);
        float sum = 0;
        for (int i = sorted.length - STRONGEST; i < sorted.length; i++) sum += sorted[i];
        strong[next] = sum / STRONGEST;
        next = (next + 1) % ROWS;
        float all = 0;
        for (float one : strong) all += one;
        return all / ROWS;
    }
}
