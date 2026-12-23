// Owns: that a call's voice is as loud as the call volume says when the web view plays it as media (task 2.1.193: with the media volume
// at 0 the agent was silent, and the volume keys changed the call volume, which nobody heard). Android's web view picks the kind of
// sound itself: as a call's when it found an echo canceller of the phone, else as media. For the second case the media volume follows
// the call volume for the length of the call (CallAudioRouteRule.MediaFollow), from the first sound on and at each volume key, also in
// another app or with the display off, where Android itself moves the call volume. After the call it is what it was before.
// It waits until the page says its voice is connected, or until the media sound lasted PATIENCE_MS: at a call's start another app's
// music may still fade out, and that must not get loud.
// Never: changes the call volume (CallAudioRoute), or the media volume while the voice plays as a call's. Main thread only.
package com.teydralab.autark.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioManager;
import android.media.AudioPlaybackConfiguration;
import android.os.Build;
import android.os.Handler;
import android.os.SystemClock;
import java.util.ArrayList;
import java.util.List;

final class CallLoudness {
    private CallLoudness() {}

    /** Android's own broadcast for any stream's new volume, and the stream it uses for a Bluetooth headset's call; neither has a public name. */
    private static final String VOLUME_CHANGED = "android.media.VOLUME_CHANGED_ACTION";
    private static final int STREAM_BLUETOOTH_SCO = 6;
    private static final long PATIENCE_MS = 3_000;

    private static Context app;
    private static CallAudioRouteRule.MediaFollow follow;
    private static boolean connected;
    private static long mediaSince;

    private static final BroadcastReceiver VOLUME = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) { look(); }
    };
    private static final AudioManager.AudioPlaybackCallback PLAYBACK = new AudioManager.AudioPlaybackCallback() {
        @Override public void onPlaybackConfigChanged(List<AudioPlaybackConfiguration> configs) { look(); }
    };

    /** A call's voice went live. */
    static void start(Context context, Handler main) {
        stop();
        app = context.getApplicationContext();
        follow = new CallAudioRouteRule.MediaFollow();
        connected = false;
        mediaSince = 0;
        AudioManager audio = app.getSystemService(AudioManager.class);
        if (audio != null) audio.registerAudioPlaybackCallback(PLAYBACK, main);
        IntentFilter filter = new IntentFilter(VOLUME_CHANGED);
        if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(VOLUME, filter, Context.RECEIVER_NOT_EXPORTED);
        else app.registerReceiver(VOLUME, filter);
    }

    /** The page's voice is connected: what plays as media now is the agent. */
    static void connected() {
        connected = true;
        look();
    }

    /** The media volume goes along with the call volume, when the voice needs it. */
    static void look() {
        AudioManager audio = app == null ? null : app.getSystemService(AudioManager.class);
        if (audio == null) return;
        if (!CallAudioRouteRule.asMedia(usages(audio))) { mediaSince = 0; return; }
        long now = SystemClock.elapsedRealtime();
        if (mediaSince == 0) mediaSince = now;
        if (!connected && now - mediaSince < PATIENCE_MS) return;
        try {
            String route = CallAudioRoute.route(app);
            int call = CallAudioRouteRule.BLUETOOTH.equals(route) ? STREAM_BLUETOOTH_SCO : AudioManager.STREAM_VOICE_CALL;
            int next = follow.look(route, audio.getStreamVolume(call), audio.getStreamMaxVolume(call),
                    audio.getStreamVolume(AudioManager.STREAM_MUSIC), audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC), now);
            if (next >= 0) audio.setStreamVolume(AudioManager.STREAM_MUSIC, next, 0);
        } catch (RuntimeException refused) { follow.refused(); } // Do Not Disturb: the next look tries again
    }

    /** The kinds of sound that play on the phone now (AudioAttributes.USAGE_*), of every app: Android does not say whose they are. */
    static List<Integer> usages(AudioManager audio) {
        List<Integer> usages = new ArrayList<>();
        for (AudioPlaybackConfiguration one : audio.getActivePlaybackConfigurations()) usages.add(one.getAudioAttributes().getUsage());
        return usages;
    }

    /** The call's voice went: the media volume is what it was before the call, unless the person moved it since. */
    static void stop() {
        if (app == null) return;
        try { app.unregisterReceiver(VOLUME); } catch (IllegalArgumentException gone) { /* never registered */ }
        AudioManager audio = app.getSystemService(AudioManager.class);
        app = null;
        if (audio == null) return;
        audio.unregisterAudioPlaybackCallback(PLAYBACK);
        try {
            int back = follow.end(audio.getStreamVolume(AudioManager.STREAM_MUSIC));
            if (back >= 0) audio.setStreamVolume(AudioManager.STREAM_MUSIC, back, 0);
        } catch (RuntimeException refused) { /* Do Not Disturb: the level stays */ }
    }
}
