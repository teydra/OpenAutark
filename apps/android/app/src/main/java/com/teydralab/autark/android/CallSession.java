// Owns: the one call this phone accepted from a ring (calls rebuild P3, DESIGN §5.7; owner 07.12.2026: Accept opens the
// call with audio running in one tap). From the Accept tap (MainActivity.arrive, the notice's or Telecom's) until the page's
// voice ends: the ring's notice goes, the Telecom connection (when there is one) turns active, KeepAlive runs as a phone call with
// the microphone (type phoneCall|microphone), and the WebView may take the microphone for the page that answers (active(): the page
// that opened by the Accept's route; PhoneChrome grants RECORD_AUDIO only with the Android permission, MainActivity asks for it
// at the tap when it is missing). The page's 'voice.live' {on} ends it: on → the page took the call, off → it is over. A page that
// never starts its voice within START_MS ends the session by itself (no phone-call service left running for a call that did not
// start). Main thread only.
// Never: starts the page's audio (the page does, inside the tap's own start), declines by itself, or outlives the page's voice.
package com.teydralab.autark.android;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

final class CallSession {
    private CallSession() {}

    /** The intent extra of the Accept tap: the accepted ring's id. */
    static final String EXTRA_ACCEPT = "callAccept";
    /** The page has this long after the tap to start its voice; later the session ends. */
    static final long START_MS = 30_000;
    private static final String TAG = "AutarkCall";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static String callId;
    private static boolean pageLive;
    private static Runnable watchdog;

    /** The Accept tap of ring `id` reached the app. */
    static void accepted(Context context, String id) {
        Context app = context.getApplicationContext();
        if (callId != null && !callId.equals(id)) end(app); // a second ring accepted: the first one is over
        callId = id;
        pageLive = false;
        Log.i(TAG, "accepted " + id);
        CallNotice.cancel(app, id);
        CallConnectionService.answered(id);
        KeepAlive.nativeCall(app, true);
        if (watchdog != null) MAIN.removeCallbacks(watchdog);
        watchdog = () -> { if (!pageLive) { Log.i(TAG, "the page did not start its voice: session ends"); end(app); } };
        MAIN.postDelayed(watchdog, START_MS);
    }

    /** True from the Accept tap until the call's end: the page that answers is the call's. */
    static boolean active() { return callId != null; }

    /** The accepted ring's id, or null. */
    static String callId() { return callId; }

    /** The page's voice went live (the call started) or ended (the call is over). */
    static void pageVoice(Context context, boolean on) {
        if (callId == null) return;
        if (on) { pageLive = true; return; }
        if (pageLive) end(context);
    }

    /** The call is over (the page's voice ended, Telecom disconnected it, or it never started). */
    static void end(Context context) {
        String ended = callId;
        if (ended == null) return;
        Context app = context.getApplicationContext();
        callId = null;
        pageLive = false;
        if (watchdog != null) MAIN.removeCallbacks(watchdog);
        watchdog = null;
        Log.i(TAG, "ended " + ended);
        KeepAlive.nativeCall(app, false);
        CallConnectionService.ended(ended);
        CallAudioRoute.reset(app);
        MainActivity.incomingChanged(); // a call the page never took is the page's to show again
    }
}
