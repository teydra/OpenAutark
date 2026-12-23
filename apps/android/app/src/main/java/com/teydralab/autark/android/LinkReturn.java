// Owns: the way back after a restart of the phone (BOOT_COMPLETED: once the person unlocked it the first time) and after an
// update of the app (MY_PACKAGE_REPLACED): the current company's link opens without the app being opened (MainActivity.linkBehind),
// and the phone's own agents go on (phonepc/PhonePc.back).
// Phone use brings it back as well, also when Android ended the app (phoneuse/UseService.onServiceConnected). After a force
// stop Android sends nothing until the person opens the app.
// Never: decides whether a link may open (LinkRule) or the agents may start (phonepc/BackRule), retries, or sets an alarm.
package com.teydralab.autark.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import com.teydralab.autark.android.phonepc.PhonePc;

public final class LinkReturn extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) return;
        try { MainActivity.linkBehind(context); }
        finally { PhonePc.back(context); } // the agents that run on this phone, if they were on: they need no link, so a fault there does not keep them away
    }
}
