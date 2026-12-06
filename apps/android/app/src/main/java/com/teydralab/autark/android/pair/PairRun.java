// Owns: one pairing with the company a code names (identity-sync P5: a Company ID or My ID) on its own thread, its texts on
// PairScreens' wait level ("Finding a device of the company…", then "Joining <company> as <person>'s device – accept it …"
// with the 4-digit code) and, when it fails, the reason back on the level the code came from. The finished pairing goes to
// the caller on the main thread. Never: stores the pairing, retries by itself, or reports anything after cancel().
package com.teydralab.autark.android.pair;

import android.app.Activity;
import android.os.Build;
import com.teydralab.autark.android.BuildConfig;
import com.teydralab.autark.android.ConnectionAddress;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.io.IOException;
import java.util.function.Consumer;

public final class PairRun {
    private PairRun() {}

    /** Starts the pairing; done gets the pairing on the main thread, or null when it failed (PairScreens then shows why). */
    public static PhoneConnection.Pairing start(Activity activity, String code, Consumer<PhoneConnection.Paired> done) {
        PhoneConnection.Pairing running = new PhoneConnection.Pairing();
        PairScreens.status("Finding a device of the company through Autark's meeting server…");
        String name = (Build.MANUFACTURER + " " + Build.MODEL).trim();
        new Thread(() -> {
            PhoneConnection.Paired paired = null;
            String reason = null;
            try {
                // Trace preview only: use a local meeting fixture over adb reverse, not the public relay.
                String relay = BuildConfig.PHONE_SYNC_LOOPBACK ? "ws://127.0.0.1:48787" : ConnectionAddress.DEFAULT_RELAY;
                paired = PhoneConnection.pair(relay, code, name, running, (digits, pcName, joining) ->
                        PairScreens.status(joining + " – accept it where the same code shows.\n" + digits));
            } catch (IOException error) {
                reason = error.getMessage() == null ? "Pairing failed." : error.getMessage();
            }
            PhoneConnection.Paired result = paired;
            String why = reason;
            activity.runOnUiThread(() -> {
                if (running.cancelled()) return;
                if (result == null) PairScreens.failed(why);
                done.accept(result);
            });
        }, "autark-pair").start();
        return running;
    }
}
