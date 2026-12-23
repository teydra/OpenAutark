// Owns: the second check of a take that "Hey Autark" started (review of PR 837, finding 1; Manager 19.12.2026: 14 wrong
// reactions in 4.9 hours of speech are too many for a listener that opens a panel). The net on the phone (WordEar) is the
// generous first stage, this is the strict second: the take's first CHECK_MS, from just before the words on, go to the same
// hearing as its pieces (Dictation.hearer – the person's plan, else Autark), and the take stays only when their text holds
// the words near its start (WakeWord.heard). So a wrong reaction folds away within seconds, and only those seconds of sound
// left the phone for it. And a take from the words ends by itself once nobody spoke for QUIET_MS (quiet), so that not even
// one that passed the check records for hours or holds the screen – but not while the check's answer is out (ends; second
// review of PR 837, finding A: a take that ended on quiet first was the person's, and a wrong reaction's words went into the
// draft).
// Where every pause is heard anyway (patient: SpokenTurn), that hearing holds the words as well and mostly comes first. The
// same seconds were still heard twice, one after the other, and "Call Thomas" waited one to three seconds for it (22.12.2026).
// So the first seconds are handed over LATE_MS later there: only somebody who talks on without a pause is checked by them.
// Never: Android, or a take dropped for want of a hearing – nobody could hear it now, so it goes on unchecked and ends on quiet.
package com.teydralab.autark.android.phoneuse;

final class WakeCheck {
    /** The words and a moment around them: the take begins Hotword.BACK_MS before the hit. */
    static final int CHECK_MS = 4_000;
    /** A take from the words in which nobody spoke this long ends (the words' own sound counts as speaking). */
    static final long QUIET_MS = 10_000;
    /** A turn's take: how long after its first CHECK_MS they are handed over. "Hey Autark, call Thomas" and its pause fit in. */
    static final int LATE_MS = 3_000;

    /** Gets the check's answer (words), on the worker. */
    interface Said { void answer(Boolean words); }

    private final short[] first = new short[SpokenAudio.samples(CHECK_MS)];
    private int count, seen;
    private boolean handed;
    private volatile int late;
    /** The first seconds were handed over and their answer is not said yet. */
    private volatile boolean asking;
    /** Gap b1 G2: the take began at any voice, not at the words (Hotword.always). */
    private volatile boolean always;

    /** Before the take starts: its first seconds keep it only when spoken to me, and unheard ones end it. */
    void always() { always = true; }

    /** Before the take starts: each of its pauses is heard on its own (LATE_MS). */
    void patient() { late = SpokenAudio.samples(LATE_MS); }

    /** The microphone's thread, each block of the take: its first CHECK_MS once they are complete (once), else null. From
     *  then on the take does not end on quiet until answer returned or unasked. */
    short[] heard(short[] block, int n) {
        if (handed) return null;
        int room = Math.min(n, first.length - count);
        System.arraycopy(block, 0, first, count, room);
        count += room;
        seen += n;
        if (seen < first.length + late) return null;
        handed = asking = true;
        return first;
    }

    /** A worker thread: says what the first seconds hold (words) – before a quiet end may come, so a "wrong" reaches the
     *  owner first – and lets the quiet end come however it ends (a hearing's other errors too: else quiet would be off). */
    void answer(short[] first, HeldAudio.Hearer hearer, Said said) throws InterruptedException {
        try { said.answer(always ? spokenTo(first, hearer) : words(first, hearer)); }
        finally { asking = false; }
    }

    /** The answer will never come (the take's worker was gone). */
    void unasked() { asking = false; }

    /** The microphone's thread: whether a take from the words ends now – quiet, and no answer of its check out. */
    boolean ends(long now, long began, long spokeAt) { return !asking && quiet(now, began, spokeAt); }

    /** A worker thread: whether the first seconds hold the words; null when nobody could hear them now. Without any voice in
     *  them they hold none – the take's own pieces would go to nobody either (SpokenAudio.voicedSpan). */
    static Boolean words(short[] first, HeldAudio.Hearer hearer) throws InterruptedException {
        int[] voiced = SpokenAudio.voicedSpan(first, 0, first.length);
        if (voiced == null) return false;
        try { return WakeWord.heard(hearer.hear(SpokenAudio.wav(first, voiced[0], voiced[1]), "")); }
        catch (HeldAudio.Unheard nobody) { return null; }
    }

    /** A worker thread, a take without the words (b1 G2): whether its first seconds were spoken to me (Addressed); false also
     *  when nobody could hear them now – a voice nobody checked must not become a take. */
    static Boolean spokenTo(short[] first, HeldAudio.Hearer hearer) throws InterruptedException {
        int[] voiced = SpokenAudio.voicedSpan(first, 0, first.length);
        if (voiced == null) return false;
        try { return Addressed.to(hearer.hear(SpokenAudio.wav(first, voiced[0], voiced[1]), "")); }
        catch (HeldAudio.Unheard nobody) { return false; }
    }

    /** Whether a take from the words has been quiet long enough to end: nobody spoke for QUIET_MS since it began or last. */
    static boolean quiet(long now, long began, long spokeAt) { return now - Math.max(began, spokeAt) >= QUIET_MS; }
}
