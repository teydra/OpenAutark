// Owns: a button on a to-do's notification that answers its ask (AppNotices puts up to three, the PC's `buttons`): the tap
// answers that to-do over its own company's link, whichever company is open, with tasks.finish {id, answer: {choice: label}} – the same line as a click in
// the app – and the notification goes once the PC took it. No link, or the PC refused: the notification stays, its tap
// opens the app. Never: answers by itself, or a to-do other than its own.
package com.teydralab.autark.android;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import com.teydralab.autark.android.phoneuse.UseLink;
import com.teydralab.autark.android.relay.Json;

public final class NoticeAnswer extends BroadcastReceiver {
    private static final String TASK = "taskId", LABEL = "label", TAG = "tag";

    /** The tap of one button: answers taskId with label, then takes the notice under tag away. */
    static PendingIntent tap(Context app, String taskId, String label, String tag) {
        Intent intent = new Intent(app, NoticeAnswer.class).putExtra(TASK, taskId).putExtra(LABEL, label).putExtra(TAG, tag);
        return PendingIntent.getBroadcast(app, (tag + "\u001f" + taskId + "\u001f" + label).hashCode(), intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override public void onReceive(Context context, Intent intent) {
        String taskId = intent.getStringExtra(TASK), label = intent.getStringExtra(LABEL), tag = intent.getStringExtra(TAG);
        UseLink link = AppNotices.link(NoticeTag.company(tag));
        if (taskId == null || label == null || link == null) return;
        Context app = context.getApplicationContext();
        link.call("tasks.finish", Json.map("id", taskId, "answer", Json.map("choice", label)), new UseLink.Answer() {
            @Override public void result(Object result) { AppNotices.cancel(app, tag); }
            @Override public void error(String message) { /* the notice stays; its tap opens the app */ }
        });
    }
}
