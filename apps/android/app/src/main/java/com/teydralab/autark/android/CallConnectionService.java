// Owns: Android's call machinery for an agent's ring (calls rebuild P3, DESIGN §5.7; Stanislaus 07.12.2026: "a real incoming
// call"). A self-managed ConnectionService with one PhoneAccount ("Autark", CAPABILITY_SELF_MANAGED, MANAGE_OWN_CALLS): a sound ring
// on a phone without a cellular call is handed to Telecom (addNewIncomingCall), Telecom creates an AutarkConnection and asks it
// to show the call's UI (the CallStyle notice, CallNotice.post), and while the call is active Telecom knows the app is in a call:
// the audio focus, the foreground-service rights of KeepAlive (type phoneCall) and a Bluetooth headset's answer button. Everything
// Telecom refuses – no permission, an account that is off, an incoming call not permitted (a cellular call runs), a service
// that never answers – falls back to the notice alone (CallNotice.post, display-only when Telecom refused, never sound over a
// call). The ring's end from the PC (until 0), the app coming on screen and a decline end the connection; an ACCEPTED connection
// is never ended by those (only CallSession.end, when the page's voice is over). Main thread only.
// Never: rings or answers by itself, keeps a connection after its ring or call is over, or decides loudness (CallRingPlan).
package com.teydralab.autark.android;

import android.content.ComponentName;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.telecom.Connection;
import android.telecom.ConnectionRequest;
import android.telecom.ConnectionService;
import android.telecom.DisconnectCause;
import android.telecom.PhoneAccount;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;
import android.util.Log;
import java.util.HashMap;
import java.util.Map;

public final class CallConnectionService extends ConnectionService {
    private static final String TAG = "AutarkCall";
    private static final String ACCOUNT_ID = "autark-calls";
    private static final String EXTRA_CALL = "autarkCallId";
    /** Telecom has this long to create the connection; after it the notice rings alone. */
    private static final long CREATE_MS = 3_000;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    /** Rings handed to Telecom, whose connection is not there yet. */
    private static final Map<String, CallNotice.Incoming> PENDING = new HashMap<>();
    private static final Map<String, AutarkConnection> CONNECTIONS = new HashMap<>();

    private static PhoneAccountHandle handle(Context app) {
        return new PhoneAccountHandle(new ComponentName(app, CallConnectionService.class), ACCOUNT_ID);
    }

    /** Registers the account (idempotent) and says whether Telecom takes an incoming call from it now. */
    static boolean permitted(Context app) {
        try {
            TelecomManager telecom = app.getSystemService(TelecomManager.class);
            if (telecom == null) return false;
            PhoneAccountHandle handle = handle(app);
            // registering again only replaces the account; getPhoneAccount would ask for READ_PHONE_NUMBERS (found on the emulator, 07.12.2026)
            telecom.registerPhoneAccount(PhoneAccount.builder(handle, "Autark").setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
                    .addSupportedUriScheme("autark").build());
            return Build.VERSION.SDK_INT < 28 || telecom.isIncomingCallPermitted(handle);
        } catch (RuntimeException refused) { // no MANAGE_OWN_CALLS, a managed profile, a phone without Telecom
            Log.w(TAG, "Telecom not usable: " + refused.getMessage());
            return false;
        }
    }

