// Owns: the Android side of Messages (3.1.216) – turning the notification an accessibility event carries (event.getParcelableData(),
// the android.app.Notification) into a NoticeBuffer entry: the app's package and name, title, text, the newest messages of a
// conversation, the time it was posted and its actions (title; whether one has a free-text RemoteInput) with their PendingIntents
// kept in memory – and firing one action later: its own PendingIntent, the reply's text put in by RemoteInput.addResultsToIntent.
// The same code serves Reply, Mark as read, Archive and Call back in every messenger. No NotificationListenerService and no new
// permission: the phone-use AccessibilityService hears these events while phone use is on (UseService), and the buffer is
// cleared when it goes off. Texts are cut (what the phone sends is bounded); nothing is filtered by content.
// Never: reads a notification that no accessibility event carried, or writes anything to disk.
package com.teydralab.autark.android.phoneuse;

import android.app.KeyguardManager;
import android.app.Notification;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Parcelable;
import android.view.accessibility.AccessibilityEvent;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

final class Notices {
    private static final int TITLE_MAX = 300;
    private static final int TEXT_MAX = 1000;
    private static final int BIG_MAX = 1500;
    /** The newest messages of a conversation notification that go into `big`. */
    private static final int MESSAGES_KEPT = 5;

    private final Context context;
    private final NoticeBuffer buffer;

    Notices(Context context) {
        this.context = context;
        this.buffer = new NoticeBuffer(context.getPackageName());
    }

    /**
     * One TYPE_NOTIFICATION_STATE_CHANGED event: keeps its notification (a toast carries none and is skipped). While the phone is
     * locked Android puts only the notification's public version into the event, which most messengers and the SMS app leave empty;
     * the event's own text (the ticker an app writes for accessibility services) still comes, where the app sets one. So such a
     * notification is kept as far as Android gives it, marked `locked`: the AI learns that something came and why it has no words.
     */
    void heard(AccessibilityEvent event) {
        Parcelable data = event.getParcelableData();
        CharSequence pkg = event.getPackageName();
        if (pkg == null) return;
        boolean locked = deviceLocked();
        String spoken = locked ? spoken(event) : "";
        if (!(data instanceof Notification)) {
            if (locked && Notification.class.getName().contentEquals(event.getClassName() == null ? "" : event.getClassName()))
                buffer.add(pkg.toString(), appLabel(pkg.toString()), "", spoken, "", 0, null, System.currentTimeMillis(), true);
            return;
        }
        Notification notification = (Notification) data;
        locked &= notification.visibility != Notification.VISIBILITY_PUBLIC; // a public one comes whole
        // A running download or a playing track posts again and again, and would push the messages out of the 50: not a message.
        if ((notification.flags & Notification.FLAG_ONGOING_EVENT) != 0) return;
        Bundle extras = notification.extras == null ? new Bundle() : notification.extras;
        String text = str(extras.getCharSequence(Notification.EXTRA_TEXT), TEXT_MAX);
        String messages = messages(extras);
        String big = str(extras.getCharSequence(Notification.EXTRA_BIG_TEXT), BIG_MAX);
        if (!messages.isEmpty()) big = messages;
        if (text.isEmpty()) text = str(notification.tickerText, TEXT_MAX);
        if (locked && big.isEmpty()) big = spoken;
        if (big.equals(text)) big = "";
        String title = str(extras.getCharSequence(Notification.EXTRA_TITLE), TITLE_MAX);
        if (title.isEmpty()) title = str(extras.getCharSequence(Notification.EXTRA_TITLE_BIG), TITLE_MAX);
        buffer.add(pkg.toString(), appLabel(pkg.toString()), title, text, big, notification.when, actionsOf(notification), System.currentTimeMillis(), locked);
    }

    /** As Android itself asks before it keeps a notification's words back (NotificationManagerService.sendAccessibilityEvent). */
    private boolean deviceLocked() {
        KeyguardManager keyguard = context.getSystemService(KeyguardManager.class);
        return keyguard != null && keyguard.isDeviceLocked();
    }

    private static String spoken(AccessibilityEvent event) {
        StringBuilder out = new StringBuilder();
        for (CharSequence part : event.getText()) if (part != null && part.length() > 0) out.append(out.length() > 0 ? "\n" : "").append(part);
        return str(out, TEXT_MAX);
    }

