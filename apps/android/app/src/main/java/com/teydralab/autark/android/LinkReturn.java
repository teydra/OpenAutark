// Owns: the way back after a restart of the phone (BOOT_COMPLETED: once the person unlocked it the first time) and after an
// update of the app (MY_PACKAGE_REPLACED): the current company's link opens without the app being opened (MainActivity.linkBehind).
// Phone use brings it back as well, also when Android ended the app (phoneuse/UseService.onServiceConnected). After a force
// stop Android sends nothing until the person opens the app.
// Never: decides whether a link may open (LinkRule), retries, or sets an alarm.
package com.teydralab.autark.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class LinkReturn extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) return;
        MainActivity.linkBehind(context);
        // What else comes back by itself after a restart starts here (phonepc/PhonePc, its stage 4).
    }
}
