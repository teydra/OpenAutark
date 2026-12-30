// Owns: the app's own message notifications (B-084, decision 9; a WebView has no Web Push): the PC's 'notify' events that
// the app's background socket (phoneuse/UseLink) hears become one notification per chat or task on the channel
// "Messages" (a silent one on "Quiet messages": no sound, no banner) – only while its company is not on screen (MainActivity reports that through resumed()); while it is, the web
// UI shows its own toast. A tap opens MainActivity with the place as the extra "route" (PhoneRoutes) and its company as "company", and opening that
// company clears them. With several companies on the phone each notice names its own (30.12.2026; NoticeTag keeps them apart). Each bundled chat carries its number of messages for the launcher's icon badge; a task is one
// outstanding notice. A notice with its own tag and closeAfterMs (the PC's due notice, "3 to-dos due", built once by the
// runtime) replaces the one under that tag and goes by itself. A one-tap ask (the PC's `buttons`, up to three) shows them as
// its actions; a tap answers the to-do without opening the app (NoticeAnswer). A chat's notice has a Reply field (NoticeReply).
// Only that exact notice can be changed by its reply: a failure after replacement has a notice of its own.
// A 'notify' with `clear` (read or done elsewhere, runtime/pwa/read-clear.ts) takes that chat's or to-do's notice away. Asks once for the notification permission on Android 13+. Also the look every notification of the
// app shares (branded: the Autark mark res/drawable/ic_stat_autark, which Android tints for light and dark bars, and the
// Autark orange in the shade). A ring ('notify' of kind 'call') is CallNotice's. Never: shows anything of the company on screen while the app is
// open (except the outcome of an explicit reply), or a route that is not one of the phone UI's places.
package com.teydralab.autark.android;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import com.teydralab.autark.android.phoneuse.UseLink;
import com.teydralab.autark.android.relay.Json;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public final class AppNotices {
    private static final String CHANNEL = "messages", QUIET = "messages_quiet";
    private static final int ID = 4120, FAILED_REPLY = 4122;
    /** The company a tapped notice or an accepted ring opens. */
    static final String COMPANY = "company";
    private static volatile boolean resumed;

    /** The Autark orange (the mark's dot in autark_icon.png). */
    static final int ORANGE = 0xFFFF4F00;

    static final int REQUEST_NOTIFICATIONS = 43;

    private AppNotices() {}

    /** Every notification of the app: the Autark mark as its small icon and the Autark orange. */
    public static Notification.Builder branded(Notification.Builder builder) {
        return builder.setSmallIcon(R.drawable.ic_stat_autark).setColor(ORANGE);
    }

    /** MainActivity: true in onResume, false in onPause. */
    public static void resumed(boolean value) { resumed = value; }

    /** The app is on screen now (phoneuse/AskNotice: a question then needs no notification). */
    public static boolean onScreen() { return resumed; }

    /** The page of `company` is in front of the person now; null (a notice that names nobody): any page is. */
    private static boolean before(String company) {
        if (!resumed || company == null) return resumed;
        UseLink shown = UseLink.linked();
        return shown != null && company.equals(shown.company());
    }

    /** `company`'s own link, on screen or not, or null; the one on screen for a notice that names nobody. */
    static UseLink link(String company) { return company == null ? UseLink.linked() : UseLink.find(company); }

    /** One 'notify' event's data ({kind, title, body, conversationId?, chatRef?, roomPublished?, taskId?, toast?, push?, route?, tag?, closeAfterMs?, silent?}) from a PC of `company`. */
    public static void event(Context context, String company, Map<String, Object> data) {
        if ("call".equals(Json.str(data, "kind"))) { CallNotice.show(context, company, data); return; }
        if (Boolean.TRUE.equals(data.get("clear"))) { // read or handled elsewhere (runtime/pwa/read-clear.ts): its notice goes
            cancel(context, NoticeTag.of(company, PhoneRoutes.tag(null, Json.str(data, "conversationId"), Json.str(data, "taskId"))));
            return;
        }
        String route = PhoneRoutes.forNotice(Json.str(data, "kind"), data.get("toast"), data.get("push"), Json.str(data, "conversationId"), Json.str(data, "route"));
        if (route == null) return;
        String tag = PhoneRoutes.tag(Json.str(data, "tag"), Json.str(data, "conversationId"), Json.str(data, "taskId"));
        Object buttons = data.get("buttons"); // a one-tap ask's answers (the PC's noticeButtons): each a button that answers its to-do
        notify(context, company, Json.str(data, "title"), Json.str(data, "body"), route, tag, Json.num(data, "closeAfterMs", 0),
                Json.str(data, "taskId"), buttons instanceof List ? (List<?>) buttons : Collections.emptyList(),
                Json.str(data, "chatRef"), Json.str(data, "roomPublished"), Boolean.TRUE.equals(data.get("silent")));
    }

    /** Shows (or replaces) the notification of `company` with this tag; nothing while that company is on screen. `closeAfterMs` > 0: Android removes it by itself after that long (the PC's due notice); `buttons` (at most
     *  three, Android shows no more) answer the to-do `taskId` (NoticeAnswer); `chatRef`: the chat's reference for its Reply field; silent: on the quiet channel. */
    private static synchronized void notify(Context context, String company, String title, String text, String route, String own, long closeAfterMs, String taskId, List<?> buttons,
                                    String chatRef, String roomPublished, boolean silent) {
        if (before(company) || PhoneRoutes.valid(route) == null) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        Context app = context.getApplicationContext();
        String line = text == null ? "" : text.length() > 600 ? text.substring(0, 600) + "…" : text;
        String tag = NoticeTag.of(company, own);
        // With this app's mark, else MainActivity would open the place without its company. The route never carries a query (forNotice), so no tap calls.
        Intent open = OwnIntent.mark(app, new Intent(app, MainActivity.class).putExtra(PhoneRoutes.EXTRA, route).putExtra(COMPANY, company).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        PendingIntent tap = PendingIntent.getActivity(app, tag.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        // Sound and banner are the channel's, not the notification's (minSdk 26): a silent notice needs its own.
        NotificationChannel channel = silent ? new NotificationChannel(QUIET, "Quiet messages", NotificationManager.IMPORTANCE_LOW)
                : new NotificationChannel(CHANNEL, "Messages", NotificationManager.IMPORTANCE_HIGH);
        channel.setShowBadge(true);
        manager.createNotificationChannel(channel);
        Notification.Builder builder = branded(new Notification.Builder(app, channel.getId())); // minSdk 26: channels always exist
        builder.setContentTitle(title == null || title.isEmpty() ? "Autark" : title)
                .setContentText(line).setStyle(new Notification.BigTextStyle().bigText(line)).setContentIntent(tap).setAutoCancel(true)
                .setCategory(Notification.CATEGORY_MESSAGE).setShowWhen(true).setNumber(count(manager, tag));
        String from = CompanyLink.nameBeside(app, company);
        if (from != null) builder.setSubText(from);
        if (closeAfterMs > 0) builder.setTimeoutAfter(Math.min(closeAfterMs, 600_000));
        for (int i = 0; taskId != null && i < buttons.size() && i < 3; i++) {
            if (buttons.get(i) instanceof String label) builder.addAction(new Notification.Action.Builder(null, label, NoticeAnswer.tap(app, taskId, label, tag)).build());
        }
        String chat = PhoneRoutes.replyChat(own); // a chat's notice: a Reply field that sends the line without opening the app
        if (chat != null && chatRef != null && !chatRef.trim().isEmpty()) {
            String instance = UUID.randomUUID().toString();
            builder.getExtras().putString(NoticeReply.INSTANCE, instance);
            builder.addAction(NoticeReply.action(app, chat, chatRef, tag, instance, roomPublished));
        }
        try { manager.notify(tag, ID, builder.build()); } catch (RuntimeException error) { /* notifications not allowed */ }
    }

    /** Active notifications are the count's source: a dismissed or read chat starts again at one. */
    private static int count(NotificationManager manager, String tag) {
        for (StatusBarNotification shown : manager.getActiveNotifications()) {
            if (shown.getId() == ID && tag.equals(shown.getTag())) return PhoneRoutes.noticeCount(NoticeTag.own(tag), shown.getNotification().number);
        }
        return PhoneRoutes.noticeCount(NoticeTag.own(tag), null);
    }

    /** Android 13+: asks once for notifications (messages, the connection line, phone use); request 43. */
    public static void askOnce(Activity activity, SharedPreferences pairing) {
        if (Build.VERSION.SDK_INT < 33 || pairing.getBoolean("askedNotifications", false)
                || activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return;
        pairing.edit().putBoolean("askedNotifications", true).apply();
        activity.requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, REQUEST_NOTIFICATIONS);
    }

    /** The route a tapped notification or shortcut carries, or null. */
    public static String route(Intent intent) {
        return intent == null ? null : PhoneRoutes.valid(intent.getStringExtra(PhoneRoutes.EXTRA));
    }

    /** The company a tapped notification belongs to, or null (an older one, a shortcut). */
    static String company(Intent intent) { return intent == null ? null : intent.getStringExtra(COMPANY); }

    /** The notification under this tag (NoticeTag) goes (its ask was answered from it). */
    static synchronized void cancel(Context context, String tag) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null) manager.cancel(tag, ID);
    }

    /** Null line: sent. Serialize the check and update with new notices: the tag alone may now belong
     *  to another chat. An older app's action without an instance cannot prove which notice it was. */
    static synchronized void replied(Context app, String tag, String instance, String line) {
        NotificationManager manager = app.getSystemService(NotificationManager.class);
        if (manager == null) return;
        try {
            for (StatusBarNotification shown : manager.getActiveNotifications()) {
                if (instance == null || shown.getId() != ID || tag == null || !tag.equals(shown.getTag())
                        || !instance.equals(shown.getNotification().extras.getString(NoticeReply.INSTANCE))) continue;
                if (line == null) manager.cancel(tag, ID);
                else manager.notify(tag, ID, Notification.Builder.recoverBuilder(app, shown.getNotification())
                        .setRemoteInputHistory(new CharSequence[] { line }).setOnlyAlertOnce(true).build());
                return;
            }
        } catch (RuntimeException error) { /* keep a failed reply separately below */ }
        if (line == null) return;
        // The original was dismissed, read elsewhere, or replaced. No Reply action or old chat number here.
        try {
            String company = NoticeTag.company(tag);
            String id = UUID.randomUUID().toString(); // each notice its own tap: a mark counts once
            Intent open = OwnIntent.mark(app, new Intent(app, MainActivity.class).putExtra(PhoneRoutes.EXTRA, "#/chats").putExtra(COMPANY, company).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            PendingIntent tap = PendingIntent.getActivity(app, id.hashCode(), open.setAction("autark.failedReply" + (company == null ? "" : "." + company)), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            manager.notify(id, FAILED_REPLY, branded(new Notification.Builder(app, CHANNEL))
                    .setContentTitle("Autark").setContentText(line).setStyle(new Notification.BigTextStyle().bigText(line))
                    .setContentIntent(tap).setAutoCancel(true).build());
        } catch (RuntimeException error) { /* notifications not allowed */ }
    }

    /** Message notifications of `company` clear when it comes on screen or is forgotten, the others' stay; incoming calls have their own lifetime. */
    public static synchronized void clear(Context context, String company) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        for (StatusBarNotification shown : manager.getActiveNotifications()) {
            if (shown.getId() == ID && NoticeTag.goesWith(shown.getTag(), company)) manager.cancel(shown.getTag(), ID);
        }
    }
}
