// Owns: how loud a call is on this phone, on each output it reaches (the rules are CallAudioRouteRule's, host-tested), from
// CallAudioRoute.begin to its reset. Two volumes:
// The call volume, the one the volume keys change in a call: lifted once per output to that route's floor (CallVolume; 09.12.2026, the
// agent's voice was far too quiet). With a classic Bluetooth headset Android keeps it in a stream of its own.
// The media volume, when the web view plays the voice as media (task 2.1.193: at media volume 0 the agent was silent, and the volume
// keys changed the call volume, which nobody heard). Android's web view picks the kind of sound itself: as a call's when it found an echo
// canceller of the phone, else as media. For the second case the media volume follows the call volume (MediaVoice, MediaFollow), at each
// volume key, also in another app or with the display off, where Android itself moves the call volume. When the voice shows itself as a
// call's after all, the media volume goes back at once.
// Both are borrowed: Android keeps one level per output, and each gets its own back (Levels) – at the call's end the output the call is
// on, a moment later the one the phone returns to, and one that is not in use when it is the current one again in a next call or after
// the app's process was killed (PREFS). What the person moved since stays. A level Android did not take is read back, never assumed.
// Never: routes (CallAudioRoute), raises the media volume for a voice that was seen as a call's, or touches a volume while a phone call
// or its ring has the sound: that is the person's own call, on their own level.
package com.teydralab.autark.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.media.AudioManager;
import android.media.AudioPlaybackConfiguration;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import java.util.ArrayList;
import java.util.List;

final class CallLoudness {
    private CallLoudness() {}

    /** Android's own broadcast for any stream's new volume; it has no public name. */
    private static final String VOLUME_CHANGED = "android.media.VOLUME_CHANGED_ACTION";
    private static final String PREFS = "call-volume", OWED = "owed";
    /** Android switches an output a moment after it was asked to: looks at this long after it. */
    private static final long SOON_MS = 150, SETTLE_MS = 700;
    /**
     * The phone is back on its own output this long after `owed`; the second time for a slow Bluetooth headset. Later than
     * CallAudioRoute.LEAVE_MS: before Android 13 a route the web view still holds is not seen here, and its level would be read as the
     * phone's own.
     */
    private static final long[] PAY_MS = { 1_500, 4_500 };
    /** Somebody else's call has the sound: asked again after this long, until it is over. */
    private static final long BUSY_MS = 5_000;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final Runnable LOOK = CallLoudness::look, PAY = CallLoudness::payLater;

    /** Set while a call's voice is live. */
    private static Context app;
    private static CallAudioRouteRule.CallVolume volume;
    private static CallAudioRouteRule.MediaVoice voice;
    private static CallAudioRouteRule.MediaFollow follow;
    /** What the phone still gets back; `saved` is how PREFS has it. */
    private static CallAudioRouteRule.Levels levels;
    private static String saved;
    /** When the next look of `again` comes, by the clock the Handler goes by; 0: none. */
    private static long due;
    /** Until then the output was only just switched: Android may still answer with the level of the one before. */
    private static long switching;
    /** Whose levels PAY gives back. */
    private static Context owing;
    /** PAY met somebody else's call: once that is over, a slow Bluetooth headset gets its second time then. */
    private static boolean busy;
    private static CallAudioRouteRule.Settled settled = new CallAudioRouteRule.Settled();

