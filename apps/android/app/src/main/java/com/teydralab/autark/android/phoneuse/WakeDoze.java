// Owns: Android's side of a nap of "Hey Autark" (WakeRhythm has its course): the exact alarm of its looks, the processor held while one
// runs, the charger, the sensors, and the memory of the week's hours (WakeHabit), which stays in this phone's own settings.
// TodoButton asks at each of its looks (follow) and says when the words were heard and something was asked. Main thread.
// Never: the microphone, or whether anything of Autark is under way (Bubble.idle).
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.os.BatteryManager;
import android.os.Handler;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

import java.util.Calendar;

final class WakeDoze implements WakeRhythm.Phone {
    /** What only the bubble knows. */
    interface Bubble {
        /** The phone is dark and locked, the listener listens there, and nothing of Autark is under way. */
        boolean idle();
        /** Autark itself keeps the processor up, so that the PC reaches the dark phone (Awake). */
        boolean kept();
        /** A nap ended by itself: look at everything now (TodoButton.followWake), before this returns. */
        void look();
        /** The listener's microphone cannot be had after a nap: as if it had lost it. */
        void lost();
    }

    private static final String HOURS = "wake_hours", POOR = "wake_nap_poor";
    /** A phone that naps badly is not tried again for so long: Android, or its battery settings, may have changed by then. */
    private static final long POOR_MS = 3 * 24 * 3_600_000L;
    /** Longer than any look; it ends by itself should one never come back. */
    private static final long HELD_MS = 10_000;

    private final Context context;
    private final Handler main;
    private final SharedPreferences kept;
    private final Bubble bubble;
    private final WakeHabit habit;
    private final WakeRhythm rhythm;
    private final WakeAlarm alarm;
    private final WakeSense sense;
    private final PowerManager.WakeLock held;

    WakeDoze(Context context, Handler main, SharedPreferences kept, Bubble bubble) {
        this.context = context;
        this.main = main;
        this.kept = kept;
        this.bubble = bubble;
        this.habit = new WakeHabit(kept.getString(HOURS, null));
        WakeNap.soon = 1_000 * new java.io.File(context.getFilesDir(), "soon").length(); // THROWAWAY: as many bytes, as many seconds; no file: 0
        if (WakeNap.soon > 0) log("TestNap: naps after " + WakeNap.soon / 1_000 + " s"); // THROWAWAY
        this.held = context.getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "autark:nap");
        this.held.setReferenceCounted(false);
        long ago = System.currentTimeMillis() - kept.getLong(POOR, 0);
        this.rhythm = new WakeRhythm(this, ago >= 0 && ago < POOR_MS);
        this.alarm = new WakeAlarm(context, WakeAlarm.LOOK, true, rhythm::rang);
        this.sense = new WakeSense(context, main, rhythm::stir);
    }

    /** Each look of the bubble: whether its listener naps, so that the processor may sleep. `on`: it may listen (WakeWhen.may) – switched off or
     *  put away nobody could call it, and the bubble looks too rarely to say that nobody was there, so no hour is learned.
     *  `used`: the phone is unlocked – a display that a message lit up says nothing about anybody being there. */
    boolean follow(WakeWord listens, boolean on, boolean used) {
        if (on) hour(); else learn(-1);
        if (on && used) habit.saw(WakeHabit.TOUCHED);
        sense.on(listens != null && alone());
        return rhythm.follow(listens);
    }

    /** When the bubble has to look for a nap to begin; Long.MAX_VALUE: none is due. */
    long due() { return rhythm.due(); }

    boolean naps() { return rhythm.napping(); }

    /** The words were heard. The bubble holds the processor from here on. */
    void heard() { rhythm.called(); }

    /** And something was asked behind them: only that makes it an hour somebody needs, a wrong start does not. */
    void asked() {
        hour();
        habit.saw(WakeHabit.CALLED);
    }

    void close() {
        rhythm.close();
        sense.on(false);
        alarm.close();
    }

    private void hour() {
        Calendar now = Calendar.getInstance();
        learn(WakeHabit.slot(now.get(Calendar.DAY_OF_WEEK) - Calendar.SUNDAY, now.get(Calendar.HOUR_OF_DAY)));
    }

    private void learn(int slot) {
        if (habit.at(slot)) kept.edit().putString(HOURS, habit.save()).apply();
    }

    @Override public long now() { return SystemClock.elapsedRealtime(); }

    @Override public long ran() { return SystemClock.uptimeMillis(); }

    @Override public boolean alone() { return bubble.idle() && !charging() && WakeAlarm.exact(context); }

    @Override public boolean kept() { return bubble.kept(); }

    private boolean charging() {
        Intent battery = context.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED)); // Android keeps the last one: nothing is registered
        return battery == null || battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0;
    }

    @Override public boolean dim() { return sense.dim(); }

    @Override public float need() {
        hour();
        return habit.need();
    }

    @Override public void ring(long at) { alarm.at(at); }

    @Override public void awake(boolean on) {
        if (on) held.acquire(HELD_MS);
        else if (held.isHeld()) held.release();
    }

    @Override public void main(Runnable then) { main.post(then); }

    @Override public void woke() { bubble.look(); }

    @Override public void lost() { bubble.lost(); }

    @Override public void poor() { kept.edit().putLong(POOR, System.currentTimeMillis()).apply(); }

    @Override public void log(String line) { Log.i("autark", "Hey Autark: " + line); }
}
