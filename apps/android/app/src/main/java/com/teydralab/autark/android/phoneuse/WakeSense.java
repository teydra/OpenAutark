// Owns: movement during the screen-off countdown. No sensors while resting. No readings leave the phone.
// Tilt and significant motion where available; a non-waking accelerometer also catches a shake in place.
// Never: starts listening, opens a microphone, or wakes the phone after the countdown.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.hardware.TriggerEvent;
import android.hardware.TriggerEventListener;
import android.os.Handler;

final class WakeSense {
    private static final int TILT = 22; // Android wake-up tilt detector
    private final SensorManager sensors;
    private final Handler main;
    private final Runnable activity;
    private final Sensor tilt, walk, acceleration;
    private boolean on;
    private WakeRest.Shake shake;

    private final SensorEventListener movement = new SensorEventListener() {
        @Override public void onSensorChanged(SensorEvent event) {
            if (!on) return;
            if (event.sensor == tilt || (event.sensor == acceleration
                    && shake.sample(event.timestamp, event.values[0], event.values[1], event.values[2]))) activity.run();
        }

        @Override public void onAccuracyChanged(Sensor sensor, int accuracy) { }
    };

    private final TriggerEventListener walks = new TriggerEventListener() {
        @Override public void onTrigger(TriggerEvent event) {
            if (!on) return;
            sensors.requestTriggerSensor(this, event.sensor);
            activity.run();
        }
    };

    WakeSense(Context context, Handler main, Runnable activity) {
        this.sensors = context.getSystemService(SensorManager.class);
        this.main = main;
        this.activity = activity;
        Sensor found = null;
        if (sensors != null) for (Sensor one : sensors.getSensorList(Sensor.TYPE_ALL))
            if (one.getType() == TILT && one.isWakeUpSensor()) { found = one; break; }
        tilt = found;
        walk = sensors == null ? null : sensors.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION);
        acceleration = sensors == null ? null : sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER, false);
    }

    /** Main thread. Movement only postpones the deadline: the scheduled check will see the new one. */
    void on(boolean counting) {
        if (counting == on || sensors == null) return;
        on = counting;
        if (!on) {
            sensors.unregisterListener(movement);
            if (walk != null) sensors.cancelTriggerSensor(walks, walk);
            shake = null;
            return;
        }
        shake = new WakeRest.Shake();
        boolean tilts = tilt != null && sensors.registerListener(movement, tilt, SensorManager.SENSOR_DELAY_NORMAL, main);
        boolean walksOn = walk != null && sensors.requestTriggerSensor(walks, walk);
        // No batching: a shake just before the deadline must not wait in a sensor FIFO until after rest.
        boolean shakes = acceleration != null && sensors.registerListener(movement, acceleration, 50_000, main);
        android.util.Log.i("autark", "Hey Autark: motion sensors: tilt " + tilts + ", walk " + walksOn + ", shake " + shakes);
    }
}
