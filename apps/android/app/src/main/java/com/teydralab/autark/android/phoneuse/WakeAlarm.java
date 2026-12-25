// Owns: the one alarm of "Hey Autark" (task 2.1.171): on the locked phone whose PC stays away and whose microphone is not open – it
// went, or another app has it – the processor sleeps, and with it every timer of the app. Only Android's alarm clock still wakes it, a
// few times an hour, for one try to reach the PC and to get the microphone back (TodoButton.wakeTry). WakePace says when; at() is asked at every look and speaks to Android only when that changed.
// A second one rings exactly, for the looks of a nap (WakeRhythm). Android allows that where Autark is exempt from saving battery.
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
import android.os.PowerManager;

final class WakeAlarm {
    static final String TRY = "com.teydralab.autark.android.HEY_AUTARK_TRY", LOOK = "com.teydralab.autark.android.HEY_AUTARK_LOOK";

    private final Context context;
    private final String name;
    private final boolean exactly;
    private final BroadcastReceiver receiver;
    /** What Android sends when it rings; null until the first alarm: most phones never need one. */
    private PendingIntent ring;
    private long at = WakePace.NONE;

    /** `rang` runs on the main thread each time it rang; `exactly`: to the second, only while exact() holds. */
    WakeAlarm(Context context, String name, boolean exactly, Runnable rang) {
        this.context = context;
        this.name = name;
        this.exactly = exactly;
        this.receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context from, Intent intent) {
                at = WakePace.NONE;
                rang.run();
            }
        };
    }

    /** Whether Android rings exactly, in its deepest sleep too, and as often as asked. */
    static boolean exact(Context context) {
        PowerManager power = context.getSystemService(PowerManager.class);
        return power != null && power.isIgnoringBatteryOptimizations(context.getPackageName());
    }

    /** Main thread: it rings at `time` (SystemClock.elapsedRealtime), WakePace.NONE: not at all. */
    @SuppressLint({"UnspecifiedRegisterReceiverFlag", "MissingPermission", "ScheduleExactAlarm"}) // exact() is the permission; before Android 13 there is no such flag: another app that sends it only makes the phone try once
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
            IntentFilter filter = new IntentFilter(name);
            if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
            else context.registerReceiver(receiver, filter);
            ring = PendingIntent.getBroadcast(context, 0, new Intent(name).setPackage(context.getPackageName()),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        }
        // the same ring: it takes the place of the one before
        if (!exactly) alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, time, ring);
        else try {
            alarms.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, time, ring);
        } catch (SecurityException taken) { // the exemption went a moment ago: it rings late once, and exact() says no from then on
            alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, time, ring);
        }
    }

    /** The service goes: no alarm and no receiver stays. */
    void close() {
        at(WakePace.NONE);
        if (ring != null) context.unregisterReceiver(receiver);
        ring = null;
    }
}
