// Owns: what tells beside the screen that somebody is at the dark phone, for the rest of "Hey Autark" (WakeRest): it is lifted (tilt), it is
// carried (significant motion), or its cable goes in or out. Each of them wakes a sleeping phone by itself, where it has the sensor – which
// ones it has the phone's log says, and `lifts` for the words that promise a lift; the processor stays on until `somebody` returned. Only
// while the phone is dark. Nothing is kept or sent.
// Never: decides about the rest, or needs a permission.
package com.teydralab.autark.android.phoneuse;

import android.annotation.SuppressLint;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.hardware.TriggerEvent;
import android.hardware.TriggerEventListener;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import java.util.function.Consumer;

final class WakeSense {
    /** Android's TYPE_WAKE_UP_TILT_DETECTOR, which has no public name: the phone was turned by 35 degrees. */
    private static final int TILT = 22;

    private final Context context;
    private final SensorManager sensors;
    private final Handler main;
    private final Consumer<String> somebody;
    private final Sensor tilt, walk; // null: this phone has none
    private boolean on, lifts;

    private final SensorEventListener tilts = new SensorEventListener() {
        @Override public void onSensorChanged(SensorEvent event) { if (on) somebody.accept("the phone was lifted"); }

        @Override public void onAccuracyChanged(Sensor sensor, int accuracy) { }
    };

    private final TriggerEventListener walks = new TriggerEventListener() {
        @Override public void onTrigger(TriggerEvent event) {
            if (!on) return;
            sensors.requestTriggerSensor(this, event.sensor); // it tells once per request
            somebody.accept("the phone is carried");
        }
    };

    private final BroadcastReceiver cable = new BroadcastReceiver() {
        @Override public void onReceive(Context from, Intent intent) {
            if (on) somebody.accept(Intent.ACTION_POWER_CONNECTED.equals(intent.getAction()) ? "the charger came" : "the charger went");
        }
    };

    /** `somebody` runs on the main thread, each time, with what told of it. */
    WakeSense(Context context, Handler main, Consumer<String> somebody) {
        this.context = context;
        this.sensors = context.getSystemService(SensorManager.class);
        this.main = main;
        this.somebody = somebody;
        WakeRest.soon = 1_000 * new java.io.File(context.getFilesDir(), "soon").length(); // THROWAWAY
        if (WakeRest.soon > 0) android.util.Log.i("autark", "TestRest: rests after " + WakeRest.soon / 1_000 + " s");
        Sensor found = null;
        if (sensors != null) for (Sensor one : sensors.getSensorList(Sensor.TYPE_ALL)) if (found == null && one.getType() == (new java.io.File(context.getFilesDir(), "feel").exists() ? Sensor.TYPE_PROXIMITY : TILT) && one.isWakeUpSensor()) found = one;
        this.tilt = found;
        this.walk = sensors == null ? null : sensors.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION);
        this.lifts = tilt != null;
    }

    /** Whether lifting this phone is felt while it sleeps: only then may the row and the notice promise it. */
    boolean lifts() { return lifts || new java.io.File(context.getFilesDir(), "lifts").exists(); } // THROWAWAY: a phone with the sensor

    /** Main thread, each look: whether the phone is dark and "Hey Autark" may rest there. */
    @SuppressLint("UnspecifiedRegisterReceiverFlag") // before Android 13 there is no such flag, and only the system sends these
    void on(boolean dark) {
        if (dark == on) return;
        on = dark;
        if (!dark) {
            context.unregisterReceiver(cable);
            if (tilt != null) sensors.unregisterListener(tilts);
            if (walk != null) sensors.cancelTriggerSensor(walks, walk);
            return;
        }
        IntentFilter power = new IntentFilter(Intent.ACTION_POWER_CONNECTED);
        power.addAction(Intent.ACTION_POWER_DISCONNECTED);
        if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(cable, power, Context.RECEIVER_NOT_EXPORTED);
        else context.registerReceiver(cable, power);
        lifts = tilt != null && sensors.registerListener(tilts, tilt, SensorManager.SENSOR_DELAY_NORMAL, main);
        boolean walked = walk != null && sensors.requestTriggerSensor(walks, walk);
        android.util.Log.i("autark", "Hey Autark: the dark phone feels: tilt " + (lifts ? "yes" : tilt == null ? "no sensor" : "refused")
                + ", motion " + (walked ? "yes" : walk == null ? "no sensor" : "refused"));
    }

    /** On the charger, by what Android last said of the battery: nothing is registered for it. */
    static boolean charging(Context context) {
        Intent battery = context.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        return battery == null || battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0;
    }
}
