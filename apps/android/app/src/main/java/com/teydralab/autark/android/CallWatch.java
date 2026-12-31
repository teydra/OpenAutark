// Owns: noticing incoming phone and app calls for Meetings. Android binds it only after the person allows notification access;
// it looks at call notifications alone (CallWatchRule decides what each means) and tells the PC with appCalls.report over the
// phone's one link (UseLink). Without a link it opens the company's (MainActivity.linkBehind) and sends the latest word of each
// call once the PC answered the attach. The caller's name goes only when the PC asks for it. When the listener connects it also
// says which calls are on (appCalls.here), so one that ended unnoticed is closed. The person's Answer, Decline or Hang up in
// Meetings sends that button of the call's own notice (request; a call-style notice has them, others offer nothing). For
// the settings it names the calling apps on the phone (action 'apps'). The playLite build takes it out of the manifest. It cannot hear a call's sound.
// Never: reads another notification further, keeps or logs what a call notice says, presses a button without the PC's word,
// or writes anything to disk.
package com.teydralab.autark.android;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityOptions;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Parcelable;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import com.teydralab.autark.android.phoneuse.UseLink;
import com.teydralab.autark.android.relay.PageLink;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class CallWatch extends NotificationListenerService {
    private static final String TAG = "AutarkCall";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final CallWatchRule CALLS = new CallWatchRule(); // main thread only, where Android calls a listener
    /** A dialer may take its notice down and post it again as its screen leaves: the call is over only once it stays away. */
    private static final long GONE_MS = 1000;
    /** How long an answered call has to stop ringing before the person is told it still does. */
    private static final long ANSWER_MS = 4000;
    private static final Map<String, Runnable> GOING = new HashMap<>(); // by notification key, main thread only
    private static boolean tellHere; // the listener connected and the PC has not heard which calls are on; main thread only
    /** The buttons of the call notices on now, by notification key, in the order of ACTIONS; null where a notice has none. Main thread only. */
    private static final Map<String, PendingIntent[]> BUTTONS = new HashMap<>();
    private static final List<String> CALLING = Arrays.asList("com.whatsapp", "com.whatsapp.w4b", "com.discord", "org.telegram.messenger",
        "org.thoughtcrime.securesms", "com.facebook.orca", "com.instagram.android", "com.snapchat.android", "com.viber.voip", "com.microsoft.teams",
        "com.skype.raider", "com.google.android.apps.tachyon", "us.zoom.videomeetings", "com.Slack", "jp.naver.line.android", "com.tencent.mm", "ch.threema.app");
    /** Which company's PC a call was told, by its id: its end and its buttons stay there when another company comes on screen. Main thread only. */
    private static final Map<String, UseLink> TOLD = new java.util.LinkedHashMap<String, UseLink>() {
        @Override protected boolean removeEldestEntry(Map.Entry<String, UseLink> eldest) { return size() > 32; }
    };
    private static final String[] ACTIONS = { "answer", "decline", "hangup" };
    /** Notification.CallStyle's extras for them (AndroidX writes the same before Android 12). */
    private static final String[] EXTRAS = { "android.answerIntent", "android.declineIntent", "android.hangUpIntent" };

    /** Whether this build carries the listener at all. */
    static boolean available(Context context) {
        try {
            context.getPackageManager().getServiceInfo(new ComponentName(context, CallWatch.class), 0);
            return true;
        } catch (PackageManager.NameNotFoundException lite) { return false; }
    }

    /** Whether the person allowed notification access. */
    static boolean access(Context context) {
        if (!available(context)) return false;
        ComponentName self = new ComponentName(context, CallWatch.class);
        if (Build.VERSION.SDK_INT >= 27) return context.getSystemService(NotificationManager.class).isNotificationListenerAccessGranted(self);
        String allowed = Settings.Secure.getString(context.getContentResolver(), "enabled_notification_listeners");
        return allowed != null && Arrays.asList(allowed.split(":")).contains(self.flattenToString());
    }

    /** Android's page where the person allows or takes back the access. */
    static void openAccess(Activity activity) {
        try { activity.startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)); }
        catch (ActivityNotFoundException | SecurityException none) { Log.w(TAG, "no notification access page: " + none.getClass().getName()); }
    }

    /** The PC answered the link's attach: what it has not taken yet goes now. Any thread. */
    public static void linked(UseLink link) {
        MAIN.post(() -> {
            for (CallWatchRule.Report report : CALLS.unsent()) if (home(report.call) == link) deliver(link, report, false);
            if (UseLink.linked() == link) here(link);
        });
    }

    /** Where a call belongs: the company it was told to, for a new one the company on screen. Never two: calls are the person's own. */
    private static UseLink home(String call) {
        UseLink told = TOLD.get(call);
        return told != null && told.running() ? told : UseLink.linked();
    }

    /** What the PC asks about a call of this phone, or does for its person (UseLink, op 'call'): {action, key, call}. 'can'
     *  answers {can:[…]}, 'apps' {apps:[{app, label}]} without a call; an action presses that button of the call's own notice. Any thread. */
    public static void request(Context context, UseLink link, Map<String, Object> request, PageLink.Reply reply) {
        Context app = context.getApplicationContext();
        Object args = request.get("args");
        Map<?, ?> in = args instanceof Map ? (Map<?, ?>) args : Collections.emptyMap();
        if ("apps".equals(in.get("action"))) { reply.result(Collections.singletonMap("apps", callingApps(app))); return; }
        MAIN.post(() -> {
            String call = String.valueOf(in.get("call"));
            String key = CALLS.find(String.valueOf(in.get("key")), call);
            Object action = in.get("action");
            // A notice that just went may be another call's by now: nothing is pressed with it.
            if (key == null || home(call) != link || GOING.containsKey(key) && !"can".equals(action)) { reply.error("not_found", "This call is over."); return; }
            PendingIntent[] buttons = CALLS.ownButtons(key) ? BUTTONS.get(key) : null;
            List<String> can = new ArrayList<>();
            for (int i = 0; buttons != null && i < ACTIONS.length; i++) {
                if (buttons[i] == null) continue;
                if (ACTIONS[i].equals(action)) { press(app, buttons[i], "answer".equals(action) ? key : null, call, reply); return; }
                can.add(ACTIONS[i]);
            }
            if ("can".equals(action)) reply.result(Collections.singletonMap("can", can));
            else reply.error("conflict", "This can only be done on the phone itself.");
        });
    }

    /** Apps with a launcher icon that call people: the phone app, those that run calls of their own through Android (MANAGE_OWN_CALLS), and known ones that do not say so. */
    private static List<Map<String, Object>> callingApps(Context context) {
        PackageManager packages = context.getPackageManager();
        android.telecom.TelecomManager telecom = context.getSystemService(android.telecom.TelecomManager.class);
        String dialer = telecom == null ? null : telecom.getDefaultDialerPackage();
        Map<String, Map<String, Object>> found = new HashMap<>();
        for (ResolveInfo entry : packages.queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)) {
            String app = entry.activityInfo.packageName;
            if (found.containsKey(app) || app.equals(context.getPackageName()) || !app.equals(dialer) && !CALLING.contains(app) && !ownCalls(packages, app)) continue;
            Map<String, Object> one = new HashMap<>();
            one.put("app", app);
            one.put("label", String.valueOf(entry.activityInfo.applicationInfo.loadLabel(packages)));
            found.put(app, one);
        }
        return new ArrayList<>(found.values());
    }

    private static boolean ownCalls(PackageManager packages, String app) {
        try {
            String[] asks = packages.getPackageInfo(app, PackageManager.GET_PERMISSIONS).requestedPermissions;
            return asks != null && Arrays.asList(asks).contains(Manifest.permission.MANAGE_OWN_CALLS);
        } catch (PackageManager.NameNotFoundException gone) { return false; }
    }

    /** `answered`: the notification key when the button answers a call, else null. */
    private static void press(Context context, PendingIntent button, String answered, String call, PageLink.Reply reply) {
        try {
            if (Build.VERSION.SDK_INT >= 34) { // Android 14: the sender says that the call app may open its screen
                ActivityOptions options = ActivityOptions.makeBasic();
                options.setPendingIntentBackgroundActivityStartMode(ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED);
                button.send(context, 0, null, null, null, null, options.toBundle());
            } else button.send();
        } catch (PendingIntent.CanceledException gone) {
            reply.error("not_found", "This call is over.");
            return;
        } catch (RuntimeException failed) { // another app's button must not take Autark down
            Log.w(TAG, "a call button failed: " + failed.getClass().getName());
            reply.error("conflict", "The phone could not do this. Use the phone itself.");
            return;
        }
        if (answered == null) { reply.result(Collections.emptyMap()); return; }
        // Android may drop, without a word, a call screen that an app in the background opens: only the notice shows the answer.
        MAIN.postDelayed(() -> {
            if (CALLS.ringing(answered, call)) reply.error("conflict", "The call still rings. Answer it on the phone.");
            else reply.result(Collections.emptyMap());
        }, ANSWER_MS);
    }

    private static boolean any(PendingIntent[] buttons) {
        for (int i = 0; buttons != null && i < buttons.length; i++) if (buttons[i] != null) return true;
        return false;
    }

    private static PendingIntent[] buttons(Bundle extras) {
        PendingIntent[] out = new PendingIntent[EXTRAS.length];
        for (int i = 0; extras != null && i < EXTRAS.length; i++) {
            Parcelable one = extras.getParcelable(EXTRAS[i]);
            if (one instanceof PendingIntent) out[i] = (PendingIntent) one;
        }
        return out;
    }

    @Override public void onListenerConnected() {
        openLink(); // the link stands before the next call, also after a restart of the phone
        try {
            StatusBarNotification[] shown = getActiveNotifications(); // a call that is on already
            if (shown == null) return; // nothing is known, so no call may be closed for it
            for (StatusBarNotification one : shown) onNotificationPosted(one);
        } catch (SecurityException gone) { Log.w(TAG, "the listener went as it connected"); return; }
        tellHere = true;
        UseLink link = UseLink.linked();
        if (link != null) here(link);
    }

    @Override public void onListenerDisconnected() {
        for (CallWatchRule.Report report : CALLS.endAll()) send(report);
        BUTTONS.clear();
    }

    @Override public void onNotificationPosted(StatusBarNotification posted) {
        if (posted == null) return;
        Runnable back = GOING.remove(posted.getKey());
        if (back != null) MAIN.removeCallbacks(back);
        try {
            Notification notice = posted.getNotification();
            Bundle extras = notice.extras;
            int type = extras == null ? 0 : extras.getInt("android.callType", 0);
            boolean ongoing = (notice.flags & Notification.FLAG_ONGOING_EVENT) != 0;
            if (!CALLS.follows(posted.getKey(), notice.category, type, ongoing)) { BUTTONS.remove(posted.getKey()); send(CALLS.removed(posted.getKey())); return; }
            CallWatchRule.Seen seen = new CallWatchRule.Seen(posted.getKey(), posted.getPackageName(), notice.category, type,
                    ongoing, notice.fullScreenIntent != null,
                    extras != null && extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER),
                    (notice.flags & Notification.FLAG_GROUP_SUMMARY) != 0);
            boolean had = CALLS.ownButtons(posted.getKey()) && any(BUTTONS.get(posted.getKey()));
            CallWatchRule.Report report = CALLS.posted(seen, label(posted.getPackageName()), caller(extras));
            if (CALLS.on(posted.getKey())) { // before the report goes: the PC asks about them at once
                PendingIntent[] found = buttons(extras);
                BUTTONS.put(posted.getKey(), found);
                if (report == null && !had && CALLS.ownButtons(posted.getKey()) && any(found)) report = CALLS.again(posted.getKey());
            } else BUTTONS.remove(posted.getKey());
            send(report);
        } catch (RuntimeException unreadable) { Log.w(TAG, "a call notice could not be read: " + unreadable.getClass().getName()); }
    }

    @Override public void onNotificationRemoved(StatusBarNotification removed) {
        if (removed == null || !CALLS.on(removed.getKey())) return;
        String key = removed.getKey();
        Runnable gone = () -> { GOING.remove(key); BUTTONS.remove(key); send(CALLS.removed(key)); };
        Runnable before = GOING.put(key, gone);
        if (before != null) MAIN.removeCallbacks(before);
        MAIN.postDelayed(gone, GONE_MS);
    }

    private String label(String app) {
        try {
            CharSequence label = getPackageManager().getApplicationLabel(getPackageManager().getApplicationInfo(app, 0));
            return label == null ? app : label.toString();
        } catch (PackageManager.NameNotFoundException unknown) { return app; }
    }

    /** CallStyle names the caller as a Person; without it the notice's title does. */
    private static String caller(Bundle extras) {
        if (extras == null) return null;
        if (Build.VERSION.SDK_INT >= 28) {
            Parcelable person = extras.getParcelable("android.callPerson");
            if (person instanceof Person && ((Person) person).getName() != null) return ((Person) person).getName().toString();
        }
        CharSequence title = extras.getCharSequence(Notification.EXTRA_TITLE);
        return title == null ? null : title.toString();
    }

    private void send(CallWatchRule.Report report) {
        if (report == null) return;
        UseLink link = home(report.call);
        if (link == null) openLink(); // it waits in CALLS; the attach answer brings linked()
        else deliver(link, report, false);
    }

    private void openLink() {
        if (UseLink.linked() != null) return;
        try { MainActivity.linkBehind(getApplicationContext()); }
        catch (RuntimeException failed) { Log.w(TAG, "no link for a call notice: " + failed.getClass().getName()); }
    }

    private static void deliver(UseLink link, CallWatchRule.Report report, boolean named) {
        TOLD.put(report.call, link);
        link.call("appCalls.report", named ? report.named() : report.params(), new UseLink.Answer() {
            @Override public void result(Object result) {
                MAIN.post(() -> {
                    if (!named && CallWatchRule.wantsCaller(result) && CALLS.current(report)) deliver(link, report, true);
                    else CALLS.taken(report);
                });
            }
            // Not reachable: it waits for the next attach. A refusal (an older PC) is an answer too.
            @Override public void error(String message) { if (!PageLink.UNLINKED.equals(message)) MAIN.post(() -> CALLS.taken(report)); }
        });
    }

    private static void here(UseLink link) {
        if (!tellHere) return;
        link.call("appCalls.here", Collections.<String, Object>singletonMap("keys", CALLS.keys()), new UseLink.Answer() {
            @Override public void result(Object result) { MAIN.post(() -> tellHere = false); }
            @Override public void error(String message) { if (!PageLink.UNLINKED.equals(message)) MAIN.post(() -> tellHere = false); }
        });
    }
}