    /** phone.notifications: the kept notifications after `since`, as the PC reads them. */
    Map<String, Object> list(long since) {
        List<Object> notices = new ArrayList<>();
        for (NoticeBuffer.Entry entry : buffer.since(since)) {
            List<Object> actions = new ArrayList<>();
            for (NoticeBuffer.Action action : entry.actions) actions.add(Json.map("label", action.label, "takesText", action.takesText));
            Map<String, Object> out = Json.map("key", entry.key, "at", entry.at, "app", entry.app, "label", entry.label, "title", entry.title, "text", entry.text);
            if (!entry.big.isEmpty()) out.put("big", entry.big);
            if (entry.when > 0) out.put("when", entry.when);
            if (entry.locked) out.put("locked", true);
            out.put("actions", actions);
            notices.add(out);
        }
        return Json.map("notices", notices);
    }

    /**
     * phone.notification_action: that action's own PendingIntent, with the reply's text for an action that takes text. A refusal
     * (key gone, unknown label, text where none is taken or missing) throws NoticeBuffer.Refused before anything is sent.
     */
    Map<String, Object> fire(String key, String label, String text) throws NoticeBuffer.Refused, UseService.UseError {
        NoticeBuffer.Action action = NoticeBuffer.pick(buffer.find(key), label, text);
        Notification.Action given = (Notification.Action) action.handle;
        Intent fill = new Intent();
        if (action.takesText) {
            RemoteInput[] inputs = given.getRemoteInputs();
            Bundle results = new Bundle();
            for (RemoteInput input : inputs) if (input.getAllowFreeFormInput()) results.putCharSequence(input.getResultKey(), text);
            RemoteInput.addResultsToIntent(inputs, fill, results);
            if (Build.VERSION.SDK_INT >= 28) RemoteInput.setResultsSource(fill, RemoteInput.SOURCE_FREE_FORM_INPUT);
        }
        try {
            given.actionIntent.send(context, 0, fill);
        } catch (PendingIntent.CanceledException gone) {
            throw new UseService.UseError("not_found", "The app cancelled that action: the notification is already gone or handled. phone.notifications shows what is there now.");
        } catch (RuntimeException refused) {
            throw new UseService.UseError("conflict", "Android refused the action \"" + action.label + "\" (" + refused.getClass().getSimpleName() + "). Nothing was sent.");
        }
        return Json.map("ok", true);
    }

    /** Phone use went off: nothing stays. */
    void clear() { buffer.clear(); }

    private static List<NoticeBuffer.Action> actionsOf(Notification notification) {
        List<NoticeBuffer.Action> out = new ArrayList<>();
        if (notification.actions == null) return out;
        for (Notification.Action action : notification.actions) {
            if (action == null || action.actionIntent == null) continue; // nothing to fire
            String label = str(action.title, 100);
            if (label.isEmpty()) continue;
            boolean text = false;
            RemoteInput[] inputs = action.getRemoteInputs();
            if (inputs != null) for (RemoteInput input : inputs) text |= input.getAllowFreeFormInput();
            out.add(new NoticeBuffer.Action(label, text, action));
        }
        return out;
    }

    /** The newest messages of a conversation as "sender: text" lines (MessagingStyle's EXTRA_MESSAGES), "" without any. */
    @SuppressWarnings("deprecation") // the typed getParcelableArray needs Android 13; the plain one still answers
    private static String messages(Bundle extras) {
        Parcelable[] all;
        try { all = extras.getParcelableArray(Notification.EXTRA_MESSAGES); } catch (RuntimeException unreadable) { return ""; }
        if (all == null) return "";
        StringBuilder out = new StringBuilder();
        for (int i = Math.max(0, all.length - MESSAGES_KEPT); i < all.length; i++) {
            if (!(all[i] instanceof Bundle)) continue;
            Bundle message = (Bundle) all[i];
            String text = str(message.getCharSequence("text"), TEXT_MAX);
            if (text.isEmpty()) continue;
            String sender = str(message.getCharSequence("sender"), 100);
            if (sender.isEmpty()) {
                Bundle person = message.getBundle("sender_person");
                if (person != null) sender = str(person.getCharSequence("name"), 100);
            }
            if (out.length() > 0) out.append('\n');
            out.append(sender.isEmpty() ? text : sender + ": " + text);
        }
        return str(out, BIG_MAX);
    }

    private String appLabel(String pkg) {
        try {
            PackageManager packages = context.getPackageManager();
            CharSequence label = packages.getApplicationLabel(packages.getApplicationInfo(pkg, 0));
            return label == null ? pkg : label.toString();
        } catch (PackageManager.NameNotFoundException | RuntimeException unknown) {
            return pkg;
        }
    }

    private static String str(CharSequence text, int max) {
        if (text == null) return "";
        String value = text.toString().trim();
        return value.length() > max ? value.substring(0, max - 1) + "…" : value;
    }
}
