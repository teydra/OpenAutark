// Owns: one ring as Android's Telecom sees it (calls rebuild P3, DESIGN §5.7): a self-managed incoming Connection made by
// CallConnectionService. Telecom asks it to show the call (onShowIncomingCallUi → the CallStyle notice, CallNotice.post), and
// tells it what the person did elsewhere: an answer from a headset button or a watch (onAnswer → the same Accept as the notice's:
// the app opens on the call), a reject (onReject → calls.decline), a hang-up from the system's own call controls (onDisconnect →
// the page ends its voice, CallSession ends). The connection turns active when CallSession says the Accept reached the app, and
// ends (setDisconnected, destroy) with the ring or the call. The sound itself is the page's (the WebView, setAudioModeIsVoip(true)),
// but while the call is active Telecom owns the phone's sound mode, the audio focus and the route (2.1.195): route() asks it for one,
// and what it answers goes to CallAudioRoute.telecom. Main thread only.
// Never: answers or rejects by itself, or decides about the route (CallAudioRoute).
package com.teydralab.autark.android;

import android.content.Context;
import android.net.Uri;
import android.telecom.CallAudioState;
import android.telecom.Connection;
import android.telecom.DisconnectCause;
import android.telecom.TelecomManager;
import android.util.Log;

final class AutarkConnection extends Connection {
    private static final String TAG = "AutarkCall";
    private final Context app;
    private final CallNotice.Incoming incoming;
    private boolean accepted;
    AutarkConnection(Context app, CallNotice.Incoming incoming) {
        this.app = app;
        this.incoming = incoming;
        setConnectionProperties(PROPERTY_SELF_MANAGED);
        setAudioModeIsVoip(true);
        setAddress(Uri.fromParts("autark", incoming.ring.callId, null), TelecomManager.PRESENTATION_ALLOWED);
        setCallerDisplayName(incoming.caller.name, TelecomManager.PRESENTATION_ALLOWED);
        setRinging();
    }

    boolean accepted() { return accepted; }

    /** CallSession: the Accept reached the app. */
    void active() {
        accepted = true;
        setActive();
    }

    /** CallAudioRoute: the call's sound goes to `route` (CallAudioRouteRule's word); Telecom does it a moment later and says so below. */
    @SuppressWarnings("deprecation")
    void route(String route) {
        CallAudioState state = getCallAudioState();
        setAudioRoute(CallAudioRouteRule.toTelecom(route, state == null ? 0 : state.getSupportedRouteMask()));
    }

    @SuppressWarnings("deprecation")
    @Override public void onCallAudioStateChanged(CallAudioState state) {
        if (accepted && state != null) CallAudioRoute.telecom(app, state.getRoute());
    }

    void finish(int cause) {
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
        String id = incoming.ring.callId;
        // ends this connection at once; the ring itself stays until the PC answered (CallNotice.decline)
        if (!accepted && CallNotice.active(id) == incoming) CallNotice.decline(app, id);
    }

    @Override public void onReject(String replyMessage) { onReject(); }

    /** A hang-up from the system's call controls: the page ends its voice, and the session with it. */
    @Override public void onDisconnect() {
        Log.i(TAG, "Telecom disconnect " + incoming.ring.callId + " accepted=" + accepted);
        if (accepted) {
            MainActivity page = MainActivity.shown();
            if (page != null) page.voiceStop();
            CallSession.end(app); // ends this connection too
        } else onReject();
    }

    @Override public void onAbort() { onDisconnect(); }
}
