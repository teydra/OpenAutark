// Owns: the one alarm of "Hey Autark" (task 2.1.171): on the locked phone whose PC stays away and whose microphone is not open – it
// went, or another app has it – the processor sleeps, and with it every timer of the app. Only Android's alarm clock still wakes it, a
// few times an hour, for one try to reach the PC and to get the microphone back (TodoButton.wakeTry). WakePace says when; at() is asked at every look and speaks to Android only when that changed.
// Never: decides when, holds the processor (Android does until rang returned, then followWake), or rings for anybody to hear.
package com.teydralab.autark.android.phoneuse;

import android.annotation.SuppressLint;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;

final class WakeAlarm {
    private static final String RINGS = "com.teydralab.autark.android.HEY_AUTARK_TRY";

    private final Context context;
    private final BroadcastReceiver receiver;
    /** What Android sends when it rings; null until the first alarm: most phones never need one. */
    private PendingIntent ring;
    private long at = WakePace.NONE;

    /** `rang` runs on the main thread each time it rang. */
    WakeAlarm(Context context, Runnable rang) {
        this.context = context;
        this.receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context from, Intent intent) {
                at = WakePace.NONE;
                rang.run();
            }
        };
    }

    /** Main thread: it rings at `time` (SystemClock.elapsedRealtime), WakePace.NONE: not at all. */
    @SuppressLint("UnspecifiedRegisterReceiverFlag") // before Android 13 there is no such flag: another app that sends it only makes the phone try once
    void at(long time) {
        if (time == at) return;
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        at = time;
        if (time == WakePace.NONE) {
            alarms.cancel(ring);
            return;
        }
        if (ring == null) {
            IntentFilter filter = new IntentFilter(RINGS);
            if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
            else context.registerReceiver(receiver, filter);
            ring = PendingIntent.getBroadcast(context, 0, new Intent(RINGS).setPackage(context.getPackageName()),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        }
        alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, time, ring); // the same ring: it takes the place of the one before
    }

    /** The service goes: no alarm and no receiver stays. */
    void close() {
        at(WakePace.NONE);
        if (ring != null) context.unregisterReceiver(receiver);
        ring = null;
    }
}
