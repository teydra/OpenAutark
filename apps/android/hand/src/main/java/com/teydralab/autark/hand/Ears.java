// Owns: Android's notification listener for Autark. It passes each notification on. Never: keeps or judges one.
package com.teydralab.autark.hand;

import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

public final class Ears extends NotificationListenerService {
    static volatile Ears now;

    @Override public void onListenerConnected() { now = this; Line.changed(this); }

    @Override public void onListenerDisconnected() { gone(); }

    @Override public void onDestroy() { gone(); super.onDestroy(); }

    @Override public void onNotificationPosted(StatusBarNotification posted) {
        if (posted != null) Line.tell(HandCode.POSTED, (out) -> posted.writeToParcel(out, 0));
    }

    @Override public void onNotificationRemoved(StatusBarNotification removed) {
        if (removed != null) Line.tell(HandCode.REMOVED, (out) -> removed.writeToParcel(out, 0));
    }

    private void gone() {
        if (now != this) return;
        now = null;
        Line.changed(this);
    }
}
