// Owns: one dictation take of the to-do bubble (owner 20.11.2026: as good as the app's own) – the microphone (Mic) records
// 16 kHz PCM, every SpokenAudio.PIECE_MS a piece is cut at a quiet moment and goes to the PC at once, the rest when the
// take finishes; each piece is uploaded (files.upload) and heard by the PC (voice.transcribe in the person's language,
// the text so far as context) – one after another on a worker thread, so the texts join in order. The take's whole text
// comes back once on the main thread, what nobody heard beside it (kept()). A take that was pure
// digital silence says that Android kept the microphone from the bubble. A take that reaches TAKE_MAX_MS, or one the phone
// can hold no more of (HeldAudio.full), tells its owner (`full`, main thread), who finishes it the usual way. Used by the
// panel's mic and the dot's hold (TodoButton). STIMME 21.11.2026: a piece is first heard by the person's ChatGPT plan from
// the phone itself (PlanHearing, the plan login from the PC – kept encrypted between starts, KeptLogins); only a piece that
// gave nothing there goes to the PC as above. 24.11.2026: a piece is heard from just before its first to just after its last
// voice, and one without voice by nobody (SpokenAudio.voicedSpan). Einfach-Runde 29.11.2026: a piece neither the plan nor
// the PC heard is no failure – it waits in the take's HeldAudio (later pieces behind it, so the words keep their order) and
// is tried again with the next piece; the take is never cut short or thrown away for it.
// 19.12.2026 (owner: long dictations without a limit, and none is lost): every piece is on the phone's disk before anybody
// hears it (HeldAudio.take), so a take may run for hours; at its end what still waits becomes recordings of the draft
// (BubbleSound.pack). leave() – the window, the link or the app's call took the take away – keeps all of it for the owner's
// next look (HeldAudio.left); only a Forget cancels.
// 28.11.2026 (task_ce8270pp): a take may record from MixedMic instead – the microphone with the phone's sound – the rest
// is the same.
// Never: loses what was said, sends a piece twice, or answers twice.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.widget.Toast;
import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

final class Dictation {
    /** The take's end (main thread, once): its text ("" when nothing was heard yet) and a line for the person, or null. */
    interface Done { void heard(String text, String problem); }

    private static final long UPLOAD_MS = 60_000;
    /** A minute of speech heard by the PC's local model can take a while on a slow PC. */
    private static final long HEAR_MS = 120_000;
    /** The longest take, far beyond any dictation: it finishes by itself (the person forgot it running). */
    static final int TAKE_MAX_MS = 4 * 60 * 60_000;
    /** A take that is left waits at most this long for its worker before it lets go of its files. */
    private static final long LEAVE_MS = 10_000;

    private final MicSource mic;
    private final Done done;
    private final Runnable full;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService work = Executors.newSingleThreadExecutor((job) -> {
        Thread thread = new Thread(job, "autark-dictation");
        thread.setDaemon(true);
        return thread;
    });
    /** Held from cutting a piece until it stands in `held`, so the pieces keep the order they were spoken in. */
    private final Object order = new Object();
    /** Guarded by this: the recorded samples not cut yet, and how many of the take in all. */
    private short[] buffer = new short[SpokenAudio.samples(SpokenAudio.PIECE_MS)];
    private int length;
    private long total;
    private boolean loud;
    private boolean finished;
    private volatile long spokeAt;
    private final HeldAudio held;
    private final BubbleSound sound;
    private final HeldAudio.Hearer hearer;
    /** A hearing is queued and not begun: it takes every piece there is, so a dead link never queues one wait per piece. */
    private final AtomicBoolean queued = new AtomicBoolean();
    /** `full` is said once. */
    private final AtomicBoolean ended = new AtomicBoolean();
    private volatile boolean cancelled;
    private volatile List<BubbleSound.Kept> kept = new ArrayList<>();
    /** A piece of this take was written by the PC's small model for want of a better way: said once, with the words. */
    private volatile boolean smallModel;
    private final Context context;

    /** The take keeps its pieces under `takes` and leaves what nobody heard in `sound`. `full` runs on the main thread when
     *  the take can go no further or the microphone went; the owner then finishes it. */
    Dictation(Context context, UseLink link, String language, File takes, BubbleSound sound, Done done, Runnable full) {
        this(context, link, language, takes, sound, done, full, new Mic(context));
    }

    /** The same take recording from `source` (28.11.2026: MixedMic – the microphone with the phone's sound). */
    Dictation(Context context, UseLink link, String language, File takes, BubbleSound sound, Done done, Runnable full, MicSource source) {
        this.mic = source;
        this.context = context;
        this.held = HeldAudio.take(takes, System.currentTimeMillis());
        this.sound = sound;
        this.done = done;
        this.full = full;
        this.hearer = hearer(link, language, () -> smallModel = true);
    }

    /** What nobody could hear, as recordings of the draft (read in done). */
    List<BubbleSound.Kept> kept() { return kept; }

    /** The owner has the words (a worker thread, once they are on the disk): the take's own copy goes. */
    void taken() { held.taken(); }

    /** When the person was last heard speaking (SystemClock.elapsedRealtime; 0: not yet). */
    long spokeAt() { return spokeAt; }

