// Native rings: one deadline across the in-app card, expanded call screen, Telecom and Android shade.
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
import android.graphics.Bitmap;
import android.graphics.drawable.Icon;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.Build;
import android.os.PowerManager;
import android.util.Log;
import com.teydralab.autark.android.relay.Json;
import java.util.Map;

public final class CallNotice extends BroadcastReceiver {
    private static final String TAG = "AutarkCall";
    private static final int ID = 4130;
    private static final String CALL_ID = "callId";

    private static final String CHANNEL_FOREGROUND = "calls-in-app";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final IncomingCalls<Incoming> CALLS = new IncomingCalls<>();

    static final class Incoming {
        final CallRingPlan.Ring ring;
        CallRingPlan.Plan plan;
        final CallIdentity caller;
        final String why, acceptRoute;
        Bitmap avatar;
        boolean posted, foreground;
        Runnable timeout;
        long ends;

        Incoming(CallRingPlan.Ring ring, CallRingPlan.Plan plan, CallIdentity caller, String why, String acceptRoute) {
            this.ring = ring; this.plan = plan; this.caller = caller; this.why = why; this.acceptRoute = acceptRoute;
        }

        long left() { return ends - SystemClock.elapsedRealtime(); }

        void quiet(Context app) {
            plan = CallRingPlan.plan(ring.display(), phone(app));
        }
    }

    /** The phone link delivers notices off the UI thread. Call state and Telecom live on the main thread. */
    static void show(Context context, Map<String, Object> data) {
        Context app = context.getApplicationContext();
        UseLink link = UseLink.linked();
        MAIN.post(() -> {
            if (link == UseLink.linked()) receive(app, data, link);
        });
    }

    private static void receive(Context app, Map<String, Object> data, UseLink link) {
        Object call = data.get("call");
        if (!(call instanceof Map)) return;
        @SuppressWarnings("unchecked") Map<String, Object> raw = (Map<String, Object>) call;
        CallRingPlan.Ring ring = CallRingPlan.parse(raw, link == null ? null : link.deviceId());
        if (ring == null) return;
        String id = ring.callId;
        long left = CallRingPlan.left(ring, System.currentTimeMillis());
        if (left <= 0 || !ring.forThisPhone) { end(app, id); return; }
        if (id.equals(CallSession.callId()) || CallConnectionService.ringing(id)) return;
        String acceptRoute = CallRingPlan.acceptRoute(Json.str(data, "conversationId"), id);
        if (acceptRoute == null) return;
        CallRingPlan.Plan plan = CallRingPlan.plan(ring, phone(app));
        String title = Json.str(data, "title"), why = Json.str(data, "body");
        CallIdentity caller = CallIdentity.of(raw, title == null || title.isEmpty() ? "Agent" : title);
        Incoming in = new Incoming(ring, plan, caller, why == null ? "" : why, acceptRoute);
        long now = SystemClock.elapsedRealtime();
        if (!CALLS.add(id, in, now, left)) return;
        in.ends = now + left;
        in.timeout = () -> end(app, id);
        MAIN.postDelayed(in.timeout, left);
        MainActivity.incomingChanged();
        caller.load(avatar -> MAIN.post(() -> {
            if (active(id) != in) return;
            in.avatar = avatar;
            MainActivity.incomingChanged();
            CallScreen.changed(id);
            if (in.posted) notice(app, in);
        }));
        Log.i(TAG, "ring " + id + " alert=" + ring.alert + " telecom=" + plan.telecom + " fullScreen=" + plan.fullScreen);
        if (plan.telecom && CallConnectionService.ring(app, in)) return;
        if (plan.telecom) in.quiet(app);
        post(app, in);
    }

    static Incoming active(String id) { return CALLS.get(id, SystemClock.elapsedRealtime()); }
    static Incoming latest() { return CALLS.latest(SystemClock.elapsedRealtime()); }

    private static void end(Context app, String id) {
        cancel(app, id);
        CallConnectionService.cancel(id);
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
        boolean fullScreen = CallPermission.allowed(manager);
        boolean silent = audio != null && audio.getRingerMode() == AudioManager.RINGER_MODE_SILENT;
        return new CallRingPlan.Phone(Build.VERSION.SDK_INT, cellular, locked, CallConnectionService.permitted(app), fullScreen, silent);
    }

    /** First presentation (directly or when Telecom asks us to show its incoming UI). */
    static void post(Context app, Incoming in) {
        if (active(in.ring.callId) != in || in.posted) return;
        KeyguardManager keyguard = app.getSystemService(KeyguardManager.class);
        PowerManager power = app.getSystemService(PowerManager.class);
        in.foreground = AppNotices.onScreen() && (keyguard == null || !keyguard.isKeyguardLocked())
                && (power == null || power.isInteractive());
        in.posted = true;
        notice(app, in);
        CallRinger.start(app, in.ring.callId, in.plan, in.left());
    }

