// Owns: the bubble's microphone – 16 kHz mono PCM16 from Android's AudioRecord (the voice-recognition source: the
// phone's own noise handling for speech), read on a thread of its own and handed on block by block (SpokenAudio's
// format). One recording at a time per Mic; a microphone that opens but hears nothing, or stops answering, is opened again
// by itself (LiveMic, 19.12.2026); one that cannot be brought back (another app took it, the right went) tells the owner
// once (`lost`). Never: keeps audio, or records without the microphone right (start says false).
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.SystemClock;
import android.util.Log;
import java.util.ArrayDeque;
import java.util.concurrent.locks.LockSupport;

public final class Mic implements MicSource { // 28.11.2026: MicSource – or MixedMic, with the phone's sound
    private static final LiveMic.Clock CLOCK = new LiveMic.Clock() {
        @Override public long now() { return SystemClock.elapsedRealtime(); }
        @Override public void pause(long ms) throws InterruptedException { Thread.sleep(ms); }
        @Override public void rest(long ms) throws InterruptedException {
            LockSupport.parkNanos(ms * 1_000_000);
            if (Thread.interrupted()) throw new InterruptedException();
        }
    };
    /** The bubble's last recordings by Android's session id, so its list of all running ones (MicWatch) is told apart; a few
     *  ended ones too, because Android lists a recording a moment longer than it lasts. */
    private static final ArrayDeque<Integer> OWN = new ArrayDeque<>();
    private static final int OWN_KEPT = 8;
    /** The listener's recorder keeps 2 s (64 KB): it is read four times a second (LiveMic.REST_MS), and a busy phone may wake it
     *  more than a second late without a gap in the sound. */
    static final int LISTENER_BYTES = SpokenAudio.RATE * 2 * 2;
    private final Context context;
    private final MicRun run;
    private final int bytes;
    private volatile String name;

    Mic(Context context) { this(context, false); }

    /** `listener`: "Hey Autark"'s, read seldom (LiveMic), so its recorder keeps more. */
    Mic(Context context, boolean listener) {
        this.context = context;
        this.bytes = listener ? LISTENER_BYTES : LiveMic.BLOCK * 8;
        this.run = new MicRun(this::open, this::openAgain, CLOCK, listener);
    }

    /** Whether this app may record (the app asks for the right where the person sees why). */
    public static boolean allowed(Context context) {
        return context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    /** Whether a running recording is one of the bubble's. */
    static boolean own(int session) { synchronized (OWN) { return OWN.contains(session); } }

    /** Starts recording into `sink`; false when the microphone cannot be opened (no right, taken by another app).
     *  `lost` runs once on the Mic's thread when the microphone stops answering while it records and stays gone. */
    @Override public boolean start(Sink sink, Runnable lost) { return run.start(sink, lost); }

    /** Stops recording; returns once the last block was handed on and the recorder is released (MicRun). */
    @Override public void stop() { run.stop(); }

    @Override public void quick() { run.quick(); }

    @Override public String why() { return run.why(); }

    @Override public String name() { return name; }

    /** The recorder's microphone: what it is, and an outside one's own name. */
    private static String nameOf(AudioDeviceInfo device) {
        if (device == null) return null;
        String own = device.getProductName() == null ? "" : device.getProductName().toString().trim();
        switch (device.getType()) {
            case AudioDeviceInfo.TYPE_BUILTIN_MIC: return "the phone's own microphone";
            case AudioDeviceInfo.TYPE_WIRED_HEADSET: return "wired headset";
            case AudioDeviceInfo.TYPE_BLUETOOTH_SCO: case AudioDeviceInfo.TYPE_BLE_HEADSET: return own.isEmpty() ? "Bluetooth headset" : "Bluetooth headset (" + own + ")";
            case AudioDeviceInfo.TYPE_USB_DEVICE: case AudioDeviceInfo.TYPE_USB_HEADSET: return own.isEmpty() ? "USB microphone" : "USB microphone (" + own + ")";
            default: return own.isEmpty() ? null : own;
        }
    }

    private LiveMic.Recorder openAgain() {
        Log.w("autark", "the microphone gave no sound: opened again");
        return open();
    }

    /** One recorder, recording; null when the microphone cannot be had. */
    private LiveMic.Recorder open() {
        // The check stands here (not only in allowed()) so lint sees it before AudioRecord is built.
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return null;
        if (new java.io.File(context.getFilesDir(), "nomic").exists()) { Log.i("autark", "TestMic: refused"); return null; } // THROWAWAY
        int min = AudioRecord.getMinBufferSize(SpokenAudio.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        AudioRecord record = null;
        try {
            record = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SpokenAudio.RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, Math.max(min, bytes));
            if (record.getState() != AudioRecord.STATE_INITIALIZED) { record.release(); return null; }
            synchronized (OWN) { OWN.addLast(record.getAudioSessionId()); while (OWN.size() > OWN_KEPT) OWN.removeFirst(); } // before Android lists it
            record.startRecording();
            if (record.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) { record.release(); return null; } // another app holds it
            name = nameOf(record.getRoutedDevice());
        } catch (RuntimeException error) { // SecurityException included: the right went meanwhile
            if (record != null) record.release();
            return null;
        }
        AudioRecord mine = record;
        if (android.os.Build.VERSION.SDK_INT >= 29) mine.registerAudioRecordingCallback(Runnable::run, new android.media.AudioManager.AudioRecordingCallback() { // THROWAWAY
            @Override public void onRecordingConfigChanged(java.util.List<android.media.AudioRecordingConfiguration> all) {
                for (android.media.AudioRecordingConfiguration one : all) if (one.isClientSilenced()) Log.i("autark", "TestSilenced: session=" + one.getClientAudioSessionId());
            }
        });
        return new LiveMic.Recorder() {
            // THROWAWAY: what this recorder really got, second by second, and whether Android silences it.
            private long since = android.os.SystemClock.elapsedRealtime(), samples, zeros;
            private double power;
            private int turn;
            private void level(short[] into, int from, int got) {
                for (int i = from; i < from + got; i++) { samples++; if (into[i] == 0) zeros++; power += (double) into[i] * into[i]; }
                long now = android.os.SystemClock.elapsedRealtime();
                if (now - since < 1000 || turn >= 90) return;
                android.media.AudioRecordingConfiguration has = android.os.Build.VERSION.SDK_INT >= 29 ? mine.getActiveRecordingConfiguration() : null;
                Log.i("autark", String.format(java.util.Locale.ROOT, "TestLevel: session=%d second=%d n=%d zero=%.2f rms=%.1f silenced=%s", mine.getAudioSessionId(), ++turn, samples,
                        samples == 0 ? 1.0 : (double) zeros / samples, samples == 0 ? 0.0 : Math.sqrt(power / samples), has == null ? "unknown" : String.valueOf(has.isClientSilenced())));
                since = now; samples = zeros = 0; power = 0;
            }
            /** Never waits: a read that hangs would hide a dead microphone from LiveMic. */
            @Override public int read(short[] into, int from, int count) {
                int got = mine.read(into, from, count, AudioRecord.READ_NON_BLOCKING);
                level(into, from, got);
                return got;
            }
            @Override public void close() {
                try { mine.stop(); } catch (RuntimeException ignored) { /* already stopped */ }
                mine.release();
            }
        };
    }
}
