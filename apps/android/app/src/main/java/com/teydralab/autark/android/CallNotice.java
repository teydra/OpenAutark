// Owns: an agent's ring on this phone (KI-Runde 17.11.2026: a WebView has no web push, so a ring never reached the app; calls
// rebuild P3 07.12.2026: a real incoming call, Accept opens the call with audio in one tap).
// The PC's 'notify' of kind 'call' ({title, body, conversationId, call: {id, until, alert?, devices?, with?}}, calls/ring.ts) is
// read by CallRingPlan (pure, host-tested): whether this phone rings at all (`devices`), how loud (`alert`: 'sound' – absent, an
// older PC – or 'display'), and which way – a sound ring on a phone without a cellular call goes through Android's own call
// machinery (CallConnectionService: a self-managed Telecom connection), everything else is this notice alone. The notice is
// Notification.CallStyle.forIncomingCall on Android 12+ (Accept / Decline by Android's own call look; before 12 a plain notice with
// the two actions): on the channel "Calls" with the phone's ring tone, repeating until touched, and – on a locked phone, when the
// app may – a full-screen call screen (CallScreen); or on the channel "Calls – quiet" (no sound, no vibration, a heads-up
// notice) for a display-only ring. It is gone when the ring's time is over: the PC sends the same event once more with the time
// up when the ring ends anywhere – answered, declined or missed on another device. Accept opens MainActivity on the call's chat
// with the route #/chat/<id>?answer=<call>&autoAudio=1 and the extra callAccept (CallSession): the page answers that ring and
// starts its audio in that one start; Decline is calls.decline over the app's own socket (phoneuse/UseLink) and takes the
// notice with it only once that went out. Opening the app clears the notice (AppNotices.clear). Nothing while the app is on
// screen: the page shows its own call notice and ring tone then. Every ring notice's header line says "AI voice
// (machine-generated)" (CallVoiceNote, Konrad 27.11.2026), and "With: Paula" when other agents ring along.
// Never: answers or declines by itself, or rings past the ring's time.
package com.teydralab.autark.android;

import com.teydralab.autark.android.phoneuse.UiLang;
import com.teydralab.autark.android.phoneuse.UseLink;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioManager;
import android.os.Build;
import android.os.PowerManager;
import android.util.Log;
import com.teydralab.autark.android.relay.Json;
import java.util.Map;

public final class CallNotice extends BroadcastReceiver {
    private static final String TAG = "AutarkCall";
    private static final int ID = 4130;
    private static final String CALL_ID = "callId";

    /** One ring as the notice shows it: the plan's decision and the words of the 'notify' event. */
    static final class Incoming {
        final CallRingPlan.Ring ring;
        final CallRingPlan.Plan plan;
        final String title, why, chatRoute, acceptRoute;

        Incoming(CallRingPlan.Ring ring, CallRingPlan.Plan plan, String title, String why, String chatRoute, String acceptRoute) {
            this.ring = ring; this.plan = plan; this.title = title; this.why = why; this.chatRoute = chatRoute; this.acceptRoute = acceptRoute;
        }
    }

    /** One 'notify' event of kind 'call' from the PC. */
    static void show(Context context, Map<String, Object> data) {
        Object call = data.get("call");
        if (!(call instanceof Map) || AppNotices.onScreen()) return;
        @SuppressWarnings("unchecked") Map<String, Object> raw = (Map<String, Object>) call;
        Context app = context.getApplicationContext();
        UseLink link = UseLink.linked();
        CallRingPlan.Ring ring = CallRingPlan.parse(raw, link == null ? null : link.deviceId());
        String conversation = Json.str(data, "conversationId");
        String chatRoute = PhoneRoutes.chat(conversation);
        if (ring == null || chatRoute == null) return;
        long left = CallRingPlan.left(ring, System.currentTimeMillis());
        if (left <= 0 || !ring.forThisPhone) { cancel(app, ring.callId); CallConnectionService.cancel(ring.callId); return; } // the ring is over (answered, declined or missed on a PC), or not for this phone: the notice goes
        if (CallConnectionService.ringing(ring.callId)) return; // the same ring again: it rings already
        String acceptRoute = CallRingPlan.acceptRoute(conversation, ring.callId);
        CallRingPlan.Plan plan = CallRingPlan.plan(ring, phone(app));
        String title = Json.str(data, "title");
        String why = Json.str(data, "body");
        boolean german = UiLang.german(app);
        Incoming incoming = new Incoming(ring, plan, title == null || title.isEmpty() ? (german ? "Anruf" : "Call") : title, why == null ? "" : why, chatRoute, acceptRoute);
        Log.i(TAG, "ring " + ring.callId + " alert=" + ring.alert + " channel=" + plan.channel + " telecom=" + plan.telecom + " fullScreen=" + plan.fullScreen + " callStyle=" + plan.callStyle);
        if (plan.telecom && CallConnectionService.ring(app, incoming)) return; // Telecom's onShowIncomingCallUi posts the notice
        post(app, plan.telecom ? new Incoming(ring.display(), CallRingPlan.plan(ring.display(), phone(app)), incoming.title, incoming.why, chatRoute, acceptRoute) : incoming);
    }