    private static void notice(Context app, Incoming in) {
        NotificationManager manager = app.getSystemService(NotificationManager.class);
        long left = in.left();
        if (manager == null || left <= 0) return;
        boolean german = UiLang.german(app);
        manager.deleteNotificationChannel(CallRingPlan.CHANNEL_LEGACY);
        String channel = in.foreground ? CHANNEL_FOREGROUND : in.plan.channel;
        manager.createNotificationChannel(channel(channel, german));
        String id = in.ring.callId;
        PendingIntent open = CallScreen.pending(app, id);
        PendingIntent accept = PendingIntent.getActivity(app, id.hashCode() + 1, acceptIntent(app, in), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent decline = PendingIntent.getBroadcast(app, id.hashCode(), new Intent(app, CallNotice.class).putExtra(CALL_ID, id), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        try {
            manager.notify(id, ID, build(app, in, channel, left, german, open, accept, decline, in.plan.callStyle));
        } catch (RuntimeException styleRefused) {
            Log.w(TAG, "CallStyle not taken: trying plain ongoing notice");
            try { manager.notify(id, ID, build(app, in, channel, left, german, open, accept, decline, false)); }
            catch (RuntimeException error) { /* notifications not allowed: the in-app card still works */ }
        }
    }

    /** The Accept: the app opens on `route` (the call's chat answering this ring) and tells CallSession the ring was accepted. */
    static Intent acceptIntent(Context app, String route, String callId) {
        return new Intent(app, MainActivity.class).putExtra(PhoneRoutes.EXTRA, route)
                .putExtra(CallSession.EXTRA_ACCEPT, callId).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    static Intent acceptIntent(Context app, Incoming in) {
        return acceptIntent(app, in.acceptRoute, in.ring.callId);
    }

    /** The Accept the way a tap does it, for Telecom's own answer (a headset button, a watch): the app opens on the call. */
    static boolean acceptNow(Context app, Incoming in) {
        try { app.startActivity(acceptIntent(app, in)); return true; }
        catch (RuntimeException refused) { Log.w(TAG, "Accept could not open the app from here: the notice stays"); return false; }
    }

    private static Notification build(Context app, Incoming in, String channel, long left, boolean german,
                                      PendingIntent open, PendingIntent accept, PendingIntent decline, boolean callStyle) {
        Notification.Builder builder = AppNotices.branded(new Notification.Builder(app, channel));
        String with = CallRingPlan.withLine(in.ring.with, german);
        String voice = with == null ? CallVoiceNote.TEXT : CallVoiceNote.TEXT + " · " + with;
        String label = CallCard.label(german);
        String detail = in.caller.role.isEmpty() ? in.why : in.caller.role + (in.why.isEmpty() ? "" : " · " + in.why);
        builder.setContentTitle(label + " · " + in.caller.name).setContentText(detail).setSubText(label + " · " + voice)
                .setCategory(Notification.CATEGORY_CALL).setOngoing(true).setOnlyAlertOnce(true).setTimeoutAfter(left)
                .setContentIntent(open);
        if (!in.foreground && in.plan.fullScreen) builder.setFullScreenIntent(open, true);
        if (in.avatar != null) builder.setLargeIcon(in.avatar);
        if (callStyle && Build.VERSION.SDK_INT >= 31) {
            Person.Builder caller = new Person.Builder().setName(in.caller.name).setImportant(true).setBot(true);
            if (in.avatar != null) caller.setIcon(Icon.createWithBitmap(in.avatar));
            builder.setStyle(Notification.CallStyle.forIncomingCall(caller.build(), decline, accept));
        } else {
            builder.addAction(new Notification.Action.Builder(null, german ? "Annehmen" : "Accept", accept).build())
                    .addAction(new Notification.Action.Builder(null, german ? "Ablehnen" : "Decline", decline).build());
        }
        return builder.build();
    }

    private static NotificationChannel channel(String id, boolean german) {
        boolean foreground = CHANNEL_FOREGROUND.equals(id), sound = CallRingPlan.CHANNEL_SOUND.equals(id);
        String name = foreground ? (german ? "Anrufe in Autark" : "In-app calls")
                : sound ? (german ? "Anrufe" : "Calls") : (german ? "Anrufe – leise" : "Calls – quiet");
        NotificationChannel channel = new NotificationChannel(id, name, foreground ? NotificationManager.IMPORTANCE_LOW : NotificationManager.IMPORTANCE_HIGH);
        channel.setSound(null, null);
        channel.enableVibration(false);
        channel.setShowBadge(false);
        return channel;
    }

    /** Terminal event only: dismissing or minimising the activity is not a terminal event. */
    static void cancel(Context context, String callId) {
        Incoming in = CALLS.remove(callId);
        if (in != null) MAIN.removeCallbacks(in.timeout);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null) manager.cancel(callId, ID);
        CallRinger.stop(callId);
        CallScreen.changed(callId);
        MainActivity.incomingChanged();
    }

    /** A pending incoming ring must not be interrupted by a silent update (even with notifications blocked). */
    static boolean ringing(Context context) { return latest() != null; }

    /** Only when switching or forgetting the paired company, not when bringing the app to the front. */
    static void clear(Context context) {
        for (String id : CALLS.ids()) end(context, id);
        CallConnectionService.dropRinging();
        CallRinger.stopAll();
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
        if (active(callId) != null) decline(context.getApplicationContext(), callId);
    }
}
