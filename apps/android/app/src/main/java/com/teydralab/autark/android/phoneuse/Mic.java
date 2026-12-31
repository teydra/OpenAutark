// Owns: the bubble's microphone – 16 kHz mono PCM16 from Android's AudioRecord (the voice-recognition source: the
// phone's own noise handling for speech), read on a thread of its own and handed on block by block (SpokenAudio's
// format). One recording at a time per Mic; a microphone that opens but hears nothing, or stops answering, is opened again
// by itself (LiveMic, 19.12.2026); one that cannot be brought back (another app took it, the right went) tells the owner
// once (`lost`). Where Autark Control is there it records for the bubble: beside another app that records Android gives an ordinary
// app only silence, but not an accessibility service. Never: keeps audio, or records without the microphone right (start says false).
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Handler;
import android.os.Looper;
import android.os.Parcel;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.util.Log;
import com.teydralab.autark.hand.HandCode;
import java.io.IOException;
import java.io.InputStream;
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
        return device == null ? null : nameOf(device.getType(), device.getProductName());
    }

    private static String nameOf(int type, CharSequence product) {
        String own = product == null ? "" : product.toString().trim();
        switch (type) {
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

    private static void keep(int session) {
        synchronized (OWN) { OWN.addLast(session); while (OWN.size() > OWN_KEPT) OWN.removeFirst(); }
    }

    /** The recording Autark Control began for us; null when it could not (it has no microphone right, or nothing records). */
    private LiveMic.Recorder through(Parcel out) {
        if (out.readInt() == 0) return null;
        keep(out.readInt());
        new Handler(Looper.getMainLooper()).post(() -> { // Android may have listed it before we knew that it is ours
            UseService service = UseService.current();
            if (service != null && service.todo() != null) service.todo().recordings();
        });
        name = nameOf(out.readInt(), out.readString());
        InputStream sound = new ParcelFileDescriptor.AutoCloseInputStream(ParcelFileDescriptor.CREATOR.createFromParcel(out));
        return new LiveMic.Recorder() {
            private byte[] raw = new byte[0];
            /** Only what is there, as above; whole samples. */
            @Override public int read(short[] into, int from, int count) {
                try {
                    int size = Math.min(sound.available(), count * 2) & ~1;
                    if (size == 0) return 0;
                    if (raw.length < size) raw = new byte[size];
                    for (int had = 0; had < size; ) { int got = sound.read(raw, had, size - had); if (got < 0) return -1; had += got; }
                    for (int at = 0; at < size / 2; at++) into[from + at] = (short) (raw[at * 2] & 0xff | raw[at * 2 + 1] << 8);
                    return size / 2;
                } catch (IOException gone) { return -1; }
            }
            @Override public void close() { try { sound.close(); } catch (IOException already) { /* closed */ } }
        };
    }

    /** One recorder, recording; null when the microphone cannot be had. */
    private LiveMic.Recorder open() {
        // The check stands here (not only in allowed()) so lint sees it before AudioRecord is built.
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return null;
        LiveMic.Recorder through = HandDoor.ask(HandCode.MIC, (in) -> {
            in.writeInt(MediaRecorder.AudioSource.VOICE_RECOGNITION); in.writeInt(SpokenAudio.RATE); in.writeInt(AudioFormat.CHANNEL_IN_MONO);
            in.writeInt(AudioFormat.ENCODING_PCM_16BIT); in.writeInt(bytes);
        }, this::through, null);
        if (through != null) return through;
        int min = AudioRecord.getMinBufferSize(SpokenAudio.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        AudioRecord record = null;
        try {
            record = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SpokenAudio.RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, Math.max(min, bytes));
            if (record.getState() != AudioRecord.STATE_INITIALIZED) { record.release(); return null; }
            keep(record.getAudioSessionId()); // before Android lists it
            record.startRecording();
            if (record.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) { record.release(); return null; } // another app holds it
            name = nameOf(record.getRoutedDevice());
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
}
