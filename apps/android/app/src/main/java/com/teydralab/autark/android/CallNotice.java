// Native rings: one deadline across the in-app card, expanded call screen, Telecom and Android shade. The 'notify' event
// brings a ring; after a reconnect calls.live does (the PC's active rings), for the ones the phone missed. owned() is what
// the page must not show itself. A ring keeps its company (30.12.2026: each one rings, whichever is open): its decline, its picture
// and its end go over that company's link, and Accept opens that company. Decline silences at once and closes only when the PC answered (IncomingCalls).
package com.teydralab.autark.android;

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
import android.service.notification.StatusBarNotification;
import android.util.Log;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

public final class CallNotice extends BroadcastReceiver {
    private static final String TAG = "AutarkCall";
    private static final int ID = 4130;
    private static final String CALL_ID = "callId";

    private static final String CHANNEL_FOREGROUND = "calls-in-app";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final IncomingCalls<Incoming> CALLS = new IncomingCalls<>();
    /** Rings the PC sent to other devices, or that this phone's WebView is too old to take: nothing shows here, and the page shows nothing for them either. Each with its company. */
    private static final Map<String, String> ELSEWHERE = new LinkedHashMap<>();
    /** A decline the PC has not answered by then counts as lost (a half-dead link never says so itself). */
    private static final long DECLINE_WAIT_MS = 6_000;

    static final class Incoming {
        final CallRingPlan.Ring ring;
        CallRingPlan.Plan plan;
        final CallIdentity caller;
        final String why, acceptRoute;
        /** The company that rings, and its name when there are others on this phone (else null). */
        final String company, from;
        Bitmap avatar;
        boolean posted;
        Runnable timeout;

        Incoming(CallRingPlan.Ring ring, CallRingPlan.Plan plan, CallIdentity caller, String why, String acceptRoute, String company, String from) {
            this.ring = ring; this.plan = plan; this.caller = caller; this.why = why; this.acceptRoute = acceptRoute; this.company = company; this.from = from;
        }

        long left() { return CALLS.left(ring.callId, SystemClock.elapsedRealtime()); }

        void quiet(Context app) {
            plan = CallRingPlan.plan(ring.display(), phone(app));
        }
    }

