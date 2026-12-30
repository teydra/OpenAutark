package com.autark.trial;

import android.service.notification.NotificationListenerService;
import android.util.Log;

public final class Ears extends NotificationListenerService {
    @Override public void onListenerConnected() { Log.i("TRIAL", "hand listener connected"); }
}
