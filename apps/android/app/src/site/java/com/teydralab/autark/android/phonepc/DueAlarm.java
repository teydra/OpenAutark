package com.teydralab.autark.android.phonepc;

import android.app.ActivityManager;
import android.app.AlarmManager;
import android.app.ApplicationExitInfo;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import java.util.List;

/**
 * Android's alarm for the next work that is due on this phone. While no agent works the processor may sleep, and a timer in the
 * runtime stands still with it: without this a task for 7:00 would begin whenever something else wakes the phone. One alarm, always
 * for the time the runtime named last (PcRun.Watcher.due). It goes off in Doze too, and Android lets a service begin from it.
 * When it goes off the phone stays awake for a moment, long enough for the work to begin; from then on the runtime's own word holds
 * it (PhonePcService.awake). A runtime that is gone comes back for it as after a restart of the phone (PhonePc.back).
 * Owns: that alarm and that moment. Never: knows what is due, shows anything, or brings back what the person ended.
 */
public final class DueAlarm extends BroadcastReceiver {
    /** A runtime that is on begins due work within seconds. One that has to start needs its Linux first (PcRun holds the phone awake for that) and then the same seconds; one in a pause after failed starts the pause too, which stands still with the processor. */
    private static final long BEGINS = 60_000, STARTS = 180_000;
    /** In its Intent: when the alarm was set, for which time, and how long the processor had stood still by then. */
    private static final String SET = "set", AT = "at", STOOD = "stood";
    private static PowerManager.WakeLock moment; // kept here: one that nobody holds any more lets go when Java clears it away

    /** `at`: milliseconds since 1970, 0 for none. Takes the place of the one before; a time that has passed goes off at once. */
    static void set(Context context, long at) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent mine = PendingIntent.getBroadcast(context, 0, new Intent(context, DueAlarm.class).putExtra(SET, System.currentTimeMillis()).putExtra(AT, at).putExtra(STOOD, stood()), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (at <= 0) { alarms.cancel(mine); return; }
        try {
            if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) { alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, mine); return; }
        } catch (SecurityException refused) { Log.w("PhonePc", "no exact alarm", refused); } // taken back between the question and the call
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, mine); // Android 12: the person may take the exact ones away; this one comes some minutes late
    }

    @Override public void onReceive(Context context, Intent intent) {
        Context app = context.getApplicationContext();
        long now = System.currentTimeMillis(), set = intent.getLongExtra(SET, 0);
        boolean on = PhonePc.running() && PhonePc.last().state == PcRun.State.ON;
        if (moment == null) {
            moment = app.getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "autark:due");
            moment.setReferenceCounted(false);
        }
        moment.acquire(on ? BEGINS : STARTS + PhonePc.last().pause);
        Log.i("PhonePc", "the alarm went off " + (now - intent.getLongExtra(AT, now)) + " ms after its time; the processor stood still for " + (stood() - intent.getLongExtra(STOOD, 0)) / 1000 + " of the " + (now - set) / 1000 + " s since it was set");
        Log.i("PhonePc", "work is due: " + (on ? "the runtime hears it" : PhonePc.running() ? "the runtime is starting" : "the runtime is not there"));
        if (PhonePc.running()) PhonePc.tell(PcRun::due); // one that is only starting looks for due work itself
        else if (endedSince(app, set) || !PhonePc.back(app)) letGo();
    }

    /** Nothing begins: the phone may sleep again. Also when Android refuses the service only once it is there (PhonePcService). On the main thread, as the alarm itself. */
    static void letGo() { if (moment != null && moment.isHeld()) moment.release(); }

    /** How long the processor has stood still since the phone's start: one of the two clocks goes on in its sleep. */
    private static long stood() { return SystemClock.elapsedRealtime() - SystemClock.uptimeMillis(); }

    /** The person ended the app itself ("Stop" in Android's list of active apps): that holds until they open it, as after a force stop. */
    private static boolean endedSince(Context app, long set) {
        if (Build.VERSION.SDK_INT < 30) return false;
        List<ApplicationExitInfo> ends = app.getSystemService(ActivityManager.class).getHistoricalProcessExitReasons(null, 0, 0); // all Android kept: another process of the app may have ended after that
        for (ApplicationExitInfo end : ends) if (end.getReason() == ApplicationExitInfo.REASON_USER_REQUESTED && end.getTimestamp() > set) return true;
        return false;
    }
}