    private static final BroadcastReceiver VOLUME = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) { look(); }
    };
    private static final AudioManager.AudioPlaybackCallback PLAYBACK = new AudioManager.AudioPlaybackCallback() {
        @Override public void onPlaybackConfigChanged(List<AudioPlaybackConfiguration> configs) { look(); }
    };

    /** A call's voice went live; nothing when it already is. */
    static synchronized void start(Context context) {
        if (app != null) return;
        app = context.getApplicationContext();
        volume = new CallAudioRouteRule.CallVolume();
        voice = new CallAudioRouteRule.MediaVoice();
        follow = new CallAudioRouteRule.MediaFollow();
        settled = new CallAudioRouteRule.Settled();
        due = 0;
        switching = 0;
        load(app);
        AudioManager audio = CallAudioRoute.audio(app);
        if (audio != null) audio.registerAudioPlaybackCallback(PLAYBACK, MAIN);
        IntentFilter filter = new IntentFilter(VOLUME_CHANGED);
        if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(VOLUME, filter, Context.RECEIVER_NOT_EXPORTED);
        else app.registerReceiver(VOLUME, filter);
    }

    /** The page's voice is connected: what plays as media now is the agent. `echo`: the phone has an echo canceller, or nobody knows. */
    static synchronized void connected(boolean echo) {
        if (app == null) return;
        voice.connected(echo, SystemClock.uptimeMillis());
        look();
    }

    /** The call's sound goes to another output now. */
    static synchronized void moved() {
        if (app == null) return;
        switching = SystemClock.uptimeMillis() + SOON_MS;
        MAIN.postDelayed(LOOK, SOON_MS);
        MAIN.postDelayed(LOOK, SETTLE_MS);
    }

    /** Both volumes as they should be on the output of the moment. */
    static synchronized void look() {
        AudioManager audio = app == null ? null : CallAudioRoute.audio(app);
        if (audio == null) return;
        long now = SystemClock.uptimeMillis();
        if (due <= now) due = 0;
        if (now < switching) return; // moved has a look waiting for right after it
        try {
            if (!CallAudioRouteRule.free(audio.getMode())) return;
            int output = CallAudioRoute.output(audio, true);
            long answered = SystemClock.uptimeMillis();
            int stream = CallAudioRouteRule.callStream(output), level = audio.getStreamVolume(stream);
            long left = unsettled(audio, output, now, answered);
            if (left > 0) { again(left, now); return; }
            call(audio, output, stream, level);
            media(audio, stream, now);
        } catch (RuntimeException ignored) { /* the audio service went */ }
        save(app);
    }

    /**
     * How long after `asked` a look has to begin for the level on `output` to count as its own; 0: the one just read does. Android named
     * the output at `answered`; it can keep a look waiting before and after that while it switches. Before Android 13 the output is worked
     * out from the route, which is ahead of the sound: it has to stay longer. Asked for a second time, it shows most switches that fell
     * between the two answers; Android may still name the old one for a few ms.
     */
    private static long unsettled(AudioManager audio, int output, long asked, long answered) {
        long left = settled.left(output, asked, answered, Build.VERSION.SDK_INT >= 33 ? SOON_MS : SETTLE_MS);
        return left == 0 && CallAudioRoute.output(audio, true) != output ? SOON_MS : left;
    }

    private static void call(AudioManager audio, int output, int stream, int now) {
        String key = CallAudioRouteRule.Levels.key(stream, output);
        int next = volume.arrive(output, now, audio.getStreamMaxVolume(stream));
        if (next < 0) { levels.seen(key, now); return; }
        levels.moved(key, now, now); // also when it is loud enough: what the volume keys do to it in the call goes back too
        if (next != now) levels.moved(key, now, write(audio, stream, now, next, false));
    }

    private static void media(AudioManager audio, int callStream, long now) {
        int output = CallAudioRoute.output(audio, false), was = audio.getStreamVolume(AudioManager.STREAM_MUSIC);
        long wait = voice.in(usages(audio), was == 0, now);
        if (wait > 0) again(wait, now);
        if (wait < 0 && voice.asCall()) {
            pay(audio, false);
            follow = new CallAudioRouteRule.MediaFollow();
        }
        if (wait != 0) return;
        int next = follow.look(output, audio.getStreamVolume(callStream), audio.getStreamMaxVolume(callStream), was, audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        if (next < 0) return;
        int from = next == was && was > 0 ? write(audio, AudioManager.STREAM_MUSIC, was, was - 1, false) : was; // the same level again is no news to Android
        int got = write(audio, AudioManager.STREAM_MUSIC, from, next, CallAudioRouteRule.MediaFollow.guarded(output));
        if (got != was) levels.moved(CallAudioRouteRule.Levels.key(AudioManager.STREAM_MUSIC, output), was, got);
        follow.took(got);
    }

    /**
     * Sets `stream` from `was` to `level` and answers what it is then: Android can leave it without a word (Do Not Disturb, a headset's
     * safe level). By `steps` it goes up one at a time, so a limit in between is reached and asked about once, not from above.
     */
    private static int write(AudioManager audio, int stream, int was, int level, boolean steps) {
        try {
            for (int next = steps && level > was ? was + 1 : level; next <= Math.max(was, level); next++) {
                audio.setStreamVolume(stream, next, 0);
                if (next == level || audio.getStreamVolume(stream) != next) break;
            }
        } catch (RuntimeException refused) { /* read below */ }
        return audio.getStreamVolume(stream);
    }

    /** A look `ms` after `now`, when the one that wants it began, unless one comes sooner; that one asks for what is left. */
    private static void again(long ms, long now) {
        if (due > now && due <= now + ms) return;
        due = now + ms;
        MAIN.postAtTime(LOOK, due);
    }

    /** The kinds of sound that play on the phone now (AudioAttributes.USAGE_*), of every app: Android does not say whose they are. */
    static List<Integer> usages(AudioManager audio) {
        List<Integer> usages = new ArrayList<>();
        for (AudioPlaybackConfiguration one : audio.getActivePlaybackConfigurations()) usages.add(one.getAudioAttributes().getUsage());
        return usages;
    }

    /**
     * The call's voice went. Before Android gets its route and mode back, so the levels reach the output they belong to. False: Android is
     * switching the sound just now, so `last` comes before the route is let go. The web view has it switched as it closes the sound of a
     * call that began on the loudspeaker, away and back within 0.7 s, and the loudspeaker kept the call's level (10.1.7).
     */
    static synchronized boolean stop() {
        if (app == null) return true;
        Context context = app;
        app = null;
        MAIN.removeCallbacks(LOOK);
        try { context.unregisterReceiver(VOLUME); } catch (IllegalArgumentException gone) { /* never registered */ }
        AudioManager audio = CallAudioRoute.audio(context);
        if (audio == null) return true;
        audio.unregisterAudioPlaybackCallback(PLAYBACK);
        boolean stayed = true;
        long asked = SystemClock.uptimeMillis();
        try {
            if (CallAudioRouteRule.free(audio.getMode())) {
                int output = CallAudioRoute.output(audio, true);
                long answered = SystemClock.uptimeMillis();
                int stream = CallAudioRouteRule.callStream(output), level = audio.getStreamVolume(stream);
                stayed = unsettled(audio, output, asked, answered) == 0;
                if (stayed) {
                    levels.seen(CallAudioRouteRule.Levels.key(stream, output), level); // the last volume key
                    pay(audio);
                }
            }
        } catch (RuntimeException ignored) { /* the audio service went: it stays owed */ }
        save(context);
        owed(context);
        settled = new CallAudioRouteRule.Settled(); // for `last`: what stayed until now may be on its way
        return stayed || Build.VERSION.SDK_INT < 33;
    }

    /**
     * After the call, before a route is let go: how long the output of the moment still has to stay until it counts; 0: it has back what it
     * is owed. Not before Android 13, where a route the web view still holds is not seen: its level would pass for the phone's own (PAY_MS).
     */
    static synchronized long last() {
        AudioManager audio = Build.VERSION.SDK_INT < 33 || app != null || owing == null ? null : CallAudioRoute.audio(owing);
        if (audio == null || levels.toString().isEmpty()) return 0;
        long asked = SystemClock.uptimeMillis();
        try {
            int output = CallAudioRoute.output(audio, true);
            long left = unsettled(audio, output, asked, SystemClock.uptimeMillis());
            if (left > 0) return left;
            pay(audio);
        } catch (RuntimeException ignored) { /* the audio service went: it stays owed, and the route is let go all the same */ }
        save(owing);
        return 0;
    }

    /**
     * What earlier calls still owe the phone's outputs is given back shortly, once no call has the sound: after a call, again when its route
     * is let go for good (CallAudioRoute.leaveAgain), for a new page, and when a headset came or went, because the output that is back then
     * may be the one that is owed.
     */
    static synchronized void owed(Context context) {
        if (app != null) return; // stop asks again
        owing = context.getApplicationContext();
        load(owing);
        MAIN.removeCallbacks(PAY);
        busy = false;
        if (levels.toString().isEmpty()) return;
        for (long ms : PAY_MS) MAIN.postDelayed(PAY, ms);
    }

    private static synchronized void payLater() {
        AudioManager audio = app != null ? null : CallAudioRoute.audio(owing);
        if (audio == null || levels.toString().isEmpty()) return;
        try {
            boolean over = audio.getMode() == AudioManager.MODE_NORMAL, more = !over || busy;
            if (over) pay(audio);
            else MAIN.removeCallbacks(PAY);
            busy = !over;
            if (more) MAIN.postDelayed(PAY, BUSY_MS);
        } catch (RuntimeException ignored) { /* the audio service went: it stays owed */ }
        save(owing);
    }

    /** The outputs of the moment, a call's and media's, get back what they had; a level Android refuses, or hides while it is muted, stays owed. */
    private static void pay(AudioManager audio) {
        pay(audio, true);
        pay(audio, false);
    }

    private static void pay(AudioManager audio, boolean call) {
        int output = CallAudioRoute.output(audio, call), stream = call ? CallAudioRouteRule.callStream(output) : AudioManager.STREAM_MUSIC;
        if (audio.isStreamMute(stream)) return; // it reads 0 now, whatever it is
        String key = CallAudioRouteRule.Levels.key(stream, output);
        int now = audio.getStreamVolume(stream), back = levels.back(key, now);
        if (back < 0 || write(audio, stream, now, back, false) == back) levels.drop(key);
    }

    private static SharedPreferences prefs(Context context) { return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    private static void load(Context context) {
        if (levels != null) return;
        saved = prefs(context).getString(OWED, "");
        levels = new CallAudioRouteRule.Levels(saved);
    }

    private static void save(Context context) {
        String text = levels.toString();
        if (text.equals(saved)) return;
        saved = text;
        prefs(context).edit().putString(OWED, text).apply();
    }
}
