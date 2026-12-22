// Owns: one pairing with the company a code names (identity-sync P5: a Company ID or My ID) on its own thread, its texts on
// PairScreens' wait level ("Finding a device of the company…", then "Joining <company> as <person>'s device – accept it …"
// with the 4-digit code) and, when it fails, the reason back on the level the code came from. The finished pairing goes to
// the caller on the main thread. Never: stores the pairing, retries by itself, or reports anything after cancel().
package com.teydralab.autark.android.pair;

import android.app.Activity;
import android.os.Build;
import com.teydralab.autark.android.ConnectionAddress;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.io.IOException;
import java.util.List;
import java.util.function.Consumer;

public final class PairRun {
    private PairRun() {}

    /** Starts the pairing (accounts: the ones on this phone, to pick from when the code is a Company ID; have: the companies it holds, Companies.known); done gets the pairing on the main thread, or null when it failed (PairScreens then shows why). */
    public static PhoneConnection.Pairing start(Activity activity, String code, List<String> accounts, List<String> have, Consumer<PhoneConnection.Paired> done) {
        PhoneConnection.Pairing running = new PhoneConnection.Pairing();
        running.have = have;
        running.mark = DeviceMark.of(activity);
        running.whoJoins = () -> activity.runOnUiThread(() -> { if (!running.cancelled()) PairScreens.whoJoins(accounts, running::choose); });
        PairScreens.status("Finding a device of the company through Autark's meeting server…");
        String name = (Build.MANUFACTURER + " " + Build.MODEL).trim();
        new Thread(() -> {
            PhoneConnection.Paired paired = null;
            String reason = null;
            try {
                paired = PhoneConnection.pair(ConnectionAddress.DEFAULT_RELAY, code, name, running, (digits, pcName, joining) ->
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
