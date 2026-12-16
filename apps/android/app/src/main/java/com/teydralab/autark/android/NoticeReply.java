// Owns: the Reply field on a chat's notification (AppNotices, Android's direct reply): the typed text goes to that chat over
// the phone's link with messages.send {conversationId, body, clientId} – the same line as one typed in the app – and the
// notification goes once the PC took it. No link, or the PC refused: the notification stays (Android shows its own
// "sending" state until then) and its tap opens the app. Never: sends an empty line, or to a chat other than its own.
package com.teydralab.autark.android;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import com.teydralab.autark.android.phoneuse.UseLink;
import com.teydralab.autark.android.relay.Json;
import java.util.UUID;

public final class NoticeReply extends BroadcastReceiver {
    private static final String CHAT = "conversationId", TAG = "tag", TEXT = "reply";

    /** The Reply action of the chat `conversationId`'s notice under `tag`. */
    static Notification.Action action(Context app, String conversationId, String tag) {
        Intent intent = new Intent(app, NoticeReply.class).putExtra(CHAT, conversationId).putExtra(TAG, tag);
        PendingIntent send = PendingIntent.getBroadcast(app, ("reply\u001f" + conversationId).hashCode(), intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE); // mutable: Android writes the typed text into it
        RemoteInput input = new RemoteInput.Builder(TEXT).setLabel("Reply").build();
        return new Notification.Action.Builder(null, "Reply", send).addRemoteInput(input).setAllowGeneratedReplies(false).build();
    }

    @Override public void onReceive(Context context, Intent intent) {
        Bundle typed = RemoteInput.getResultsFromIntent(intent);
        CharSequence text = typed == null ? null : typed.getCharSequence(TEXT);
        String conversationId = intent.getStringExtra(CHAT), tag = intent.getStringExtra(TAG);
        UseLink link = UseLink.linked();
        if (conversationId == null || text == null || text.toString().trim().isEmpty() || link == null) return;
        Context app = context.getApplicationContext();
        link.call("messages.send", Json.map("conversationId", conversationId, "body", text.toString(), "clientId", "notice-" + UUID.randomUUID()), new UseLink.Answer() {
            @Override public void result(Object result) { AppNotices.cancel(app, tag); }
            @Override public void error(String message) { /* the notice stays; its tap opens the app */ }
        });
    }
}
