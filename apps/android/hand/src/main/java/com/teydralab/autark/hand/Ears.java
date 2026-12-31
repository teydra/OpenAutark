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
        tell(HandCode.POSTED, posted);
    }

    @Override public void onNotificationRemoved(StatusBarNotification removed) {
        tell(HandCode.REMOVED, removed);
    }

    private static void tell(int code, StatusBarNotification one) {
        if (one == null) return;
        if (Line.tell(code, (out) -> { out.writeString(one.getKey()); out.writeTypedObject(one, 0); })) return;
        Line.tell(code, (out) -> { out.writeString(one.getKey()); out.writeInt(0); });
    }

    private void gone() {
        if (now != this) return;
        now = null;
        Line.changed(this);
    }
}
