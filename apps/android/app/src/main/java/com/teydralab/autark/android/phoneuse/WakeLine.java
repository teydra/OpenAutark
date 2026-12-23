// Owns: how a line of "Hey Autark" reaches somebody whose phone may not speak now (review of 22.12.2026: at night the phone on
// silent answered aloud). On silent, do not disturb or with the volume at zero (SpokenTurn.aloud) nothing is said: the phone vibrates briefly, and on
// the locked phone the same line stands on the lock screen, until the next one takes its place or OLD_MS went by. It is the
// line that would have been spoken to anybody in the room, so it may stand there for anybody too (BubbleLock).
// Never: a sound, a button, or anything but SpokenTurn's lines.
package com.teydralab.autark.android.phoneuse;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import com.teydralab.autark.android.AppNotices;

final class WakeLine {
    private WakeLine() {}

    private static final String CHANNEL = "hey-autark";
    private static final int ID = 4113;
    /** A line; and the shorter one that only says "I am listening". */
    static final long BUZZ_MS = 250, READY_MS = 80;
    /** Somebody who looks at the phone a little later still reads what became of it. */
    private static final long OLD_MS = 10 * 60_000;

    /** Whether the phone may speak now. */
    static boolean aloud(Context context) { return SpokenTurn.aloud(ringer(context), filter(context), volume(context)); }

    /** Whether a tone would be heard: on vibrate the notifications' stream is off. */
    static boolean rings(Context context) { return aloud(context) && ringer(context) == AudioManager.RINGER_MODE_NORMAL; }

    /** The line for the lock screen, with one vibration. */
    static void show(Context context, String line) {
        buzz(context, BUZZ_MS);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "“Hey Autark” on silent", NotificationManager.IMPORTANCE_DEFAULT);
        channel.setSound(null, null);
        channel.enableVibration(false); // the one vibration is buzz()'s
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
        Notification.Builder builder = AppNotices.branded(new Notification.Builder(context, CHANNEL));
        builder.setContentTitle("Hey Autark").setContentText(line).setStyle(new Notification.BigTextStyle().bigText(line))
                .setCategory(Notification.CATEGORY_STATUS).setVisibility(Notification.VISIBILITY_PUBLIC).setShowWhen(true).setTimeoutAfter(OLD_MS);
        try { manager.notify(ID, builder.build()); } catch (RuntimeException error) { /* notifications not allowed: the vibration remains */ }
    }

    static void buzz(Context context, long ms) {
        Vibrator vibrator = context.getSystemService(Vibrator.class);
        if (vibrator == null || !vibrator.hasVibrator()) return;
        try { vibrator.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE)); } catch (RuntimeException error) { /* no vibration here */ }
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
