// Owns: the second check of a take that "Hey Autark" started (review of PR 837, finding 1; Manager 19.12.2026: 14 wrong
// reactions in 4.9 hours of speech are too many for a listener that opens a panel). The net on the phone (WordEar) is the
// generous first stage, this is the strict second: the take's first CHECK_MS, from just before the words on, go to the same
// hearing as its pieces (Dictation.hearer – the person's plan, else Autark), and the take stays only when their text holds
// the words near its start (WakeWord.heard). So a wrong reaction folds away within seconds, and only those seconds of sound
// left the phone for it. And a take from the words ends by itself once nobody spoke for QUIET_MS (quiet), so that not even
// one that passed the check records for hours or holds the screen.
// Never: Android, or a take dropped for want of a hearing – nobody could hear it now, so it goes on unchecked and ends on quiet.
package com.teydralab.autark.android.phoneuse;

final class WakeCheck {
    /** The words and a moment around them: the take begins Hotword.BACK_MS before the hit. */
    static final int CHECK_MS = 4_000;
    /** A take from the words in which nobody spoke this long ends (the words' own sound counts as speaking). */
    static final long QUIET_MS = 10_000;

    private final short[] first = new short[SpokenAudio.samples(CHECK_MS)];
    private int count;

    /** The microphone's thread, each block of the take: its first CHECK_MS once they are complete (once), else null. */
    short[] heard(short[] block, int n) {
        if (count == first.length) return null;
        int room = Math.min(n, first.length - count);
        System.arraycopy(block, 0, first, count, room);
        count += room;
        return count == first.length ? first : null;
    }

    /** A worker thread: whether the first seconds hold the words; null when nobody could hear them now. Without any voice in
     *  them they hold none – the take's own pieces would go to nobody either (SpokenAudio.voicedSpan). */
    static Boolean words(short[] first, HeldAudio.Hearer hearer) throws InterruptedException {
        int[] voiced = SpokenAudio.voicedSpan(first, 0, first.length);
        if (voiced == null) return false;
        try { return WakeWord.heard(hearer.hear(SpokenAudio.wav(first, voiced[0], voiced[1]), "")); }
        catch (HeldAudio.Unheard nobody) { return null; }
    }

    /** Whether a take from the words has been quiet long enough to end: nobody spoke for QUIET_MS since it began or last. */
    static boolean quiet(long now, long began, long spokeAt) { return now - Math.max(began, spokeAt) >= QUIET_MS; }
}
