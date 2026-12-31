// Owns: the notification that asks the person to turn phone use on – "Let the AI use this phone": one tap opens the guided screen
// (UseDisclosure), which goes on at the step that is missing. Owner/Konrad 24.11.2026 (#821; the AI asked
// three times on the S9 and the person saw nothing): the notification is ongoing (PhoneUseAsk, ID 4107, own heads-up
// channel) – a swipe does not remove it, a tap does, or phone use being on and agreed – and posted on every AI request (no
// ten-minute throttle); with Autark open in front the large card (PhoneUseCard) comes besides. Not at all where phone use is
// not possible (Google Play's app). Never: turns anything on itself, or sends the person to the settings before the disclosure.
package com.teydralab.autark.android.phoneuse;

import android.app.Notification;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import com.teydralab.autark.android.PhoneUseAsk;
import com.teydralab.autark.android.PhoneUseAskRule;

public final class EnablePrompt {
    private EnablePrompt() {}

    /** Every AI request while phone use is off or not agreed (any thread): the ongoing notification – the same id again
     * changes nothing and alerts once – and, with Autark open in front, the large card. */
    public static void show(Context context) {
        if (!UseConsent.possible(context)) return;
        Context app = context.getApplicationContext();
        PendingIntent guide = PendingIntent.getActivity(context, 1, new Intent(context, UseDisclosure.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String text = PhoneUseAskRule.prompt(UseConsent.agreed(app), UseConsent.available(app));
        PhoneUseAsk.post(app, PhoneUseAsk.ID, PhoneUseAsk.builder(app).setContentTitle(PhoneUseAskRule.TITLE).setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text)).setContentIntent(guide).build()); // not allowed to notify: the card shows in the open app
        PhoneUseAsk.card(app);
    }
}