    /** Hands the ring to Telecom; false when it cannot (the caller posts the notice itself). The notice comes from the connection's UI call. */
    static boolean ring(Context app, CallNotice.Incoming incoming) {
        try {
            TelecomManager telecom = app.getSystemService(TelecomManager.class);
            if (telecom == null) return false;
            String id = incoming.ring.callId;
            PENDING.put(id, incoming);
            Bundle extras = new Bundle();
            extras.putString(EXTRA_CALL, id);
            Bundle wrap = new Bundle();
            wrap.putBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS, extras);
            wrap.putParcelable(TelecomManager.EXTRA_INCOMING_CALL_ADDRESS, Uri.fromParts("autark", id, null));
            telecom.addNewIncomingCall(handle(app), wrap);
            MAIN.postDelayed(() -> { // Telecom never made the connection: the notice rings alone
                CallNotice.Incoming waiting = PENDING.remove(id);
                if (waiting != null) { Log.w(TAG, "Telecom made no connection: the notice rings alone"); CallNotice.post(app, waiting); }
            }, CREATE_MS);
            return true;
        } catch (RuntimeException refused) {
            PENDING.remove(incoming.ring.callId);
            Log.w(TAG, "Telecom refused the ring: " + refused.getMessage());
            return false;
        }
    }

    /** This ring is already with Telecom or showing (the PC may send the event twice). */
    static boolean ringing(String callId) { return PENDING.containsKey(callId) || CONNECTIONS.containsKey(callId); }

    /** The call was accepted (CallSession): its connection turns active. */
    static void answered(String callId) {
        AutarkConnection connection = CONNECTIONS.get(callId);
        if (connection != null) connection.active();
    }

    /** The call is over (CallSession.end): its connection ends, accepted or not. */
    static void ended(String callId) {
        PENDING.remove(callId);
        AutarkConnection connection = CONNECTIONS.remove(callId);
        if (connection != null) connection.finish(DisconnectCause.LOCAL);
    }

    /** The PC ended the ring (answered, declined or missed anywhere): a ringing connection goes; an accepted one stays. */
    static void cancel(String callId) {
        PENDING.remove(callId);
        AutarkConnection connection = CONNECTIONS.get(callId);
        if (connection != null && !connection.accepted()) { CONNECTIONS.remove(callId); connection.finish(DisconnectCause.CANCELED); }
    }

    /** This phone declined the ring. */
    static void declined(String callId) {
        PENDING.remove(callId);
        AutarkConnection connection = CONNECTIONS.remove(callId);
        if (connection != null && !connection.accepted()) connection.finish(DisconnectCause.REJECTED);
    }

    /** The app came on screen: its page shows the ringing call itself, so the rings Telecom holds go (a call that was accepted stays). */
    static void dropRinging() {
        for (String id : new java.util.ArrayList<>(CONNECTIONS.keySet())) cancel(id);
        PENDING.clear();
    }

    @Override public Connection onCreateIncomingConnection(PhoneAccountHandle account, ConnectionRequest request) {
        String id = callId(request);
        CallNotice.Incoming incoming = id == null ? null : PENDING.remove(id);
        if (incoming == null) return Connection.createFailedConnection(new DisconnectCause(DisconnectCause.ERROR));
        AutarkConnection connection = new AutarkConnection(getApplicationContext(), incoming);
        CONNECTIONS.put(id, connection);
        return connection;
    }

    /** Telecom would not take the call (a cellular call runs, the account is off): the notice shows on the display only – never a ring over a call. */
    @Override public void onCreateIncomingConnectionFailed(PhoneAccountHandle account, ConnectionRequest request) {
        String id = callId(request);
        CallNotice.Incoming incoming = id == null ? null : PENDING.remove(id);
        if (incoming == null) return;
        Log.w(TAG, "Telecom refused the incoming call: the notice shows on the display only");
        Context app = getApplicationContext();
        CallRingPlan.Ring quiet = incoming.ring.display();
        CallNotice.post(app, new CallNotice.Incoming(quiet, CallRingPlan.plan(quiet, CallNotice.phone(app)), incoming.title, incoming.why, incoming.chatRoute, incoming.acceptRoute));
    }

    private static String callId(ConnectionRequest request) {
        Bundle extras = request == null ? null : request.getExtras();
        if (extras == null) return null;
        String id = extras.getString(EXTRA_CALL);
        Bundle nested = extras.getBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS);
        return id != null ? id : nested == null ? null : nested.getString(EXTRA_CALL);
    }
}
