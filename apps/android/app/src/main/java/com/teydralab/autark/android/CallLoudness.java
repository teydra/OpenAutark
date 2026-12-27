// Owns: how loud a call is on this phone, on each output it reaches (the rules are CallAudioRouteRule's, host-tested), from
// CallAudioRoute.begin to its reset. Two volumes:
// The call volume, the one the volume keys change in a call: lifted once per output to that route's floor (CallVolume; 09.12.2026, the
// agent's voice was far too quiet). With a classic Bluetooth headset Android keeps it in a stream of its own.
// The media volume, when the web view plays the voice as media (task 2.1.193: at media volume 0 the agent was silent, and the volume
// keys changed the call volume, which nobody heard). Android's web view picks the kind of sound itself: as a call's when it found an echo
// canceller of the phone, else as media. For the second case the media volume follows the call volume (MediaVoice, MediaFollow), at each
// volume key, also in another app or with the display off, where Android itself moves the call volume. When the voice shows itself as a
// call's after all, the media volume goes back at once.
// Both are borrowed: Android keeps one level per output, and each gets its own back (Levels) – a headset at the call's end, the phone's own
// outputs a moment later, when the web view has closed the sound (last), and one that is not in use when it is the current one again in a
// next call. An app killed before that pays with its next page (PREFS), the loudspeaker too (stranded). What the person moved since the
// call stays, the media volume from the hang-up on; in the call both volumes are the call's. A level set is read back and looked at once
// more, never assumed.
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
    private static final String LOUDSPEAKER = CallAudioRouteRule.Levels.key(CallAudioRouteRule.VOICE_CALL, CallAudioRouteRule.BUILTIN_SPEAKER);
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
    /** So long after a call the call volume its outputs have is still the call's: last and PAY are through by then. */
    private static final long OURS_MS = 8_000;
    /** So many looks in a row, SOON_MS apart, at an output that does not take its level; then it stays owed. */
    private static final int LOOKS = 12;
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
    /** When OURS_MS is over, and how many of LOOKS are left. */
    private static long ours;
    private static int looks;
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
        if (SystemClock.uptimeMillis() >= ours) levels.theirs();
        AudioManager audio = CallAudioRoute.audio(app);
        if (audio != null) {
            if (!audio.isStreamMute(AudioManager.STREAM_MUSIC)) levels.heard();
            audio.registerAudioPlaybackCallback(PLAYBACK, MAIN);
        }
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
        levels.arrived(key, now); // also when it is loud enough: what the volume keys do to it in the call goes back too
        if (next != now) levels.moved(key, now, write(audio, stream, now, next, false));
    }

    private static void media(AudioManager audio, int callStream, long now) {
        int output = CallAudioRoute.output(audio, false), was = audio.getStreamVolume(AudioManager.STREAM_MUSIC);
        boolean muted = was == 0 && audio.isStreamMute(AudioManager.STREAM_MUSIC); // asked only then: each question widens the gap until the write
        if (CallAudioRoute.output(audio, false) != output) { again(SOON_MS, now); return; } // switched meanwhile: `was` may be the next output's
        long wait = voice.in(usages(audio), was == 0, now);
        if (wait > 0) again(wait, now);
        if (wait < 0 && voice.asCall()) {
            levels.theirs(AudioManager.STREAM_MUSIC); // from here on the person's again, also in this call
            pay(audio, false);
            follow = new CallAudioRouteRule.MediaFollow();
        }
        if (wait != 0) return;
        int next = follow.look(output, audio.getStreamVolume(callStream), audio.getStreamMaxVolume(callStream), was, audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        if (next < 0) return;
        int from = next == was && was > 0 ? write(audio, AudioManager.STREAM_MUSIC, was, was - 1, false) : was; // the same level again is no news to Android
        int got = write(audio, AudioManager.STREAM_MUSIC, from, next, CallAudioRouteRule.MediaFollow.guarded(output));
        if (got != was) {
            String key = CallAudioRouteRule.Levels.key(AudioManager.STREAM_MUSIC, output);
            int before = CallAudioRouteRule.Levels.before(output, was, muted);
            levels.arrived(key, before);
            levels.moved(key, before, got);
        }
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
     * The call's voice went. Before Android gets its route and mode back, so the levels reach the output they belong to. False: the route
     * is let go only after `last`. The web view has the sound switched away and back as it closes a call's sound, within 0.7 s, often
     * just while this asks (recorded on Android 16 and 17, 24.12.2026, 10.1.7: the earpiece's level passed for the loudspeaker's, which
     * kept the call's). So the phone's own two outputs wait for that; a headset gets its level now, because it may be gone then.
     */
    static synchronized boolean stop() {
        if (app == null) return true;
        Context context = app;
        app = null;
        MAIN.removeCallbacks(LOOK);
        levels.ended(AudioManager.STREAM_MUSIC); // the volume keys move it from here on
        try { context.unregisterReceiver(VOLUME); } catch (IllegalArgumentException gone) { /* never registered */ }
        AudioManager audio = CallAudioRoute.audio(context);
        if (audio == null) return true;
        audio.unregisterAudioPlaybackCallback(PLAYBACK);
        boolean now = true;
        long asked = SystemClock.uptimeMillis();
        ours = asked + OURS_MS;
        try {
            if (CallAudioRouteRule.free(audio.getMode())) {
                int output = CallAudioRoute.output(audio, true);
                boolean stayed = unsettled(audio, output, asked, SystemClock.uptimeMillis()) == 0;
                now = Build.VERSION.SDK_INT < 33 || stayed && !CallAudioRouteRule.builtIn(output);
                if (stayed && now) pay(audio, true);
                if (stayed) pay(audio, false); // at once: the person's music may go on now
            }
        } catch (RuntimeException ignored) { /* the audio service went: it stays owed */ }
        save(context);
        owed(context);
        settled = new CallAudioRouteRule.Settled(); // for `last`: what stayed until now may be on its way
        return now;
    }

    /**
     * After the call, before a route is let go: how long until the next look; 0: the outputs have back what they are owed. The loudspeaker
     * is asked for once more when it is owed and the sound is elsewhere (the person switched to it in the call, and the web view went back
     * to where the call began): Android sets a level only where the sound is. Not before Android 13, where a route the web view still
     * holds is not seen: its level would pass for the phone's own (PAY_MS).
     */
    static synchronized long last() {
        AudioManager audio = Build.VERSION.SDK_INT < 33 || app != null || owing == null ? null : CallAudioRoute.audio(owing);
        if (audio == null) return 0;
        long asked = SystemClock.uptimeMillis(), left = 0;
        try {
            if (!over(audio) || levels.toString().isEmpty()) return 0;
            MAIN.removeCallbacks(PAY); // leaveAgain asks for it anew
            left = give(audio, asked);
            if (left == 0 && looks > 0 && levels.owes(LOUDSPEAKER) && CallAudioRoute.output(audio, true) != CallAudioRouteRule.BUILTIN_SPEAKER && CallAudioRoute.speaker(audio)) {
                looks--;
                left = SOON_MS;
            }
        } catch (RuntimeException ignored) { /* the audio service went: it stays owed, and the route is let go all the same */ }
        save(owing);
        return left;
    }

    /** True when no call has the sound. After a phone call or its ring, or long enough after our own call, what the levels are now is the person's. */
    private static boolean over(AudioManager audio) {
        int mode = audio.getMode();
        if (!CallAudioRouteRule.free(mode) || SystemClock.uptimeMillis() >= ours) levels.theirs();
        return mode == AudioManager.MODE_NORMAL;
    }

    /** One look, begun at `asked`, at what the outputs of the moment are owed: how long until the next one; 0: nothing more to do for them. */
    private static long give(AudioManager audio, long asked) {
        int output = CallAudioRoute.output(audio, true);
        long left = unsettled(audio, output, asked, SystemClock.uptimeMillis());
        if (left == 0 && (pay(audio, true) | pay(audio, false))) left = SOON_MS;
        return left > 0 && looks-- > 0 ? left : 0;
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
        looks = LOOKS;
        if (levels.toString().isEmpty()) return;
        for (long ms : PAY_MS) MAIN.postDelayed(PAY, ms);
    }

    /**
     * After `owed`: the loudspeaker is owed its level by a call whose app was killed before `last`. Outside a call the sound of one is at
     * the ear, so PAY never meets the loudspeaker: `last` has to ask for it. Not before Android 13, as there.
     */
    static synchronized boolean stranded() { return Build.VERSION.SDK_INT >= 33 && app == null && levels != null && levels.owes(LOUDSPEAKER); }

    private static synchronized void payLater() {
        AudioManager audio = app != null ? null : CallAudioRoute.audio(owing);
        if (audio == null || levels.toString().isEmpty()) return;
        long asked = SystemClock.uptimeMillis();
        try {
            boolean over = over(audio), more = !over || busy;
            long left = over ? give(audio, asked) : 0;
            if (left > 0) MAIN.postDelayed(PAY, left);
            if (!over) MAIN.removeCallbacks(PAY);
            busy = !over;
            if (more) MAIN.postDelayed(PAY, BUSY_MS);
        } catch (RuntimeException ignored) { /* the audio service went: it stays owed */ }
        save(owing);
    }

    /**
     * The output of the moment, a call's or media's, gets back what it had. True: it is still owed – just written, so the next look sees
     * whether it holds, refused by Android, hidden while it is muted, or read while the sound was switched to another output.
     */
    private static boolean pay(AudioManager audio, boolean call) {
        int output = CallAudioRoute.output(audio, call), stream = call ? CallAudioRouteRule.callStream(output) : AudioManager.STREAM_MUSIC;
        String key = CallAudioRouteRule.Levels.key(stream, output);
        if (!levels.owes(key)) return false;
        boolean muted = audio.isStreamMute(stream);
        int now = audio.getStreamVolume(stream);
        if (CallAudioRoute.output(audio, call) != output) return true; // `now` may be the next output's
        int back = muted ? levels.muted(key) : levels.back(key, now);
        if (back >= 0) levels.seen(key, write(audio, stream, now, back, false));
        return levels.owes(key);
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
