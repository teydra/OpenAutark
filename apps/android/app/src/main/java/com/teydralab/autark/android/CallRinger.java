// Owns: the sound and the vibration of an agent's ring on this phone (owner 09.12.2026: the agent picks volume and vibrate per
// call, one calm ring tone). A notification channel's sound and vibration are fixed once Android made it, so a ring cannot set
// its own loudness through one: the sound channel is silent (CallRingPlan.CHANNEL_SOUND) and this class plays the tone itself.
// The tone is res/raw/call_chime.wav (made by tools/make-call-chime.mjs from the desktop's shared/model/ringtone.ts: the soft bell phrase
// the desktop page plays too, one 2.8 s period, looped)
// on the ring stream (USAGE_NOTIFICATION_RINGTONE): Android's own ring volume, silent mode and Do Not Disturb apply to it as to any
// ring, the agent's volume (CallRingPlan.gain) only makes it softer – never louder than the phone allows – and the phone's system
// volume is never touched. The vibration is CallRingPlan.VIBRATION, repeated, with the ringtone usage, so Android keeps it off
// when the person turned ring vibration off.
// Used as: start(app, callId, plan, leftMs) when a sound ring's notice shows; stop(callId) / stopAll() when it goes (answered,
// declined, over, the app on screen). start does nothing for a display plan, repeats are ignored, and a ring stops itself when
// its time is over. Main thread.
// Never: decides loudness (CallRingPlan.plan), posts or cancels a notice, or rings past the ring's time.
package com.teydralab.autark.android;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.util.Log;

public final class CallRinger {
    private static final String TAG = "AutarkCall";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final AudioAttributes RING = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
    private static String callId;
    private static MediaPlayer player;
    private static Vibrator vibrator;
    private static Runnable limit;
    private static PowerManager.WakeLock playbackWake;

    private CallRinger() {}

    /** The ring's tone and vibration begin, as the plan says; one ring at a time (a second one replaces the first). */
    static void start(Context context, String id, CallRingPlan.Plan plan, long leftMs) {
        if (id == null || plan == null || !plan.sound || (plan.volume == 0 && !plan.vibrate) || leftMs <= 0) return;
        if (id.equals(callId)) return;
        stopAll();
        Context app = context.getApplicationContext();
        callId = id;
        long duration = Math.min(leftMs, CallRingPlan.RING_MAX_MS);
        // Handler uses uptime. Keep the CPU awake until terminal cleanup while media/vibration can loop with the screen off.
        PowerManager power = app.getSystemService(PowerManager.class);
        if (power != null) {
            playbackWake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Autark:IncomingRing");
            playbackWake.acquire(duration + 1_000); // hard bound even if cleanup cannot run
        }
        limit = () -> stop(id);
        MAIN.postDelayed(limit, duration);
        if (plan.volume > 0) playTone(app, plan.volume);
        if (plan.vibrate) vibrate(app);
        Log.i(TAG, "ringer " + id + " volume=" + plan.volume + " vibrate=" + plan.vibrate + " tone=" + (player != null));
    }

    static void stop(String id) {
        if (id != null && id.equals(callId)) stopAll();
    }

    /** Whatever rings here stops – the tone and the vibration. Safe at any time. */
    static void stopAll() {
        if (callId != null) Log.i(TAG, "ringer " + callId + " stopped");
        callId = null;
        if (limit != null) { MAIN.removeCallbacks(limit); limit = null; }
        MediaPlayer old = player;
        player = null;
        if (old != null) {
            try { old.stop(); } catch (RuntimeException notPlaying) { /* already over */ }
            old.release();
        }
        Vibrator v = vibrator;
        vibrator = null;
        if (v != null) v.cancel();
        PowerManager.WakeLock wake = playbackWake;
        playbackWake = null;
        if (wake != null && wake.isHeld()) wake.release();
    }

    private static void playTone(Context app, int volume) {
        MediaPlayer made = null;
        try {
            made = MediaPlayer.create(app, R.raw.call_chime, RING, ((AudioManager) app.getSystemService(Context.AUDIO_SERVICE)).generateAudioSessionId());
            if (made == null) return;
            float gain = CallRingPlan.gain(volume);
            made.setVolume(gain, gain);
            made.setLooping(true);
            made.start();
            player = made;
        } catch (RuntimeException failed) {
            if (made != null) made.release();
            Log.w(TAG, "the ring tone did not start: " + failed.getMessage());
        }
    }

    private static void vibrate(Context app) {
        try {
            Vibrator v = Build.VERSION.SDK_INT >= 31 ? app.getSystemService(VibratorManager.class).getDefaultVibrator() : (Vibrator) app.getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            v.vibrate(VibrationEffect.createWaveform(CallRingPlan.VIBRATION, 0), RING);
            vibrator = v;
        } catch (RuntimeException failed) {
            Log.w(TAG, "the ring vibration did not start: " + failed.getMessage());
        }
    }
}