    /** The phone link delivers notices off the UI thread. Call state and Telecom live on the main thread. */
    static void show(Context context, String company, Map<String, Object> data) {
        Context app = context.getApplicationContext();
        UseLink link = AppNotices.link(company);
        MAIN.post(() -> {
            if (link == AppNotices.link(company)) receive(app, data, link); // forgotten or paired again meanwhile: no ring of the old link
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
        if (left <= 0) { ELSEWHERE.remove(id); end(app, id); return; }
        if (!ring.forThisPhone || !WebViewScreen.takesCalls(app)) { // no usable WebView: no call can start here, so no Accept (3.1.59)
            if (!ELSEWHERE.containsKey(id)) MAIN.postDelayed(() -> ELSEWHERE.remove(id), left);
            ELSEWHERE.put(id, link == null ? null : link.company());
            end(app, id);
            return;
        }
        ELSEWHERE.remove(id);
        if (id.equals(CallSession.callId()) || CallConnectionService.ringing(id)) return;
        String acceptRoute = CallRingPlan.acceptRoute(Json.str(data, "conversationId"), id);
        if (acceptRoute == null) return;
        CallRingPlan.Plan plan = CallRingPlan.plan(ring, phone(app));
        String title = Json.str(data, "title"), why = Json.str(data, "body");
        CallIdentity caller = CallIdentity.of(raw, title == null || title.isEmpty() ? "Agent" : title);
        String company = link == null ? null : link.company();
        Incoming in = new Incoming(ring, plan, caller, why == null ? "" : why, acceptRoute, company, CompanyLink.nameBeside(app, company));
        long now = SystemClock.elapsedRealtime();
        if (!CALLS.add(id, in, now, left)) return;
        in.timeout = () -> end(app, id);
        MAIN.postDelayed(in.timeout, left);
        MainActivity.incomingChanged();
        caller.load(link, avatar -> MAIN.post(() -> {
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

    /** A company's link stands again (UseLink's attach answer, any thread): what its PC rings now is the truth for its rings. One this phone
     *  missed comes up with its own deadline, one that ended meanwhile goes, a lost decline is sent again. */
    public static void restore(Context context, UseLink link) {
        Context app = context.getApplicationContext();
        MAIN.post(() -> {
            if (!link.running()) return;
            List<String> asked = of(link.company());
            link.call("calls.live", Json.map(), new UseLink.Answer() {
                @Override public void result(Object result) {
                    MAIN.post(() -> { if (link.running()) restored(app, link, asked, CallRingPlan.live(result)); });
                }
                @Override public void error(String message) { Log.w(TAG, "calls.live: " + message); }
            });
        });
    }

    private static void restored(Context app, UseLink link, List<String> asked, CallRingPlan.Live live) {
        if (live == null) return;
        for (String id : IncomingCalls.gone(asked, live.ringing)) { ELSEWHERE.remove(id); end(app, id); }
        for (Map<String, Object> notice : live.notices) receive(app, notice, link);
        for (String id : live.ringing) if (CALLS.declineOf(id) != IncomingCalls.Decline.NONE) decline(app, id);
    }

    /** The rings of one company, those that show nothing here too. */
    private static List<String> of(String company) {
        List<String> ids = new ArrayList<>();
        for (String id : CALLS.ids()) {
            Incoming in = active(id);
            if (in == null || Objects.equals(in.company, company)) ids.add(id);
        }
        for (Map.Entry<String, String> one : ELSEWHERE.entrySet()) if (Objects.equals(one.getValue(), company)) ids.add(one.getKey());
        return ids;
    }

    /** The rings that are the app's to show (or nobody's on this phone): the page shows no card and plays no tone for them. */
    static Set<String> owned() {
        Set<String> owned = new LinkedHashSet<>(CALLS.ids());
        owned.addAll(ELSEWHERE.keySet());
        if (CallSession.callId() != null) owned.add(CallSession.callId()); // accepted here: the page is taking it over
        return owned;
    }

    static IncomingCalls.Decline declineOf(String id) { return CALLS.declineOf(id); }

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
        int ringer = audio == null ? CallRingPlan.RINGER_NORMAL : audio.getRingerMode(); // AudioManager's own numbers
        return new CallRingPlan.Phone(Build.VERSION.SDK_INT, cellular, locked, CallConnectionService.permitted(app), fullScreen, ringer);
    }

    /** First presentation (directly or when Telecom asks us to show its incoming UI). */
    static void post(Context app, Incoming in) {
        if (active(in.ring.callId) != in || in.posted) return;
        in.posted = true;
        notice(app, in);
        if (CALLS.declineOf(in.ring.callId) == IncomingCalls.Decline.NONE) CallRinger.start(app, in.ring.callId, in.plan, in.left());
    }

    /** The person is looking at the app: it (or its call screen) is in front, the phone unlocked with the screen on. */
    private static boolean inApp(Context app) {
        KeyguardManager keyguard = app.getSystemService(KeyguardManager.class);
        PowerManager power = app.getSystemService(PowerManager.class);
        return (AppNotices.onScreen() || CallScreen.onScreen()) && (keyguard == null || !keyguard.isKeyguardLocked())
                && (power == null || power.isInteractive());
    }

    /** Is this ring's notice on the quiet in-app channel right now? Read from the shade, not kept in a second place. */
    private static boolean shownInApp(NotificationManager manager, String id) {
        for (StatusBarNotification shown : manager.getActiveNotifications()) {
            if (ID == shown.getId() && id.equals(shown.getTag())) return CHANNEL_FOREGROUND.equals(shown.getNotification().getChannelId());
        }
        return false;
    }

    /** MainActivity or CallScreen left the screen (the phone locked, the person went home): a ring that came up while the app was open
     *  sits on the quiet in-app channel, so it is posted again – notice() now finds the app gone: loud channel, full-screen call screen,
     *  CallStyle. Checked a moment later, because opening the call screen from the card (or minimising it) pauses one activity before the
     *  other resumes. */
    static void appLeft(Context context) {
        Context app = context.getApplicationContext();
        MAIN.postDelayed(() -> {
            NotificationManager manager = app.getSystemService(NotificationManager.class);
            if (manager == null) return;
            for (String id : CALLS.ids()) {
                Incoming in = active(id);
                if (in == null || !CallRingPlan.backgroundNow(in.posted, shownInApp(manager, id), AppNotices.onScreen(), CallScreen.onScreen())) continue;
                manager.cancel(id, ID); // a fresh post, not an update: only a new one can bring up the full-screen call screen
                notice(app, in);
            }
        }, 400);
    }

    private static void notice(Context app, Incoming in) {
        NotificationManager manager = app.getSystemService(NotificationManager.class);
        long left = in.left();
        if (manager == null || left <= 0) return;
        boolean inApp = inApp(app); // decided at every post: the person looking at the app (unlocked, screen on) gets the quiet card, otherwise the call screen
        String channel = inApp ? CHANNEL_FOREGROUND : CallRingPlan.CHANNEL;
        for (String legacy : CallRingPlan.LEGACY_SOUND_CHANNELS) manager.deleteNotificationChannel(legacy); // an upgraded phone: the old channel's system ring would play on top of CallRinger
        manager.createNotificationChannel(channel(channel));
        String id = in.ring.callId;
        PendingIntent open = CallScreen.pending(app, id);
        PendingIntent accept = PendingIntent.getActivity(app, id.hashCode() + 1, acceptIntent(app, in), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent decline = PendingIntent.getBroadcast(app, id.hashCode(), new Intent(app, CallNotice.class).putExtra(CALL_ID, id), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        boolean fullScreen = !inApp && in.plan.fullScreen && CALLS.declineOf(id) == IncomingCalls.Decline.NONE;
        try {
            manager.notify(id, ID, build(app, in, channel, left, open, accept, decline, fullScreen, fullScreen && in.plan.callStyle));
        } catch (RuntimeException styleRefused) {
            Log.w(TAG, "CallStyle not taken: trying plain ongoing notice");
            try { manager.notify(id, ID, build(app, in, channel, left, open, accept, decline, fullScreen, false)); }
            catch (RuntimeException error) { /* notifications not allowed: the in-app card still works */ }
        }
    }

    /** The Accept: the app opens the ring's company on the call's chat (answering this ring) and tells CallSession the ring was accepted. */
    static Intent acceptIntent(Context app, Incoming in) {
        return OwnIntent.mark(app, new Intent(app, MainActivity.class).putExtra(PhoneRoutes.EXTRA, in.acceptRoute).putExtra(AppNotices.COMPANY, in.company)
                .putExtra(CallSession.EXTRA_ACCEPT, in.ring.callId).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    /** The Accept the way a tap does it, for Telecom's own answer (a headset button, a watch): the app opens on the call. */
    static boolean acceptNow(Context app, Incoming in) {
        if (active(in.ring.callId) != in) return false;
        try { app.startActivity(acceptIntent(app, in)); return true; }
        catch (RuntimeException refused) { Log.w(TAG, "Accept could not open the app from here: the notice stays"); return false; }
    }

    private static Notification build(Context app, Incoming in, String channel, long left,
                                      PendingIntent open, PendingIntent accept, PendingIntent decline, boolean fullScreen, boolean callStyle) {
        Notification.Builder builder = AppNotices.branded(new Notification.Builder(app, channel));
        String with = CallRingPlan.withLine(in.ring.with);
        String voice = with == null ? CallVoiceNote.TEXT : CallVoiceNote.TEXT + " · " + with;
        String label = CallCard.LABEL;
        IncomingCalls.Decline declining = CALLS.declineOf(in.ring.callId);
        String detail = declining != IncomingCalls.Decline.NONE ? CallCard.declineLine(declining)
                : in.caller.role.isEmpty() ? in.why : in.caller.role + (in.why.isEmpty() ? "" : " · " + in.why);
        builder.setContentTitle(label + " · " + in.caller.name).setContentText(detail).setSubText(label + " · " + voice)
                .setCategory(Notification.CATEGORY_CALL).setOngoing(true).setOnlyAlertOnce(true).setTimeoutAfter(left)
                .setContentIntent(open);
        if (in.from != null) builder.setSubText(in.from + " · " + label + " · " + voice); // of several companies on this phone
        if (fullScreen) builder.setFullScreenIntent(open, true);
        if (in.avatar != null) builder.setLargeIcon(in.avatar);
        if (declining == IncomingCalls.Decline.SENDING) return builder.build(); // nothing to tap while the PC has not answered
        if (callStyle && declining == IncomingCalls.Decline.NONE && Build.VERSION.SDK_INT >= 31) { // CallStyle would hide the line of a lost decline
            Person.Builder caller = new Person.Builder().setName(in.caller.name).setImportant(true).setBot(true);
            if (in.avatar != null) caller.setIcon(Icon.createWithBitmap(in.avatar));
            builder.setStyle(Notification.CallStyle.forIncomingCall(caller.build(), decline, accept));
        } else {
            builder.addAction(new Notification.Action.Builder(null, "Accept", accept).build())
                    .addAction(new Notification.Action.Builder(null, "Decline", decline).build());
        }
        return builder.build();
    }

    private static NotificationChannel channel(String id) {
        boolean foreground = CHANNEL_FOREGROUND.equals(id);
        String name = foreground ? "In-app calls" : "Calls";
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

    /** Only when a company's link goes (forgotten, left, paired again); a switch and bringing the app to the front leave every ring. */
    static void clear(Context context, String company) {
        for (String id : of(company)) { ELSEWHERE.remove(id); end(context, id); }
        if (CALLS.ids().isEmpty()) CallRinger.stopAll();
    }

    /** The person's no, from any surface: silent at once; the ring closes when the PC answered, and stays to tap again
     *  when the request got lost. */
    static void decline(Context context, String callId) {
        Context app = context.getApplicationContext();
        Incoming ring = active(callId);
        UseLink link = AppNotices.link(ring == null ? null : ring.company);
        CallRinger.stop(callId);
        CallConnectionService.declined(callId); // Telecom's side is done with the tap
        CALLS.decline(callId, SystemClock.elapsedRealtime(), (id, answer) -> send(link, id, answer), new IncomingCalls.Surfaces() {
            @Override public void changed(String id) {
                Incoming in = active(id);
                if (in != null && in.posted) notice(app, in);
                CallScreen.changed(id);
                MainActivity.incomingChanged();
            }
            @Override public void over(String id) { cancel(app, id); }
        });
    }

    private static void send(UseLink link, String callId, IncomingCalls.Answer answer) {
        if (link == null) { answer.over(false); return; }
        Runnable late = () -> answer.over(false);
        MAIN.postDelayed(late, DECLINE_WAIT_MS);
        link.call("calls.decline", Json.map(CALL_ID, callId), new UseLink.Answer() {
            private void said(boolean over) {
                Log.i(TAG, "decline " + callId + " answered=" + over);
                MAIN.post(() -> { MAIN.removeCallbacks(late); answer.over(over); });
            }
            @Override public void result(Object result) { said(true); }
            @Override public void error(String message) { said(false); }
            @Override public void error(String message, String code) { said("conflict".equals(code)); } // "no longer rings"
        });
    }

    @Override public void onReceive(Context context, Intent intent) {
        String callId = intent.getStringExtra(CALL_ID);
        if (callId == null) return;
        if (active(callId) != null) { decline(context, callId); return; }
        declineUnknown(context, callId);
    }

    /** A Decline on a notice whose ring this process does not hold (Android killed the app while the notice stayed; the PC still rings):
     *  the notice goes and the ring is remembered as declined; when calls.live brings it back it is a lost decline, which restored() sends again. */
    private static void declineUnknown(Context context, String callId) {
        Context app = context.getApplicationContext();
        NotificationManager manager = app.getSystemService(NotificationManager.class);
        if (manager != null) manager.cancel(callId, ID);
        CallConnectionService.declined(callId);
        MAIN.post(() -> {
            CALLS.declineEarly(callId);
            MAIN.postDelayed(() -> CALLS.forgetEarly(callId), CallRingPlan.RING_MAX_MS);
            for (UseLink link : UseLink.all()) restore(app, link); // whose ring it was is not known any more: those already up are asked now
        });
    }
}
