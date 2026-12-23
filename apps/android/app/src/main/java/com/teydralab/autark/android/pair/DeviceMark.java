// Owns: reading what makes this device the same one after a reinstall – ANDROID_ID, which Android gives per device, user and
// signing key and keeps until a factory reset, with this app's name: two of our apps on one phone are both in use and stay
// two entries – and handing it on as a mark only (AboutPhone.mark: hashed).
// Never: stores, logs or sends the value itself, or shows it.
package com.teydralab.autark.android.pair;

import android.annotation.SuppressLint;
import android.content.Context;
import android.provider.Settings;
import com.teydralab.autark.android.relay.AboutPhone;

public final class DeviceMark {
    private DeviceMark() {}

    /** This device's mark, or null when Android names none. */
    @SuppressLint("HardwareIds") // one device is one entry in its companies' lists: that is what the value is for
    public static String of(Context context) {
        try {
            String id = Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ANDROID_ID);
            return id == null || id.isEmpty() ? null : AboutPhone.mark(id + "|" + context.getPackageName());
        } catch (RuntimeException error) { return null; } // without a mark the phone pairs as before
    }
}
