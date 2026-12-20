// Owns: the phone's own sound for one dictation take (owner 24.11.2026, task_ce8270pp: "Mikrofon plus Ton anderer Apps,
// z. B. YouTube, auch wenn man die App wechselt; kein Anrufmodus"): Android's AudioPlaybackCapture (Android 10+, API
// PhoneAudioText.MIN_SDK) through the MediaProjection the person allowed for this take (PhoneAudioAsk), as 16 kHz mono
// PCM16 in blocks on a thread of its own – Mic's format and Sink, so PhoneMix takes it. Only sound that apps let be
// captured comes (media, games, unknown – never a call's other side, never an app that opts out); nothing plays
// differently (no audio focus, no call mode). A projection Android or the person ends (Android 14+: "Stop sharing")
// tells the owner once (`lost`). stop() ends the recording and the projection, and KeepAlive drops its mediaProjection
// type. The switch "Include phone audio" lives here too: SharedPreferences "dictation", key "phone_audio", off by default.
// R26: stop() parks a projection that recorded in ProjectionKeep while the switch is on, so the next take needs no second
// question; the switch going off ends a parked one.
// Never: records without the person's yes, keeps audio, or captures the screen.
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.annotation.TargetApi;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import com.teydralab.autark.android.KeepAlive;

public final class PhoneAudio {
    private static final String PREFS = "dictation";
    private static final String KEY = "phone_audio";
    private static final int BLOCK = 1_024;

    /** Whether this Android can capture other apps' sound. */
    public static boolean available() { return Build.VERSION.SDK_INT >= PhoneAudioText.MIN_SDK; }

    /** The person's switch (off by default; off where Android cannot). */
    public static boolean on(Context context) {
        return available() && context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY, false);
    }

    public static void set(Context context, boolean on) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY, on && available()).apply();
        if (!on) new Handler(Looper.getMainLooper()).post(() -> ProjectionKeep.drop(context)); // R26: off ends a kept yes too
    }

    /** A projection nobody records with (its take went meanwhile): it ends, and KeepAlive drops its type unless a newer one holds it. Main thread. */
    public static void release(Context context, MediaProjection projection) {
        if (projection == null) return;
        try { projection.stop(); } catch (RuntimeException ignored) { /* already stopped */ }
        if (PhoneAudioAsk.newest(projection)) KeepAlive.phoneAudio(context, null);
    }

    private final Context context;
    private final MediaProjection projection;
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile boolean running;
    private volatile boolean projectionGone;
    private boolean ended;
    private Thread reader;
    private AudioRecord record;
    private MediaProjection.Callback watch;

    PhoneAudio(Context context, MediaProjection projection) {
        this.context = context.getApplicationContext();
        this.projection = projection;
    }

    /** Starts capturing into `sink`; false when Android gives no capture (then the projection is ended already).
     *  `lost` runs once (main thread) when the projection ends while it captures. */
    @TargetApi(29)
    synchronized boolean start(Mic.Sink sink, Runnable lost) {
        if (running) return true;
        if (ended || !available()) { stop(); return false; }
        // The check stands here so lint sees it before AudioRecord is built (a playback capture needs RECORD_AUDIO too).
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) { stop(); return false; }
        AudioRecord made = null;
        try {
            AudioPlaybackCaptureConfiguration config = new AudioPlaybackCaptureConfiguration.Builder(projection)
                    .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                    .addMatchingUsage(AudioAttributes.USAGE_GAME)
                    .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                    .build();
            AudioFormat format = new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(SpokenAudio.RATE).setChannelMask(AudioFormat.CHANNEL_IN_MONO).build();
            int min = AudioRecord.getMinBufferSize(SpokenAudio.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            made = new AudioRecord.Builder().setAudioFormat(format).setBufferSizeInBytes(Math.max(min, BLOCK * 8))
                    .setAudioPlaybackCaptureConfig(config).build();
            if (made.getState() != AudioRecord.STATE_INITIALIZED) { made.release(); stop(); return false; }
            made.startRecording();
            if (made.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) { made.release(); stop(); return false; }
        } catch (RuntimeException error) { // SecurityException included: the projection or the right went meanwhile
            if (made != null) made.release();
            stop();
            return false;
        }
        running = true;
        record = made;
        AudioRecord mine = made;
        watch = new MediaProjection.Callback() {
            @Override public void onStop() {
                if (!running) return; // our own stop()
                projectionGone = true;
                stop();
                lost.run();
            }
        };
        projection.registerCallback(watch, main); // Android 14+ wants one before the projection is used
        reader = new Thread(() -> {
            short[] block = new short[BLOCK];
            try {
                while (running) {
                    int count = mine.read(block, 0, BLOCK);
                    if (count < 0) break; // the capture went: onStop tells the owner
                    if (count > 0 && running) sink.heard(block, count);
                }
            } finally {
                try { mine.stop(); } catch (RuntimeException ignored) { /* already stopped */ }
                mine.release();
            }
        }, "autark-phone-audio");
        reader.setDaemon(true);
        reader.start();
        return true;
    }

    /** Ends the capture and the projection (any thread; once); KeepAlive drops its type on the main thread. */
    void stop() {
        Thread thread;
        AudioRecord capture;
        synchronized (this) {
            if (ended) return;
            ended = true;
            running = false;
            thread = reader;
            capture = record;
            reader = null;
            record = null;
        }
        if (capture != null) { try { capture.stop(); } catch (RuntimeException ignored) { /* the reader stops it */ } } // a blocked read returns
        if (thread != null && thread != Thread.currentThread()) {
            try { thread.join(500); } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
        }
        MediaProjection.Callback callback = watch;
        watch = null;
        if (callback != null) { try { projection.unregisterCallback(callback); } catch (RuntimeException ignored) { /* gone */ } }
        boolean recorded = capture != null, gone = projectionGone;
        // R26: a take that recorded keeps the person's yes for the next one (ProjectionKeep) while the switch is on.
        main.post(() -> { if (!ProjectionKeep.park(context, projection, recorded, gone)) release(context, projection); });
    }
}
