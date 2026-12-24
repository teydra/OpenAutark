// Owns: the sound of one dictation take (Dictation) between the microphone and the disk – the samples not cut yet, where a
// piece ends (SpokenAudio.quietCut), and the one thread that writes the pieces in the order they were spoken (19.12.2026: a
// piece is about 1.9 MB, and the microphone's thread that wrote it itself had only a quarter of a second before Android
// threw sound away). Pure Java (TakeSoundTest). Never: lets heard() wait for the disk, changes the order, or loses the rest.
package com.teydralab.autark.android.phoneuse;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

final class TakeSound {
    /** Puts pcm[0, count) on the disk (the writing thread). */
    interface Keep { void keep(short[] pcm, int count); }

    /** In running talk every word has an edge within a second. */
    static final int AMID_MS = 1_000;
    static final int PAUSE_CUT_MS = 500; // less than the shortest quiet a look waits for (SpokenTurn.EARLY_MS)

    private final Keep keep;
    private final long most;
    private final ExecutorService disk = Executors.newSingleThreadExecutor((job) -> {
        Thread thread = new Thread(job, "autark-dictation-disk");
        thread.setDaemon(true);
        return thread;
    });
    /** Guarded by this, as all below: what is not cut yet, and how many samples there were in all. */
    private short[] buffer = new short[SpokenAudio.samples(SpokenAudio.PIECE_MS)];
    private int length;
    private long total;
    private long voiceFrom, voiceTo;
    private boolean loud;
    private boolean closed;

    /** `most`: the samples of the longest take. */
    TakeSound(Keep keep, long most) {
        this.keep = keep;
        this.most = most;
    }

    /** The microphone's thread: takes the block and is back at once; true when the take is as long as it may get. */
    synchronized boolean heard(short[] block, int count) {
        if (closed) return false;
        for (int i = 0; i < count && !loud; i++) if (block[i] != 0) loud = true;
        if (length + count > buffer.length) {
            piece(SpokenAudio.quietCut(buffer, length));
        }
        System.arraycopy(block, 0, buffer, length, count);
        length += count;
        total += count;
        return total >= most;
    }

    /** Where the last voice of any loudness began and where it was last heard, in samples from the take's first (VoiceEar; 0: none yet). */
    synchronized void voice(long from, long to) { voiceFrom = from; voiceTo = to; }

    /** What was said until now becomes a piece of its own (Dictation.soFar), and the take goes on. `amid`: somebody still speaks. Then it ends in the
     *  quietest moment of the last AMID_MS, and what comes after that opens the next piece: a word cut in two is heard by nobody. In a pause it ends
     *  in the quiet of its last PAUSE_CUT_MS, because the next word may begin just then – behind every voice in it, also a soft one: a soft "no"
     *  behind the cut was not read, and it rang (review of 24.12.2026). True when a voice had only just begun: it lies behind the cut, whole. */
    synchronized boolean cut(boolean amid) {
        if (closed || length == 0) return false;
        long quiet = total - voiceTo;
        boolean runs = !amid && voiceTo > 0 && quiet < SpokenAudio.samples(VoiceEar.GAP_MS);
        if (runs && total - voiceFrom < SpokenAudio.samples(VoiceEar.ONSET_MS)) {
            int before = (int) Math.min(length, voiceFrom - (total - length)); // the ear is a block ahead of heard()
            if (before > 0) piece(SpokenAudio.quietCut(buffer, before, VoiceEar.GAP_MS)); // so long before it there was none
            return true;
        }
        piece(runs ? length : SpokenAudio.quietCut(buffer, length, amid ? AMID_MS : (int) Math.min(PAUSE_CUT_MS, SpokenAudio.soundMs(2 * quiet))));
        return false;
    }

    /** Guarded by this: the first `count` samples go to the disk, the rest stays. Inside the lock the pieces queue in the order they were spoken. */
    private void piece(int count) {
        short[] piece = buffer;
        buffer = new short[piece.length];
        length -= count;
        System.arraycopy(piece, count, buffer, 0, length);
        disk.execute(() -> keep.keep(piece, count));
    }

    /** Returns once every piece cut so far is written (a worker thread). */
    void written() throws InterruptedException {
        java.util.concurrent.CountDownLatch all = new java.util.concurrent.CountDownLatch(1);
        synchronized (this) {
            if (closed) return; // rest() waits for them
            disk.execute(all::countDown);
        }
        all.await();
    }

    /** No more sound from now on; false when that was so already. */
    synchronized boolean close() {
        if (closed) return false;
        closed = true;
        return true;
    }

    synchronized boolean closed() { return closed; }

    /** Only digital silence for longer than a moment: Android kept the microphone away. */
    synchronized boolean silent() { return !loud && total > SpokenAudio.samples(500); }

    /** Ends the take's sound; returns once all of it is written (a worker thread, as often as needed). */
    void rest() throws InterruptedException {
        synchronized (this) {
            closed = true;
            short[] last = buffer;
            int count = length;
            buffer = new short[0];
            length = 0;
            if (count > 0) disk.execute(() -> keep.keep(last, count));
            disk.shutdown();
        }
        while (!disk.awaitTermination(1, TimeUnit.MINUTES)) { /* a slow disk: what was said is worth the wait */ }
    }

    /** Forgets what is not written yet. */
    synchronized void drop() {
        closed = true;
        buffer = new short[0];
        length = 0;
        disk.shutdownNow();
    }
}
