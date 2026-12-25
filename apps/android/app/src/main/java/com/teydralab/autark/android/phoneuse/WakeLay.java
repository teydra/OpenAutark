// Owns: whether a phone that lay still was moved, from its accelerometer's values (m/s²): lifted, turned, or on a bed somebody turns
// over in. A lying phone feels gravity in one direction, to a few hundredths; a turn by 3 degrees shifts it by MOVED.
// Pure (WakeRhythmTest); one thread. Never: the sensor (WakeSense).
package com.teydralab.autark.android.phoneuse;

final class WakeLay {
    static final float MOVED = 0.5f;

    private float x, y, z;
    private boolean known;

    /** Whether it moved since the values before; where it lies now is what the next ones are held against. */
    boolean moved(float nowX, float nowY, float nowZ) {
        float dx = nowX - x, dy = nowY - y, dz = nowZ - z;
        boolean moved = known && dx * dx + dy * dy + dz * dz > MOVED * MOVED;
        if (!known || moved) {
            x = nowX;
            y = nowY;
            z = nowZ;
        }
        known = true;
        return moved;
    }

    /** The values stopped for a while: the next ones are new. */
    void forget() { known = false; }
}
