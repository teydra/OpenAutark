// Owns: one ring as Android's Telecom sees it (calls rebuild P3, DESIGN §5.7): a self-managed incoming Connection made by
// CallConnectionService. Telecom asks it to show the call (onShowIncomingCallUi → the CallStyle notice, CallNotice.post), and
// tells it what the person did elsewhere: an answer from a headset button or a watch (onAnswer → the same Accept as the notice's:
// the app opens on the call), a reject (onReject → calls.decline), a hang-up from the system's own call controls (onDisconnect →
// the page ends its voice, CallSession ends). The connection turns active when CallSession says the Accept reached the app, and
// ends (setDisconnected, destroy) with the ring or the call; audio is the page's (the WebView), Telecom only knows the call is on
// – setAudioModeIsVoip(true). Main thread only.
// Never: answers or rejects by itself, or touches the page's audio.
package com.teydralab.autark.android;

import android.content.Context;
import android.net.Uri;
import android.telecom.Connection;
import android.telecom.DisconnectCause;
import android.telecom.TelecomManager;
import android.util.Log;

final class AutarkConnection extends Connection {
    private static final String TAG = "AutarkCall";
    private static final android.os.Handler MAIN = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Context app;
    private final CallNotice.Incoming incoming;
    private boolean accepted;
    /** The ring's own end: a ring nobody answers ends here at its time even when the PC's end signal never arrives (like a phone: about 45 s, the PC's RING_MS). */
    private final Runnable expire = this::expireNow;

    private void expireNow() {
        if (accepted) return;
        Log.i(TAG, "ring over, not answered " + incoming.ring.callId);
        CallNotice.cancel(app, incoming.ring.callId);
        CallConnectionService.cancel(incoming.ring.callId);
    }

    AutarkConnection(Context app, CallNotice.Incoming incoming) {
        this.app = app;
        this.incoming = incoming;
        setConnectionProperties(PROPERTY_SELF_MANAGED);
        setAudioModeIsVoip(true);
        setAddress(Uri.fromParts("autark", incoming.ring.callId, null), TelecomManager.PRESENTATION_ALLOWED);
        setCallerDisplayName(incoming.title, TelecomManager.PRESENTATION_ALLOWED);
        setRinging();
        MAIN.postDelayed(expire, Math.max(0, CallRingPlan.left(incoming.ring, System.currentTimeMillis())));
    }

    boolean accepted() { return accepted; }

    /** CallSession: the Accept reached the app. */
    void active() {
        MAIN.removeCallbacks(expire);
        accepted = true;
        setActive();
    }

    void finish(int cause) {
        MAIN.removeCallbacks(expire);
        setDisconnected(new DisconnectCause(cause));
        destroy();
    }

    @Override public void onShowIncomingCallUi() { CallNotice.post(app, incoming); }

    /** Telecom's own answer (a headset's button, a watch): the app opens on the call as the notice's Accept would. */
    @Override public void onAnswer() {
        Log.i(TAG, "Telecom answer " + incoming.ring.callId);
        if (!CallNotice.acceptNow(app, incoming)) return; // Android would not open the app from here: the notice's Accept stays
    }

    @Override public void onAnswer(int videoState) { onAnswer(); }

    @Override public void onReject() {
        Log.i(TAG, "Telecom reject " + incoming.ring.callId);
        if (!CallNotice.decline(app, incoming.ring.callId)) finish(DisconnectCause.REJECTED); // no link: the ring is over here, the PC's ring times out
    }

    @Override public void onReject(String replyMessage) { onReject(); }

    /** A hang-up from the system's call controls: the page ends its voice, and the session with it. */
    @Override public void onDisconnect() {
        Log.i(TAG, "Telecom disconnect " + incoming.ring.callId + " accepted=" + accepted);
        if (accepted) {
            MainActivity page = MainActivity.shown();
            if (page != null) page.voiceStop();
            CallSession.end(app); // ends this connection too
        } else {
            CallNotice.cancel(app, incoming.ring.callId);
            CallConnectionService.cancel(incoming.ring.callId);
        }
    }

    @Override public void onAbort() { onDisconnect(); }
}
