// Owns: how a line of "Hey Autark" reaches somebody whose phone may not speak now (review of 22.12.2026: at night the phone on
// silent answered aloud). On silent, do not disturb or with the volume at zero (SpokenTurn.aloud) nothing is said: the phone vibrates briefly, and on
// the locked phone the same line stands on the lock screen, until the next one takes its place or OLD_MS went by. It is the
// line that would have been spoken to anybody in the room, so it may stand there for anybody too (BubbleLock).
// And the phone says without a look at it that the words were heard (woke) and that the take is over: kept or sent (done), or let go
// (gone) (owner 23.12.2026). With the screen off it shakes as strongly as it can, and where a tone may be heard now (rings) a short
// sound goes with it; with the screen on it only shakes lightly. WakeSignal says how long, how strong and which sound.
// Never: a button, a line that is not SpokenTurn's, or a sound on a phone that is to be quiet.
package com.teydralab.autark.android.phoneuse;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import com.teydralab.autark.android.AppNotices;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

final class WakeLine {
    private WakeLine() {}

    private static final String CHANNEL = "hey-autark";
    private static final int ID = 4113;
    /** A line. */
    static final long BUZZ_MS = 250;
    /** Android 11+ takes a short vibration without a purpose for the feedback of a touch, and that is off with the touch feedback,
     *  in battery saving and for an app behind others (VibrationSettings.shouldIgnoreVibration). An assistant's is none of these. */
    private static final AudioAttributes PURPOSE = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).build();
    /** The sounds' thread: opening the speaker takes a moment, and neither the take nor the screen waits for it. One after the other. */
    private static final ThreadPoolExecutor SOUNDS = new ThreadPoolExecutor(1, 1, 5, TimeUnit.SECONDS, new LinkedBlockingQueue<>(), (work) -> {
        Thread thread = new Thread(work, "autark-wake-sound");
        thread.setDaemon(true);
        return thread;
    });
    static { SOUNDS.allowCoreThreadTimeOut(true); }
    /** The speaker may still be starting when a sound's own time is up. */
    private static final long SPEAKER_MS = 300;
    /** Somebody who looks at the phone a little later still reads what became of it. */
    private static final long OLD_MS = 10 * 60_000;

    /** Whether the phone may speak now. */
    static boolean aloud(Context context) { return SpokenTurn.aloud(ringer(context), filter(context), volume(context)); }

    /** Whether a tone would be heard: on vibrate the notifications' stream is off. */
    static boolean rings(Context context) { return aloud(context) && ringer(context) == AudioManager.RINGER_MODE_NORMAL; }

    /** Whether the screen is off (an always-on clock counts as off): nobody looks at the phone, and it may lie on a table or in a pocket. */
    static boolean dark(Context context) {
        PowerManager power = context.getSystemService(PowerManager.class);
        return power != null && !power.isInteractive();
    }

    /** The line for the lock screen, with one vibration. */
    static void show(Context context, String line) {
        vibrate(context, VibrationEffect.createOneShot(BUZZ_MS, dark(context) ? WakeSignal.FULL : VibrationEffect.DEFAULT_AMPLITUDE));
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "“Hey Autark” on silent", NotificationManager.IMPORTANCE_DEFAULT);
        channel.setSound(null, null);
        channel.enableVibration(false); // the one vibration is the one above
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
        Notification.Builder builder = AppNotices.branded(new Notification.Builder(context, CHANNEL));
        builder.setContentTitle("Hey Autark").setContentText(line).setStyle(new Notification.BigTextStyle().bigText(line))
                .setCategory(Notification.CATEGORY_STATUS).setVisibility(Notification.VISIBILITY_PUBLIC).setShowWhen(true).setTimeoutAfter(OLD_MS);
        try { manager.notify(ID, builder.build()); } catch (RuntimeException error) { /* notifications not allowed: the vibration remains */ }
    }

    /** "Hey Autark" was heard, and what is said from here on is taken down. */
    static void woke(Context context) { give(context, WakeSignal.WOKE); }

    /** The take is over, and what was said is kept or sent. */
    static void done(Context context) { give(context, WakeSignal.DONE); }

    /** That take is gone: nobody goes on talking to a phone that does not listen any more. */
    static void gone(Context context) { give(context, WakeSignal.GONE); }

    /** Main thread; it does not wait for the sound. A motor that knows no strengths takes any of them for "on". */
    private static void give(Context context, WakeSignal signal) {
        boolean dark = dark(context);
        TestLink.log("signal " + signal + ", dark " + dark);
        vibrate(context, VibrationEffect.createWaveform(signal.shakes(dark), signal.strengths(dark), -1));
        if (dark) SOUNDS.execute(() -> { if (rings(context)) { TestLink.log("signal sound " + signal); play(signal.sound()); } else TestLink.log("signal without sound " + signal); });
    }

    /** As loud as the notifications. */
    private static void play(short[] pcm) {
        AudioTrack track = null;
        try {
            track = new AudioTrack.Builder().setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(pcm.length * 2)
                    .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
                    .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                    .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(WakeSignal.RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                    .build();
            if (track.write(pcm, 0, pcm.length) != pcm.length) return;
            track.play();
            Thread.sleep(pcm.length * 1_000L / WakeSignal.RATE + SPEAKER_MS);
        } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
        catch (RuntimeException none) { android.util.Log.w("autark", "Hey Autark: no sound now: " + none.getClass().getName()); }
        finally { if (track != null) track.release(); }
    }

    private static void vibrate(Context context, VibrationEffect how) {
        Vibrator vibrator = context.getSystemService(Vibrator.class);
        if (vibrator == null || !vibrator.hasVibrator()) return;
        try { vibrator.vibrate(how, PURPOSE); } catch (RuntimeException error) { /* no vibration here */ }
    }

    private static int ringer(Context context) {
        AudioManager audio = context.getSystemService(AudioManager.class);
        return audio == null ? AudioManager.RINGER_MODE_NORMAL : audio.getRingerMode();
    }

    /** The voice's (PhoneSpeech speaks where media plays). */
    private static int volume(Context context) {
        AudioManager audio = context.getSystemService(AudioManager.class);
        return audio == null ? 1 : audio.getStreamVolume(AudioManager.STREAM_MUSIC);
    }

    private static int filter(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        return manager == null ? NotificationManager.INTERRUPTION_FILTER_UNKNOWN : manager.getCurrentInterruptionFilter();
    }
}
