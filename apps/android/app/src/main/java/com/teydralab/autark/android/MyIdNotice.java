// Owns: the notice of a new device on this phone, also when the person is in a chat. Never: the request's contents,
// its answer, or a chat's notice (AppNotices). A tap asks MainActivity to open the request view. No page is needed to ring.
package com.teydralab.autark.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import java.util.function.Consumer;

import com.teydralab.autark.android.person.MyIdService;

final class MyIdNotice {
    static final String OPEN = "com.teydralab.autark.android.MY_ID";
    private static final String CHANNEL = "messages", TAG = "my-id";
    private static final int ID = 4197;
    private static MyIdScreen front;

    private MyIdNotice() {}

    static void here(MyIdScreen screen, boolean shown) {
        if (shown) front = screen;
        else if (front == screen) front = null;
    }

    /** The keypad stands in front: a banner that came before it, or over another view of the app, has nothing left to say. */
    static void seen(Context context) {
        NotificationManager notices = context.getSystemService(NotificationManager.class);
        if (notices != null) notices.cancel(TAG, ID);
    }

    /** Only the application context may live as long as My ID. */
    static Consumer<String> at(Context app) {
        Handler main = new Handler(Looper.getMainLooper());
        return kind -> main.post(() -> {
            try { changed(app, kind); }
            catch (RuntimeException refused) { /* the request still stands in the menu */ }
        });
    }

    private static void changed(Context app, String kind) {
        NotificationManager notices = app.getSystemService(NotificationManager.class);
        if (notices == null) return;
        // A request shown at the keypad needs no banner. Do not leave a previous request's title there either.
        if (kind == null || (front != null && front.asks())) { notices.cancel(TAG, ID); return; }
        String line = MyIdService.noticeTitle(kind);
        Intent open = new Intent(app, MainActivity.class).setAction(OPEN).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(app, ID, OwnIntent.mark(app, open), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        notices.createNotificationChannel(new NotificationChannel(CHANNEL, "Messages", NotificationManager.IMPORTANCE_HIGH));
        notices.notify(TAG, ID, AppNotices.branded(new Notification.Builder(app, CHANNEL)).setContentTitle(line)
            .setContentIntent(tap).setAutoCancel(true).setTimeoutAfter(5 * 60_000L).setCategory(Notification.CATEGORY_MESSAGE).build());
    }
}
