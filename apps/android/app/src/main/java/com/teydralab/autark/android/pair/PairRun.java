// Owns: one pairing with the company a code names (identity-sync P5: a Company ID or My ID) on its own thread, its texts on
// PairScreens' wait level ("Finding a device of the company…", then "Joining <company> as <person>'s device. Type this code
// on <device>.", after nine typed digits or an opened link "Type this code on your other device." alone, with the code; an older device shows its own, which the person accepts there and, after nine typed digits or an opened link,
// first types here: CodeCheck) and, when it fails, the reason back on the level the code came from. The finished pairing goes to
// the caller on the main thread. run() is the pairing itself, also for a tap on "Add to this phone" (CompanyOffers).
// Never: stores the pairing, retries by itself, or shows anything after cancel().
package com.teydralab.autark.android.pair;

import android.app.Activity;
import android.os.Build;
import android.os.SystemClock;
import com.teydralab.autark.android.ConnectionAddress;
import com.teydralab.autark.android.relay.CodeCheck;
import com.teydralab.autark.android.relay.CodeWords;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.io.IOException;
import java.util.List;
import java.util.function.BiConsumer;
import java.util.function.Consumer;

public final class PairRun {
    private PairRun() {}

    /** Starts the pairing (code: PairTarget's text; accounts: the ones on this phone, to pick from when the code is a Company ID; have: the companies it holds, HeldCompanies); done gets the pairing on the main thread, or null when it failed (PairScreens then shows why). */
    public static PhoneConnection.Pairing start(Activity activity, String code, List<String> accounts, List<String> have, Consumer<PhoneConnection.Paired> done) {
        PairScreens.Again back = PairScreens.tapped(code); // the company deleted from this phone: who joins is known
        PhoneConnection.Pairing running = new PhoneConnection.Pairing();
        running.have = have;
        running.mark = DeviceMark.of(activity);
        if (back != null) running.comesBack(back.paired, back.at);
        running.whoJoins = () -> {
            if (back != null && back.person != null) running.choose(back.person, false);
            else activity.runOnUiThread(() -> { if (!running.cancelled()) PairScreens.whoJoins(accounts, running::choose); });
        };
        PairScreens.status("Finding a device of the company through Autark's meeting server…");
        run(back == null ? ConnectionAddress.DEFAULT_RELAY : back.paired.relay, code, back == null ? null : back.name, running, new PhoneConnection.Codes() {
            private volatile boolean typed;
            @Override public void code(String digits, String pcName, String joining) {
                PairScreens.joining(back != null ? "Press Accept on one of your devices in " + back.name + "."
                        : typed ? joining + ". Now press Accept on " + pcName + "." : CodeWords.same(joining), digits);
            }
            @Override public void type(String digits, String pcName, String joining) {
                PairScreens.joining(back != null ? CodeWords.again(back.name) : CodeWords.waits(pcName, joining), digits);
            }
            @Override public void check(CodeCheck check) {
                typed = true;
                activity.runOnUiThread(() -> { if (!running.cancelled()) PairScreens.check(check); });
            }
        }, (paired, why) -> activity.runOnUiThread(() -> {
                    if (running.cancelled()) return;
                    if (paired == null) PairScreens.failed(why);
                    done.accept(paired);
                }));
        return running;
    }

    /** The pairing on a thread of its own; `done` hears there the pairing, or null and why not. `company`: its name where it is known before. */
    public static void run(String relay, String code, String company, PhoneConnection.Pairing running, PhoneConnection.Codes codes, BiConsumer<PhoneConnection.Paired, String> done) {
        running.clock = SystemClock::elapsedRealtime;
        new Thread(() -> {
            PhoneConnection.Paired paired = null;
            String why = null;
            try { paired = PhoneConnection.pair(relay, code, (Build.MANUFACTURER + " " + Build.MODEL).trim(), running, codes); }
            catch (IOException error) {
                why = company != null && running.nobody ? "No device of " + company + " is online. Turn one on to add it."
                        : error.getMessage() == null ? "Pairing failed." : error.getMessage();
            } catch (RuntimeException error) { why = "Pairing failed."; }
            done.accept(paired, why);
        }, "autark-pair").start();
    }
}
