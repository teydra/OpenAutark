// Owns: the sensors behind a nap of "Hey Autark" (WakeRhythm), read only while the phone is dark, locked and left alone: somebody lifts it
// or walks with it (`somebody`: tilt, significant motion), it is moved a little (`moved`: the accelerometer), and whether light falls on it
// (dim). Tilt and significant motion wake a sleeping phone by themselves where it has them; the accelerometer and the light do not, their
// values arrive when the next look wakes it, a few seconds later at most. A phone without a light sensor counts as lit: it naps only at
// hours that nobody needs. Nothing is kept or sent.
// Never: decides about the nap (WakeNap), or needs a permission.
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
    /** Up to so many lux it is dark around the phone: a bedroom at night, a phone on its face. */
    static final float DARK_LUX = 3;
    /** Android's TYPE_WAKE_UP_TILT_DETECTOR, which has no public name: the phone was turned by 35 degrees. */
    private static final int TILT = 22;
    /** The accelerometer: a value each second, handed on in one go. */
    private static final int EVERY_US = 1_000_000, HANDED_US = 5_000_000;

    private final SensorManager sensors;
    private final Handler main;
    private final Runnable somebody, moved;
    private final WakeLay lay = new WakeLay();
    private boolean on;
    private float lux = Float.NaN;

    private final SensorEventListener listener = new SensorEventListener() {
        @Override public void onSensorChanged(SensorEvent event) {
            if (!on) return;
            int type = event.sensor.getType();
            if (type == Sensor.TYPE_LIGHT) lux = event.values[0];
            else if (type == TILT) somebody.run();
            else if (lay.moved(event.values[0], event.values[1], event.values[2])) moved.run();
        }

        @Override public void onAccuracyChanged(Sensor sensor, int accuracy) { }
    };

    private final TriggerEventListener walks = new TriggerEventListener() {
        @Override public void onTrigger(TriggerEvent event) {
            if (!on) return;
            sensors.requestTriggerSensor(this, event.sensor); // it tells once per request
            somebody.run();
        }
    };

    /** Both run on the main thread, each time. */
    WakeSense(Context context, Handler main, Runnable somebody, Runnable moved) {
        this.sensors = context.getSystemService(SensorManager.class);
        this.main = main;
        this.somebody = somebody;
        this.moved = moved;
    }

    /** Main thread, each look: whether the phone is left alone. */
    void on(boolean alone) {
        if (alone == on || sensors == null) return;
        on = alone;
        Sensor walk = sensors.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION);
        if (!alone) {
            sensors.unregisterListener(listener);
            if (walk != null) sensors.cancelTriggerSensor(walks, walk);
            lay.forget();
            lux = Float.NaN;
            return;
        }
        Sensor light = sensors.getDefaultSensor(Sensor.TYPE_LIGHT), gravity = sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        if (light != null) sensors.registerListener(listener, light, SensorManager.SENSOR_DELAY_NORMAL, main);
        if (gravity != null) sensors.registerListener(listener, gravity, EVERY_US, HANDED_US, main);
        for (Sensor one : sensors.getSensorList(Sensor.TYPE_ALL)) {
            if (one.getType() != TILT || !one.isWakeUpSensor()) continue;
            sensors.registerListener(listener, one, SensorManager.SENSOR_DELAY_NORMAL, main);
            break;
        }
        if (walk != null) sensors.requestTriggerSensor(walks, walk);
    }

    boolean dim() { return lux <= DARK_LUX; }
}
