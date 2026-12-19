// Owns: the bubble's microphone – 16 kHz mono PCM16 from Android's AudioRecord (the voice-recognition source: the
// phone's own noise handling for speech), read on a thread of its own and handed on block by block (SpokenAudio's
// format). One recording at a time per Mic; a microphone that opens but hears nothing, or stops answering, is opened again
// by itself (LiveMic, 19.12.2026); one that cannot be brought back (another app took it, the right went) tells the owner
// once (`lost`). Never: keeps audio, or records without the microphone right (start says false).
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.SystemClock;
import android.util.Log;

public final class Mic implements MicSource { // 28.11.2026: MicSource – or MixedMic, with the phone's sound
    /** Gets every block the microphone heard (the Mic's own thread). */
    public interface Sink { void heard(short[] block, int count); }

    private static final LiveMic.Clock CLOCK = new LiveMic.Clock() {
        @Override public long now() { return SystemClock.elapsedRealtime(); }
        @Override public void pause(long ms) throws InterruptedException { Thread.sleep(ms); }
    };
    private final Context context;
    private LiveMic live;
    private Thread reader;

    Mic(Context context) { this.context = context; }

    /** Whether this app may record (the app asks for the right where the person sees why). */
    static boolean allowed(Context context) {
        return context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    /** Starts recording into `sink`; false when the microphone cannot be opened (no right, taken by another app).
     *  `lost` runs once on the Mic's thread when the microphone stops answering while it records and stays gone. */
    @Override public synchronized boolean start(Sink sink, Runnable lost) {
        if (live != null) return true;
        LiveMic.Recorder first = open();
        if (first == null) return false;
        LiveMic mine = new LiveMic(() -> {
            Log.w("autark", "the microphone gave no sound: opened again");
            return open();
        }, sink::heard, lost, CLOCK);
        live = mine;
        reader = new Thread(() -> mine.run(first), "autark-mic");
        reader.setDaemon(true);
        reader.start();
        return true;
    }

    /** One recorder, recording; null when the microphone cannot be had. */
    private LiveMic.Recorder open() {
        // The check stands here (not only in allowed()) so lint sees it before AudioRecord is built.
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return null;
        int min = AudioRecord.getMinBufferSize(SpokenAudio.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        AudioRecord record = null;
        try {
            record = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SpokenAudio.RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, Math.max(min, LiveMic.BLOCK * 8));
            if (record.getState() != AudioRecord.STATE_INITIALIZED) { record.release(); return null; }
            record.startRecording();
            if (record.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) { record.release(); return null; } // another app holds it
        } catch (RuntimeException error) { // SecurityException included: the right went meanwhile
            if (record != null) record.release();
            return null;
        }
        AudioRecord mine = record;
        return new LiveMic.Recorder() {
            /** Never waits: a read that hangs would hide a dead microphone from LiveMic. */
            @Override public int read(short[] into, int from, int count) {
                return mine.read(into, from, count, AudioRecord.READ_NON_BLOCKING);
            }
            @Override public void close() {
                try { mine.stop(); } catch (RuntimeException ignored) { /* already stopped */ }
                mine.release();
            }
        };
    }

    /** Stops recording; returns once the last block was handed on (at most a moment). */
    @Override public void stop() {
        Thread thread;
        synchronized (this) {
            if (live != null) live.stop();
            live = null;
            thread = reader;
            reader = null;
        }
        if (thread == null || thread == Thread.currentThread()) return;
        try { thread.join(500); } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
    }
}
