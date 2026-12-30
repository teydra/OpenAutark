// Owns: the attach menu's audio recording (owner 24.11.2026, task_r0y9wcex: "Ton aufnehmen und das direkt mitschicken,
// also nicht transkribieren, sondern wirklich Audio mitschicken") – Android's MediaRecorder from the plain microphone
// (the room as it sounds; the speech-tuned source of Mic only beside a running call) into AAC files (.m4a, mono, 44.1 kHz, 96 kbit/s, about
// 0.7 MB a minute) of the bubble's draft (BubbleSound). 19.12.2026 (owner: no limit for a long recording, and none is lost):
// one file holds BubbleSound.PART_MS – the PC hears no longer one, and only a finished file survives a crash – then the next
// one starts by itself, with a moment's gap; the whole take goes on up to TAKE_MAX_MS (then `full` runs and the owner stops it).
// level() is polled by the owner while it records and turns the parts over; a take that never had a level above zero is
// reported silent (Android kept the microphone from the bubble), so it is not sent as an empty file. The files are the take;
// TodoButton attaches them as audio files – no recognizer on the phone ever hears them.
// Never: records without the microphone right, sends anything itself, or keeps a file after cancel().
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.SystemClock;
import com.teydralab.autark.android.KeepAlive;
import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

final class AudioNote {
    /** One finished take: its recordings, in order, and whether it was all silence. */
    static final class Take {
        final List<BubbleSound.Kept> parts;
        final boolean silent;
        Take(List<BubbleSound.Kept> parts, boolean silent) { this.parts = parts; this.silent = silent; }
    }

    /** The longest recording, far beyond any use: it finishes by itself (the person forgot it running). */
    static final long TAKE_MAX_MS = 4 * 60 * 60_000L;
    /** The recorder's own end of a part, should nobody poll level(). */
    private static final int PART_LATE_MS = 20_000;
    /** A take shorter than this is never called silent (no level was polled yet). */
    private static final long SILENT_AFTER_MS = 1_500;
    /** A level somebody speaking near the phone reaches (0 … 32767). */
    private static final int SPEECH = 1_000;
    private final Context context;
    private final BubbleSound sound;
    private final Runnable full;
    private final NoteCall call = new NoteCall();
    private MediaRecorder recorder;
    private File file;
    private long startedAt;
    /** The parts finished so far, and how long they are together. */
    private final List<BubbleSound.Kept> parts = new ArrayList<>();
    private long earlier;
    private boolean loud;
    private long spokeAt;

    AudioNote(Context context, BubbleSound sound, Runnable full) {
        this.context = context;
        this.sound = sound;
        this.full = full;
    }

    /** Starts recording (main thread); false when the microphone could not be opened. */
    boolean start() {
        // The check stands here so lint sees it before MediaRecorder records.
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return false;
        try {
            file = sound.fresh();
            MediaRecorder next = recorder(context);
            recorder = next;
            next.setAudioSource(source());
            next.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            next.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            next.setAudioChannels(1);
            next.setAudioSamplingRate(44_100);
            next.setAudioEncodingBitRate(96_000);
            next.setMaxDuration(BubbleSound.PART_MS + PART_LATE_MS);
            next.setOutputFile(file.getAbsolutePath());
            next.setOnInfoListener((which, what, extra) -> { if (which == recorder && what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED) turn(); });
            next.prepare();
            next.start();
            startedAt = SystemClock.elapsedRealtime();
            return true;
        } catch (IOException | RuntimeException failed) { // another app holds the microphone, the right went
            release();
            if (file != null) file.delete();
            file = null;
            return false;
        }
    }

    /** The plain microphone; when a part starts while a call runs, Mic's source. 1.1.49, 23.12.2026: beside a running call
     *  a Samsung gave MIC exact zeros for all but the nearest voice, while Mic heard the call. The app knows its own call;
     *  the mode says any other (24.12.2026: Android took the mode back after 6 s without the agent's voice, the call went on). */
    private int source() {
        return call.open(KeepAlive.callLive(), inCallMode()) ? MediaRecorder.AudioSource.VOICE_RECOGNITION : MediaRecorder.AudioSource.MIC;
    }

    private boolean inCallMode() {
        try {
            AudioManager audio = context.getSystemService(AudioManager.class);
            int mode = audio == null ? AudioManager.MODE_NORMAL : audio.getMode();
            return mode == AudioManager.MODE_IN_COMMUNICATION || mode == AudioManager.MODE_IN_CALL; // not a ring
        } catch (RuntimeException unavailable) { return false; }
    }

    @SuppressWarnings("deprecation")
    private static MediaRecorder recorder(Context context) {
        return Build.VERSION.SDK_INT >= 31 ? new MediaRecorder(context) : new MediaRecorder();
    }

    /** How long the take is now (ms). */
    long elapsed() { return earlier + part(); }

    private long part() { return recorder == null ? 0 : SystemClock.elapsedRealtime() - startedAt; }

    /** When somebody was last heard (SystemClock.elapsedRealtime; 0: not yet). */
    long spokeAt() { return spokeAt; }

    /** Poll while recording. A source change, like a full part, needs a new recorder. */
    int level() {
        if (recorder == null) return 0;
        int level = sample();
        if (part() >= BubbleSound.PART_MS || call.turn(KeepAlive.callLive(), SystemClock.elapsedRealtime(), this::inCallMode)) turn();
        return level;
    }

    /** The loudest level since the last poll (0 … 32767). Final stop samples too, but never opens another part. */
    private int sample() {
        if (recorder == null) return 0;
        int level = 0;
        try { level = recorder.getMaxAmplitude(); } catch (RuntimeException stopped) { /* none now */ }
        if (level > 0) loud = true;
        if (level >= SPEECH) spokeAt = SystemClock.elapsedRealtime();
        return level;
    }

    /** The part ends: it is kept and the next one starts; when none can, the owner ends the take with what there is. */
    private void turn() {
        close();
        if (earlier >= TAKE_MAX_MS || !start()) full.run();
    }

    /** Ends the take (main thread): its recordings, or null when nothing was recorded. */
    Take stop() {
        sample();
        close();
        List<BubbleSound.Kept> all = sound.named(parts, System.currentTimeMillis());
        parts.clear();
        return all.isEmpty() ? null : new Take(all, !loud && earlier >= SILENT_AFTER_MS);
    }

    /** The running part ends and stands in the draft's recordings; one that recorded nothing is gone. */
    private void close() {
        if (recorder == null) return;
        long ms = part();
        boolean ok;
        try { recorder.stop(); ok = true; } catch (RuntimeException nothing) { ok = false; } // stop() right after start() records nothing
        release();
        File part = file;
        file = null;
        if (part == null) return;
        // a part the recorder ended by itself (PART_LATE_MS) is whole, whatever stop() says then
        if ((!ok && ms < BubbleSound.PART_MS) || part.length() == 0) { part.delete(); return; }
        earlier += ms;
        try { parts.add(sound.keep(part, false, ms, System.currentTimeMillis())); }
        catch (IOException unnamed) { parts.add(new BubbleSound.Kept(part, false, ms)); } // stop() tries again; it still goes with this draft
    }

    /** Drops the take: nothing is kept. */
    void cancel() {
        close();
        for (BubbleSound.Kept part : parts) part.file.delete();
        parts.clear();
    }

    private void release() {
        if (recorder != null) { try { recorder.release(); } catch (RuntimeException ignored) { /* already released */ } }
        recorder = null;
    }
}
