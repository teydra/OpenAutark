// Owns: the Reply field on a chat's notification (AppNotices, Android's direct reply): the typed text goes to that chat over
// its own company's link, whichever company is open (NoticeLine) – the same line as one typed in the app – and the notification goes once the PC took it.
// No link, or the PC refused: the notification stays and says so with the typed words; if gone or replaced,
// a separate notice keeps those words with no Reply action. Never: sends an empty line, or to a chat other than its own.
package com.teydralab.autark.android;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import com.teydralab.autark.android.phoneuse.UseLink;

public final class NoticeReply extends BroadcastReceiver {
    static final String INSTANCE = "autark.replyInstance";
    private static final String CHAT = "conversationId", REF = "chatRef", PUBLISHED = "roomPublished", TAG = "tag", TEXT = "reply";

    /** The Reply action of the chat `conversationId`'s notice under `tag`; `chatRef` stays that chat's when its number changes. */
    static Notification.Action action(Context app, String conversationId, String chatRef, String tag, String instance, String roomPublished) {
        // Extras alone do not distinguish PendingIntents. An old action must not acquire a newer notice's target.
        Intent intent = new Intent(app, NoticeReply.class).setAction("autark.reply." + instance)
                .putExtra(CHAT, conversationId).putExtra(REF, chatRef).putExtra(TAG, tag).putExtra(INSTANCE, instance)
                .putExtra(PUBLISHED, roomPublished);
        PendingIntent send = PendingIntent.getBroadcast(app, 0, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE); // mutable: Android writes the typed text into it
        String label = roomPublished == null ? "Reply" : "Reply to company";
        RemoteInput input = new RemoteInput.Builder(TEXT).setLabel(label).build();
        return new Notification.Action.Builder(null, label, send).addRemoteInput(input).setAllowGeneratedReplies(false).build();
    }

    @Override public void onReceive(Context context, Intent intent) {
        Bundle typed = RemoteInput.getResultsFromIntent(intent);
        CharSequence text = typed == null ? null : typed.getCharSequence(TEXT);
        String conversationId = intent.getStringExtra(CHAT), tag = intent.getStringExtra(TAG);
        UseLink link = AppNotices.link(NoticeTag.company(tag));
        if (conversationId == null || text == null || text.toString().trim().isEmpty()) return;
        Context app = context.getApplicationContext();
        String instance = intent.getStringExtra(INSTANCE);
        if (link == null) { AppNotices.replied(app, tag, instance, "Not sent: " + text); return; }
        // Keep the receiver alive for the reply, with room to update the notice before its broadcast limit.
        PendingResult pending = goAsync();
        Handler main = new Handler(Looper.getMainLooper());
        NoticeLine.send(link.pinned(), intent.getStringExtra(REF), intent.getStringExtra(PUBLISHED), text.toString(), timeout -> {
            main.postDelayed(timeout, 8_000);
            return () -> main.removeCallbacks(timeout);
        }, end -> {
            try {
                AppNotices.replied(app, tag, instance, end == NoticeLine.End.SENT ? null :
                        (end == NoticeLine.End.NOT_SENT ? "Not sent: " : "Maybe not sent: ") + text);
            } finally { pending.finish(); }
        });
    }
}
