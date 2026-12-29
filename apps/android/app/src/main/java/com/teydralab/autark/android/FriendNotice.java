// Owns: what a friend by My ID brings while nobody sees the app's page (29.12.2026): a line of theirs, their ring, and that somebody
// asks to be a friend. A tap asks MainActivity to open the place on the page. In sight of the page it posts nothing, and what stood in
// the shade goes; a ring that still goes on when the person leaves the app comes up here.
// - The ring is answered on the page, so its notice has no buttons. It rings by its own channel, for as long as the friend waits at most.
// - It keeps whose friends there are on this phone (by user, no name): with one the background service runs without a company too
//   (KeepAlive), else nobody could reach a phone that has no company.
// Never: the words of a request, a digit, an answer to a friend, or a company's notices (AppNotices, CallNotice).
package com.teydralab.autark.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Handler;
import android.os.Looper;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import java.util.HashSet;
import java.util.Set;

final class FriendNotice {
    static final String OPEN = "com.teydralab.autark.android.MY_ID_FRIEND";
    /** Whose place a tap opens; without it, the request that waits. */
    static final String FRIEND = "friend";
    /** The kinds of person/FriendDesk. */
    private static final String LINE = "line", CALL = "call", ASK = "ask";
    private static final String CHANNEL = "messages", RINGS = "friend-calls";
    private static final int ID = 4198;
    private static final long RING_MS = 30_000, ASK_MS = 5 * 60_000L;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    /** On the main thread alone. */
    private static boolean front;
    /** The ring that goes on now; null: none. */
    private static Runnable rings;

    private FriendNotice() {}

    /** Any thread. `text` null: that notice goes; `kind` null: all of them. */
    static void at(Context app, String kind, String friend, String name, String text) {
        MAIN.post(() -> tried(() -> changed(app, kind, friend, name, text)));
    }

    /** The person sees the app now, or no longer. Main thread. */
    static void front(Context context, boolean seen) {
        Context app = context.getApplicationContext();
        front = seen;
        tried(() -> { if (seen) clear(app); else if (rings != null) rings.run(); });
    }

    private static void changed(Context app, String kind, String friend, String name, String text) {
        NotificationManager notices = app.getSystemService(NotificationManager.class);
        if (notices == null) return;
        if (kind == null) { rings = null; clear(app); return; }
        if (CALL.equals(kind)) {
            rings = text == null ? null : () -> tried(() -> ring(app, notices, friend, name));
            if (text == null) notices.cancel(CALL, ID); else if (!front) rings.run();
            return;
        }
        String tag = ASK.equals(kind) ? ASK : LINE + friend;
        if (text == null) { notices.cancel(tag, ID); return; }
        if (front) return;
        notices.createNotificationChannel(new NotificationChannel(CHANNEL, "Messages", NotificationManager.IMPORTANCE_HIGH));
        Notification.Builder notice = AppNotices.branded(new Notification.Builder(app, CHANNEL)).setAutoCancel(true).setCategory(Notification.CATEGORY_MESSAGE);
        if (ASK.equals(kind)) notice.setContentTitle("Somebody wants to be your friend").setContentIntent(tap(app, tag, null)).setTimeoutAfter(ASK_MS);
        else notice.setContentTitle(name).setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text)).setContentIntent(tap(app, tag, friend));
        notices.notify(tag, ID, notice.build());
    }

    private static void ring(Context app, NotificationManager notices, String friend, String name) {
        NotificationChannel channel = new NotificationChannel(RINGS, "Calls from friends", NotificationManager.IMPORTANCE_HIGH);
        channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        channel.enableVibration(true);
        notices.createNotificationChannel(channel);
        Notification ring = AppNotices.branded(new Notification.Builder(app, RINGS)).setContentTitle(name).setContentText("is calling. Tap to answer.")
            .setContentIntent(tap(app, CALL, friend)).setAutoCancel(true).setTimeoutAfter(RING_MS).setCategory(Notification.CATEGORY_CALL).build();
        ring.flags |= Notification.FLAG_INSISTENT; // the tone goes on until it is answered, taken away or over
        notices.notify(CALL, ID, ring);
    }

    private static PendingIntent tap(Context app, String tag, String friend) {
        Intent open = new Intent(app, MainActivity.class).setAction(OPEN).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (friend != null) open.putExtra(FRIEND, friend);
        return PendingIntent.getActivity(app, tag.hashCode(), OwnIntent.mark(app, open), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void clear(Context app) {
        NotificationManager notices = app.getSystemService(NotificationManager.class);
        if (notices == null) return;
        for (StatusBarNotification shown : notices.getActiveNotifications()) if (shown.getId() == ID) notices.cancel(shown.getTag(), ID);
    }

    private static void tried(Runnable work) {
        try { work.run(); }
        catch (RuntimeException refused) { Log.w("Autark", "a friend's notice: " + refused.getClass().getName()); } // what came still stands on the page
    }

    // ------------------------------------------------------------------ who has friends

    private static final String KEPT = "my_id_friends", USERS = "users";

    /** Whether somebody on this phone has a friend. Any thread. */
    static boolean keeps(Context context) { return !users(context).isEmpty(); }

    /** The user `slot` has friends now, or none. Any thread. */
    static synchronized void has(Context app, int slot, boolean some) {
        Set<String> users = new HashSet<>(users(app));
        if (!(some ? users.add(String.valueOf(slot)) : users.remove(String.valueOf(slot)))) return;
        kept(app).edit().putStringSet(USERS, users).apply();
        MAIN.post(() -> MainActivity.friendsKept(app));
    }

    private static Set<String> users(Context context) { return kept(context).getStringSet(USERS, new HashSet<>()); }
    private static SharedPreferences kept(Context context) { return context.getApplicationContext().getSharedPreferences(KEPT, Context.MODE_PRIVATE); }
}