    /**
     * The one hearing of a bubble piece (a worker thread): the person's plan from this phone first, then the PC (upload and
     * voice.transcribe in the person's language, the words before it as context); Unheard when neither could hear it now.
     */
    static HeldAudio.Hearer hearer(UseLink link, String language, Runnable smallModelOnly) {
        int[] pieces = { 0 };
        return (wav, before) -> {
            if (link == null) throw new HeldAudio.Unheard("no link");
            try { return link.hearing().hear(wav, "audio/wav", language); }
            catch (PlanHearing.Missed missed) { /* the PC hears it */ }
            try {
                String fileId = TodoPost.fileId(link.request("files.upload", SpokenAudio.upload(wav, ++pieces[0]), UPLOAD_MS));
                if (fileId == null) throw new HeldAudio.Unheard("Autark did not take the recording");
                Object answer = link.request("voice.transcribe", SpokenAudio.transcribe(fileId, language, before, null), HEAR_MS);
                if (SpokenAudio.smallModelOnly(answer)) smallModelOnly.run();
                return SpokenAudio.text(answer);
            } catch (UseLink.Refused refused) {
                throw new HeldAudio.Unheard(refused.late ? "Autark did not answer in time" : "Autark did not hear it");
            }
        };
    }

    /** Starts recording (main thread); false when the microphone could not be opened. */
    boolean start() {
        if (mic.start(this::heard, this::end)) return true; // the microphone went: the owner finishes with what was heard
        held.drop();
        return false;
    }

    private void end() {
        if (ended.compareAndSet(false, true)) main.post(() -> { if (!cancelled) full.run(); });
    }

    /** The person ends the take (main thread): the rest is heard too, done gets the whole text. */
    void finish() {
        mic.stop();
        synchronized (this) {
            if (finished) return;
            finished = true;
        }
        run(() -> {
            rest();
            held.hear(hearer, held.words());
            String line = null;
            if (!held.isEmpty()) {
                try { kept = sound.pack(held, System.currentTimeMillis()); }
                catch (IOException | RuntimeException noRoom) { line = "Recording not saved. Check phone storage."; }
            } else if (held.words().isEmpty() && silent()) {
                line = "Android gives the bubble no microphone right now – open the app and dictate there.";
            }
            String heard = held.words();
            String why = line;
            main.post(() -> {
                if (cancelled) return;
                // a toast, not the owner's problem line: the words are good to send, only worth a second look
                if (smallModel && !heard.isEmpty()) Toast.makeText(context, "Only the small local model wrote this – please check the words.", Toast.LENGTH_LONG).show();
                done.heard(heard, why);
            });
            work.shutdown();
        });
    }

    private synchronized boolean silent() { return !loud && total > SpokenAudio.samples(500); }

    /** Whether the take was finished already (by its owner, its limit or the microphone's end): its words are on their way. */
    synchronized boolean finished() { return finished && !cancelled; }

    /** Nobody waits for the take any more (main thread): done never hears, but all that was said stays on the disk;
     *  `left` runs on the main thread once HeldAudio.left finds it there. */
    void leave(Runnable left) {
        if (cancelled) return;
        cancelled = true;
        mic.stop();
        synchronized (this) { finished = true; }
        work.shutdownNow();
        Thread last = new Thread(() -> {
            try { work.awaitTermination(LEAVE_MS, TimeUnit.MILLISECONDS); } catch (InterruptedException go) { /* on with it */ }
            rest();
            held.leave();
            main.post(left);
        }, "autark-dictation-leave");
        last.start();
    }

    /** Drops the take and all it holds (main thread; a Forget): nothing more goes out, done never hears. */
    void cancel() {
        cancelled = true;
        mic.stop();
        synchronized (this) { finished = true; buffer = new short[0]; length = 0; }
        work.shutdownNow();
        held.drop();
    }

    /** The Mic's thread: samples into the buffer; a full piece is cut at its quietest moment and goes to the PC. */
    private void heard(short[] block, int count) {
        long level = 0;
        for (int i = 0; i < count; i++) level += (long) block[i] * block[i];
        if (count > 0 && Math.sqrt((double) level / count) >= SpokenAudio.THRESHOLD) spokeAt = SystemClock.elapsedRealtime();
        boolean limit;
        synchronized (order) {
            short[] piece = null;
            int cut = 0;
            synchronized (this) {
                if (finished) return;
                for (int i = 0; i < count && !loud; i++) if (block[i] != 0) loud = true;
                if (length + count > buffer.length) {
                    cut = SpokenAudio.quietCut(buffer, length);
                    piece = buffer;
                    short[] next = new short[buffer.length];
                    System.arraycopy(buffer, cut, next, 0, length - cut);
                    length -= cut;
                    buffer = next;
                }
                System.arraycopy(block, 0, buffer, length, count);
                length += count;
                total += count;
                limit = total >= SpokenAudio.samples(TAKE_MAX_MS);
            }
            if (piece != null) {
                keep(piece, cut);
                if (queued.compareAndSet(false, true)) run(this::hear);
                if (held.full()) limit = true;
            }
        }
        if (limit) end();
    }

    /** The worker: everything that waits is heard, oldest first; a finished take's last job does it itself. */
    private void hear() throws InterruptedException {
        queued.set(false);
        synchronized (this) { if (finished) return; }
        held.hear(hearer, held.words());
    }

    /** What was recorded since the last cut stands in `held` now. */
    private void rest() {
        synchronized (order) {
            short[] rest;
            int count;
            synchronized (this) {
                rest = buffer;
                count = length;
                buffer = new short[0];
                length = 0;
            }
            if (count > 0) keep(rest, count);
        }
    }

    /** 24.11.2026: only the voiced part goes to a recognizer, a piece without voice to none (SpokenAudio.voicedSpan). */
    private void keep(short[] pcm, int count) {
        int[] voiced = SpokenAudio.voicedSpan(pcm, 0, count);
        if (voiced != null) held.add(SpokenAudio.wav(pcm, voiced[0], voiced[1]));
    }

    private interface Job { void run() throws InterruptedException; }

    private void run(Job job) {
        try {
            work.execute(() -> {
                try { job.run(); } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
            });
        } catch (RuntimeException shutDown) { /* cancelled */ }
    }
}
