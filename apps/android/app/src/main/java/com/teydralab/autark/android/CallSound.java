// Owns: whether a running call can be heard on this phone (task 2.1.152: the agent's voice went silent in a long call, and nothing
// said why). While a call's voice is live (start … stop, from KeepAlive's call hold) it holds the audio focus and looks every LOOK_MS at
// what decides about the sound: focus, mode, route, call and media volume, and as what the sounds of the moment play. Each change goes to the
// page as {t:'call.sound', why, focus, mode, route, call, media, playing, owner, routes, echo, view}, which hands it to the PC's log –
// states and numbers, no content. `owner` is who has the call's sound: Telecom (a call answered from a ring) holds focus, mode and route
// itself and refuses this app's own focus request, so none is made then and the focus says "system" (2.1.193: it read "lost" before).
// `echo` and `view` – the phone has an echo canceller, the web view's version – decide whether the voice plays as a call's sound or as media.
// It takes the sound back (mend: focus, then CallAudioRoute's mode and route) when the person returns to the app, when Android gives
// the focus back, and when the page asks ({t:'call.sound', why}: its voice connected, or its playback stands still). By itself it only
// restores a call mode that nobody has, SELF_MENDS times: while another app has the sound it waits, so two apps never pull at it in turn.
// connected() is KeepAlive's word that the page's voice is up, of every kind (a voice the page connects itself, one over the PC, the
// chat's own voice conversation); from then on what plays as media is the agent (CallLoudness).
// Never: changes a volume (CallLoudness), or routes by itself (CallAudioRoute). Main thread only.
package com.teydralab.autark.android;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.audiofx.AcousticEchoCanceler;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

final class CallSound {
    private CallSound() {}

    private static final long LOOK_MS = 5_000;
    private static final int SELF_MENDS = 3;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final Runnable LOOK = CallSound::look;

    /** Set while a call's voice is live. */
    private static Context app;
    private static AudioFocusRequest focus;
    /** What Android last said about the focus: above 0 it is ours, below it another app has it. */
    private static int focused;
    private static int selfMends;
    private static String last;
    /** What the phone brings for the voice, asked once per call: an echo canceller, the web view's version. */
    private static String echo, view;
    private static Consumer<JSONObject> page;

    /** `to` gets each change from here (NativePort, a new page); the running call's state goes to it at the next look. */
    static void listen(Consumer<JSONObject> to) { page = to; last = null; }

    static void unlisten(Consumer<JSONObject> to) { if (page == to) page = null; }

    /** A call's voice went live: other sound pauses. */
    static void start(Context context) {
        stop();
        app = context.getApplicationContext();
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setOnAudioFocusChangeListener(CallSound::focused, MAIN).build();
        selfMends = 0;
        last = null;
        echo = echoCanceller();
        view = webView();
        take();
        MAIN.post(LOOK);
    }

    /** The call's voice went: other sound plays again. */
    static void stop() {
        MAIN.removeCallbacks(LOOK);
        AudioManager audio = audio();
        if (audio != null && focus != null) audio.abandonAudioFocusRequest(focus);
        focus = null;
        app = null;
    }

    /** The page's voice is up; nothing without a call here, and nothing more when it was said before. */
    static void connected() { if (app != null) CallLoudness.connected(!"no".equals(echo)); }

    /** The call's sound is this app's again: the person returned, or the page `asked`, which gets an answer even when nothing changed. */
    static void mend(String why, boolean asked) {
        if (app == null) return;
        selfMends = 0;
        if (focused <= 0) take();
        CallAudioRoute.mend(app);
        say(why, asked);
    }

    private static AudioManager audio() { return app == null ? null : app.getSystemService(AudioManager.class); }

    /** Telecom has this call and with it the phone's sound: it holds the focus, and a request of this app's own would be refused. */
    private static boolean telecom() { return CallConnectionService.accepted() != null; }

    private static void take() {
        AudioManager audio = audio();
        if (audio == null) return;
        if (telecom()) { focused = 0; return; }
        focused = audio.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED ? AudioManager.AUDIOFOCUS_GAIN : AudioManager.AUDIOFOCUS_LOSS;
    }

    private static void focused(int change) {
        if (app == null) return;
        focused = change;
        if (change > 0) CallAudioRoute.mend(app);
        say("focus", false);
    }

    private static void look() {
        AudioManager audio = audio();
        if (audio == null) return;
        boolean lost = audio.getMode() == AudioManager.MODE_NORMAL && selfMends < SELF_MENDS;
        if (lost) say("mode", false); // as it was found
        if (lost) { selfMends++; CallAudioRoute.mend(app); }
        CallLoudness.look();
        say(last == null ? "start" : "look", false);
        MAIN.postDelayed(LOOK, LOOK_MS);
    }

    /** Tells the page how the sound stands, when that changed or it `asked`. */
    private static void say(String why, boolean asked) {
        AudioManager audio = audio();
        if (audio == null || page == null) return;
        try {
            JSONObject state = new JSONObject()
                    .put("focus", telecom() ? "system" : focused > 0 ? "held" : focused == AudioManager.AUDIOFOCUS_LOSS ? "lost" : "paused")
                    .put("mode", CallAudioRouteRule.modeName(audio.getMode()))
                    .put("route", CallAudioRoute.route(app))
                    .put("call", level(audio, CallAudioRouteRule.callStream(CallAudioRoute.output(audio, true))))
                    .put("media", level(audio, AudioManager.STREAM_MUSIC))
                    .put("playing", CallAudioRouteRule.playing(CallLoudness.usages(audio)))
                    .put("owner", telecom() ? "telecom" : "app")
                    .put("routes", CallAudioRoute.routes(app))
                    .put("echo", echo)
                    .put("view", view);
            if (!asked && state.toString().equals(last)) return;
            last = state.toString();
            page.accept(state.put("t", "call.sound").put("why", why));
        } catch (JSONException | RuntimeException ignored) { /* the audio service went: the next look says it */ }
    }

    private static String echoCanceller() {
        try { return AcousticEchoCanceler.isAvailable() ? "yes" : "no"; }
        catch (RuntimeException unknown) { return ""; }
    }

    private static String webView() {
        try {
            PackageInfo one = WebView.getCurrentWebViewPackage();
            return one == null || one.versionName == null ? "" : one.versionName;
        } catch (RuntimeException unknown) { return ""; }
    }

    private static String level(AudioManager audio, int stream) { return audio.getStreamVolume(stream) + "/" + audio.getStreamMaxVolume(stream); }
}