    /** What the phone says of itself now: the plan's input. */
    static CallRingPlan.Phone phone(Context app) {
        AudioManager audio = app.getSystemService(AudioManager.class);
        int mode = audio == null ? AudioManager.MODE_NORMAL : audio.getMode();
        boolean cellular = mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_RINGTONE || mode == AudioManager.MODE_CALL_SCREENING;
        KeyguardManager keys = app.getSystemService(KeyguardManager.class);
        PowerManager power = app.getSystemService(PowerManager.class);
        boolean locked = (keys != null && keys.isKeyguardLocked()) || (power != null && !power.isInteractive());
        NotificationManager manager = app.getSystemService(NotificationManager.class);
        boolean fullScreen = Build.VERSION.SDK_INT < 34 || (manager != null && manager.canUseFullScreenIntent());
        boolean silent = audio != null && audio.getRingerMode() == AudioManager.RINGER_MODE_SILENT;
        return new CallRingPlan.Phone(Build.VERSION.SDK_INT, cellular, locked, CallConnectionService.permitted(app), fullScreen, silent);
    }

    /** Posts (or replaces) the ring's notice – the plan's channel, CallStyle where Android has it, full screen where the plan says. */
    static void post(Context app, Incoming in) {
        NotificationManager manager = app.getSystemService(NotificationManager.class);
        if (manager == null) return;
        long left = CallRingPlan.left(in.ring, System.currentTimeMillis());
        if (left <= 0) return;
        boolean german = UiLang.german(app);
        manager.deleteNotificationChannel(CallRingPlan.CHANNEL_LEGACY); // its system ring tone and vibration cannot change: CallRinger rings now
        manager.createNotificationChannel(channel(in.plan.sound, german));
        String callId = in.ring.callId;
        PendingIntent open = PendingIntent.getActivity(app, callId.hashCode(), new Intent(app, MainActivity.class).putExtra(PhoneRoutes.EXTRA, in.chatRoute).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent accept = PendingIntent.getActivity(app, callId.hashCode() + 1, acceptIntent(app, in), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent decline = PendingIntent.getBroadcast(app, callId.hashCode(), new Intent(app, CallNotice.class).putExtra(CALL_ID, callId), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        try {
            notify(manager, callId, build(app, in, left, german, open, accept, decline, in.plan.callStyle));
            CallRinger.start(app, callId, in.plan, left); // the tone and vibration of a sound ring, as the agent chose
        } catch (RuntimeException styleRefused) {
            Log.w(TAG, "CallStyle not taken (" + styleRefused.getMessage() + "): the plain call notice");
            try { notify(manager, callId, build(app, in, left, german, open, accept, decline, false)); CallRinger.start(app, callId, in.plan, left); }
            catch (RuntimeException error) { /* notifications not allowed: the page rings when opened */ }
        }
    }

    private static void notify(NotificationManager manager, String callId, Notification notice) {
        manager.notify(callId, ID, notice);
    }

    /** The Accept: the app opens on `route` (the call's chat answering this ring) and tells CallSession the ring was accepted. */
    static Intent acceptIntent(Context app, String route, String callId) {
        return new Intent(app, MainActivity.class).putExtra(PhoneRoutes.EXTRA, route)
                .putExtra(CallSession.EXTRA_ACCEPT, callId).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    private static Intent acceptIntent(Context app, Incoming in) {
        return acceptIntent(app, in.acceptRoute == null ? in.chatRoute : in.acceptRoute, in.ring.callId);
    }

    /** The Accept the way a tap does it, for Telecom's own answer (a headset button, a watch): the app opens on the call. */
    static boolean acceptNow(Context app, Incoming in) {
        try { app.startActivity(acceptIntent(app, in)); return true; }
        catch (RuntimeException refused) { Log.w(TAG, "Accept could not open the app from here: the notice stays"); return false; }
    }

    private static Notification build(Context app, Incoming in, long left, boolean german, PendingIntent open, PendingIntent accept, PendingIntent decline, boolean callStyle) {
        Notification.Builder builder = AppNotices.branded(new Notification.Builder(app, in.plan.channel));
        String withLine = CallRingPlan.withLine(in.ring.with, german);
        // Konrad 27.11.2026: the call's voice is machine-generated, said in the notice's header line – on every ring, with who rings along
        builder.setContentTitle(in.title).setContentText(in.why).setSubText(withLine == null ? CallVoiceNote.TEXT : CallVoiceNote.TEXT + " · " + withLine)
                .setCategory(Notification.CATEGORY_CALL).setOngoing(true).setShowWhen(true).setTimeoutAfter(left)
                .setContentIntent(open).setAutoCancel(true);
        if (in.plan.fullScreen) builder.setFullScreenIntent(CallScreen.pending(app, in, german), true);
        if (callStyle && Build.VERSION.SDK_INT >= 31) {
            builder.setStyle(Notification.CallStyle.forIncomingCall(new Person.Builder().setName(in.title).setImportant(true).build(), decline, accept));
        } else {
            builder.addAction(new Notification.Action.Builder(null, german ? "Annehmen" : "Accept", accept).build())
                    .addAction(new Notification.Action.Builder(null, german ? "Ablehnen" : "Decline", decline).build());
        }
        return builder.build();
    }

    /** "Calls": the ring tone and vibration; "Calls – quiet": a heads-up notice, nothing to hear or feel. */
    private static NotificationChannel channel(boolean sound, boolean german) {
        NotificationChannel channel = new NotificationChannel(sound ? CallRingPlan.CHANNEL_SOUND : CallRingPlan.CHANNEL_QUIET,
                sound ? (german ? "Anrufe" : "Calls") : (german ? "Anrufe – leise" : "Calls – quiet"), NotificationManager.IMPORTANCE_HIGH);
        if (sound) {
            // the tone and the vibration come from CallRinger (the agent's volume and vibrate choice change per call; a channel's cannot)
            channel.setSound(null, null);
            channel.enableVibration(false);
        } else {
            channel.setSound(null, null);
            channel.enableVibration(false);
            channel.setShowBadge(false);
        }
        return channel;
    }

    /** The ring's notice goes (the ring is over, accepted or declined), and the full-screen call screen with it. */
    static void cancel(Context context, String callId) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null) manager.cancel(callId, ID);
        CallRinger.stop(callId);
        CallScreen.close(callId);
    }

    /** A pending incoming ring must not be interrupted by a silent update. */
    static boolean ringing(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return true;
        for (android.service.notification.StatusBarNotification shown : manager.getActiveNotifications()) {
            if (shown.getId() == ID) return true;
        }
        return false;
    }

    /** The app came on screen: the page shows the ringing call itself (a ring the person did not accept ends here; an accepted one goes on). */
    static void clear(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        for (android.service.notification.StatusBarNotification shown : manager.getActiveNotifications()) {
            if (shown.getId() == ID) manager.cancel(shown.getTag(), ID);
        }
        CallConnectionService.dropRinging();
        CallRinger.stopAll();
        CallScreen.close(null);
    }

    /**
     * calls.decline for this call, and the notice goes once the decline is handed to a link with a socket (p22: not
     * proof it arrived – a socket that ends before the line goes out, or a step still running ahead of it, can drop or delay it).
     * False when there was no link: the ring goes on, and Accept opens the app where the page declines.
     */
    static boolean decline(Context context, String callId) {
        boolean sent = UseLink.call("calls.decline", Json.map(CALL_ID, callId));
        Log.i(TAG, "decline " + callId + " sent=" + sent);
        if (!sent) return false;
        cancel(context, callId);
        CallConnectionService.declined(callId);
        return true;
    }

    @Override public void onReceive(Context context, Intent intent) {
        String callId = intent.getStringExtra(CALL_ID);
        if (callId != null) decline(context.getApplicationContext(), callId);
    }
}
