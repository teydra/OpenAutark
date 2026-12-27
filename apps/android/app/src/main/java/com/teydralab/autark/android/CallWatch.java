// Owns: noticing incoming phone and app calls for Meetings. Android binds it only after the person allows notification access;
// it looks at call notifications alone (CallWatchRule decides what each means) and tells the PC with appCalls.report over the
// phone's one link (UseLink). Without a link it opens the company's (MainActivity.linkBehind) and sends the latest word of each
// call once the PC answered the attach. The caller's name goes only when the PC asks for it. When the listener connects it also
// says which calls are on (appCalls.here), so one that ended unnoticed is closed. The playLite build takes it out of the manifest. It cannot hear a call's sound.
// Never: reads another notification further, keeps or logs what a call notice says, or writes anything to disk.
package com.teydralab.autark.android;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.Person;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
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
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

public final class CallWatch extends NotificationListenerService {
    private static final String TAG = "AutarkCall";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final CallWatchRule CALLS = new CallWatchRule(); // main thread only, where Android calls a listener
    /** A dialer may take its notice down and post it again as its screen leaves: the call is over only once it stays away. */
    private static final long GONE_MS = 1000;
    private static final Map<String, Runnable> GOING = new HashMap<>(); // by notification key, main thread only
    private static boolean tellHere; // the listener connected and the PC has not heard which calls are on; main thread only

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
            for (CallWatchRule.Report report : CALLS.unsent()) deliver(link, report, false);
            here(link);
        });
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
            if (!CALLS.follows(posted.getKey(), notice.category, type, ongoing)) { send(CALLS.removed(posted.getKey())); return; }
            CallWatchRule.Seen seen = new CallWatchRule.Seen(posted.getKey(), posted.getPackageName(), notice.category, type,
                    ongoing, notice.fullScreenIntent != null,
                    extras != null && extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER),
                    (notice.flags & Notification.FLAG_GROUP_SUMMARY) != 0);
            send(CALLS.posted(seen, label(posted.getPackageName()), caller(extras)));
        } catch (RuntimeException unreadable) { Log.w(TAG, "a call notice could not be read: " + unreadable.getClass().getName()); }
    }

    @Override public void onNotificationRemoved(StatusBarNotification removed) {
        if (removed == null || !CALLS.on(removed.getKey())) return;
        String key = removed.getKey();
        Runnable gone = () -> { GOING.remove(key); send(CALLS.removed(key)); };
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
        UseLink link = UseLink.linked();
        if (link == null) openLink(); // it waits in CALLS; the attach answer brings linked()
        else deliver(link, report, false);
    }

    private void openLink() {
        if (UseLink.linked() != null) return;
        try { MainActivity.linkBehind(getApplicationContext()); }
        catch (RuntimeException failed) { Log.w(TAG, "no link for a call notice: " + failed.getClass().getName()); }
    }

    private static void deliver(UseLink link, CallWatchRule.Report report, boolean named) {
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
