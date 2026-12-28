// Turns running speech into words while the person still speaks. Two kinds come out: the words of the running sentence as heard so
// far, about once a second, and a finished part as soon as they pause – or, when they talk on without a pause, after a few seconds,
// cut where it is quietest, so that Moonwalk starts in the middle of a long order and hears the rest while it works.
// Owns: the sound of the sentence that is being spoken, and when it is heard. Pure Java: the microphone, the voice net and the hearing
// come from outside (MoonSession). Never: two hearings at once, keeps sound after its words are out, or knows what the words mean.
package com.teydralab.autark.android.phoneuse;

import java.util.Arrays;

final class MoonEar {
    /** Whether the person speaks in these samples (VoiceEar). */
    interface Voice { boolean heard(short[] block, int count); }

    /** What was heard; called on the ear's own thread, one after the other. */
    interface Words {
        /** The running sentence so far. */
        void live(String words);
        /** A finished part; its live words are over. "" when the sound held none. */
        void part(String words);
        /** Nobody could hear a part, tried again already. */
        void unheard();
    }

    static final int PAUSE_MS = 600, EVERY_MS = 1000, LONG_MS = 6000;
    /** Where a sentence without a pause may be cut: its last so many ms. */
    private static final int CUT_MS = 2000;
    /** After the last voice so much sound belongs to its word. */
    private static final int TAIL_MS = 200;
    /** So much of what was said before helps the next hearing. */
    private static final int BEFORE_CHARS = 2000;
    private static final int TRIES = 3;
    private static final long AGAIN_MS = 500;

    private final Voice voice;
    private final HeldAudio.Hearer hearer;
    private final Words words;
    private final Object lock = new Object();
    private final Thread worker = new Thread(this::work, "autark-moon-ear");
    // ---- the running sentence, all under lock ----
    private short[] sound = new short[SpokenAudio.samples(LONG_MS * 2)];
    private int length;
    /** Where the last voice in it ended; 0: nobody spoke yet, and only the moment before a first word is kept. */
    private int voiceTo;
    private int askedTo;
    private boolean open = true;

    MoonEar(Voice voice, HeldAudio.Hearer hearer, Words words) {
        this.voice = voice;
        this.hearer = hearer;
        this.words = words;
        worker.setDaemon(true);
    }

    void start() { worker.start(); }

    /** What was not heard yet is dropped. */
    void close() {
        synchronized (lock) { open = false; }
        worker.interrupt();
    }

    /** The microphone's next samples (its thread only). */
    void sound(short[] block, int count) {
        boolean spoken = voice.heard(block, count);
        synchronized (lock) {
            if (!open) return;
            if (length + count > sound.length) sound = Arrays.copyOf(sound, Math.max(sound.length * 2, length + count));
            System.arraycopy(block, 0, sound, length, count);
            length += count;
            if (spoken) voiceTo = length;
            else if (voiceTo == 0) drop(length - SpokenAudio.samples(SpokenAudio.PRE_ROLL_MS));
            if (due()) lock.notifyAll();
        }
    }

    /** Whether the person is in the middle of a sentence. */
    boolean speaking() { synchronized (lock) { return voiceTo > 0; } }

    private boolean paused() { return voiceTo > 0 && length - voiceTo >= SpokenAudio.samples(PAUSE_MS); }

    private boolean due() { return voiceTo > 0 && (paused() || length - askedTo >= SpokenAudio.samples(EVERY_MS)); }

    /** The first `count` samples are through. */
    private void drop(int count) {
        if (count <= 0) return;
        System.arraycopy(sound, count, sound, 0, length - count);
        length -= count;
        voiceTo = Math.max(0, voiceTo - count);
        askedTo = 0;
    }

    private void work() {
        String live = null, before = "";
        int liveTo = 0;
        try {
            while (true) {
                short[] take;
                boolean whole, known;
                synchronized (lock) {
                    while (open && !due()) lock.wait();
                    if (!open) return;
                    int end = length;
                    whole = paused();
                    known = whole && live != null && liveTo >= voiceTo + SpokenAudio.samples(TAIL_MS);
                    if (!whole && length >= SpokenAudio.samples(LONG_MS)) {
                        end = SpokenAudio.quietCut(sound, length, CUT_MS);
                        whole = true;
                    }
                    take = Arrays.copyOf(sound, end);
                    if (whole) drop(end); else askedTo = liveTo = end;
                }
                if (!whole) {
                    try {
                        live = hearer.hear(SpokenAudio.wav(take, 0, take.length), before);
                        words.live(live);
                    } catch (HeldAudio.Unheard later) { live = null; } // the next one holds these words too
                    continue;
                }
                String part = known ? live : whole(take, before);
                live = null;
                liveTo = 0;
                if (part == null) { words.unheard(); continue; }
                before = SpokenAudio.join(before, part);
                if (before.length() > BEFORE_CHARS) before = before.substring(before.length() - BEFORE_CHARS);
                words.part(part);
            }
        } catch (InterruptedException closed) { /* the session is over */ }
    }

    /** A finished part's words; null when nobody could hear it. */
    private String whole(short[] take, String before) throws InterruptedException {
        for (int tried = 1; ; tried++) {
            try { return hearer.hear(SpokenAudio.wav(take, 0, take.length), before); }
            catch (HeldAudio.Unheard why) { if (tried == TRIES) return null; }
            Thread.sleep(AGAIN_MS);
        }
    }
}
