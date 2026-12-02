// Owns: the mix of one dictation take with the phone's sound (owner 24.11.2026, task_ce8270pp: "Mikrofon plus Ton anderer
// Apps, z. B. YouTube"; Konrad 26.11.2026, way a: one source for the dictation): 16 kHz mono PCM16 of the microphone (Mic –
// the clock: one block out for every block in) plus the phone's sound (PhoneAudio), which waits in a small jitter buffer –
// it is taken once PRIME_MS waited, again after it ran dry, and at most BACKLOG_MS wait (the oldest go) – at PHONE_GAIN,
// through a limiter that never clips: a sum over LIMIT lowers the gain at once, which comes back to 1 within RELEASE_MS.
// Both sources come on threads of their own (any thread). Pure Java (host tests: PhoneMixTest).
// Never: reorders or stretches samples, keeps more than BACKLOG_MS of the phone's sound, or changes a block of the
// microphone while no phone sound is taken and nothing is near full scale.
package com.teydralab.autark.android.phoneuse;

final class PhoneMix {
    static final int RATE = 16_000;
    /** The phone's sound waits this long before it is taken (its blocks come in their own rhythm). */
    static final int PRIME_MS = 120;
    /** At most this much of the phone's sound waits; older samples go. */
    static final int BACKLOG_MS = 500;
    /** The phone's sound a little under the voice, so a video does not drown the person out. */
    static final float PHONE_GAIN = 0.8f;
    /** The loudest sample out (about −0.8 dBFS). */
    static final int LIMIT = 30_000;
    /** The limiter's gain is back at 1 at the latest this long after the last loud sample. */
    static final int RELEASE_MS = 200;

    static final int PRIME = RATE * PRIME_MS / 1000;
    private static final float RELEASE_STEP = 1f / (RATE * RELEASE_MS / 1000f);
    private final short[] ring = new short[RATE * BACKLOG_MS / 1000];
    private int head;
    private int size;
    private boolean primed;
    private float gain = 1f;

    /** The phone's sound (PhoneAudio's thread): it waits for the microphone's next blocks. */
    synchronized void phone(short[] block, int count) {
        for (int i = 0; i < count; i++) {
            if (size == ring.length) { head = (head + 1) % ring.length; size--; } // the oldest goes
            ring[(head + size) % ring.length] = block[i];
            size++;
        }
    }

    /** One block of the microphone (Mic's thread) mixed with the waiting phone sound into `out` (at least `count` long). */
    synchronized void mix(short[] mic, int count, short[] out) {
        if (!primed && size >= PRIME) primed = true;
        for (int i = 0; i < count; i++) {
            float phone = 0f;
            if (primed) {
                if (size > 0) { phone = ring[head]; head = (head + 1) % ring.length; size--; }
                else primed = false; // ran dry: it waits for PRIME_MS again, nothing is skipped
            }
            float sum = mic[i] + PHONE_GAIN * phone;
            float loud = Math.abs(sum);
            if (loud * gain > LIMIT) gain = LIMIT / loud;
            int value = Math.round(sum * gain);
            out[i] = (short) Math.max(-LIMIT, Math.min(LIMIT, value));
            if (gain < 1f) gain = Math.min(1f, gain + RELEASE_STEP);
        }
    }

    /** How many samples of the phone's sound wait (tests). */
    synchronized int waiting() { return size; }
}
