// Owns: the live ear as this phone can have it: the take's LiveEar with the model of the person's language, and when that model is
// fetched: by itself, once, over a network that is not metered (Wi-Fi), and never while somebody waits for it. Until it is there, on a
// phone with little memory, on a 32-bit one and for a language without a model, the ear says none() and the take goes on as without.
// Never: a sound from the microphone (the take feeds it), or a download over mobile data.
package com.teydralab.autark.android.phoneuse;

import android.app.ActivityManager;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.SystemClock;
import android.util.Log;
import com.teydralab.autark.android.UpdateFetch;
import java.io.File;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import org.vosk.LibVosk;
import org.vosk.LogLevel;

final class LiveEars {
    private static final String TAG = "AutarkLiveEar";
    /** The model needs about 300 MB; with less than this free, Android would close other apps for it. */
    private static final long MEMORY = 700L * 1024 * 1024;

    /** Guarded by the class. A model that came wrong is not fetched again before the app starts anew. */
    private static final Set<String> refused = new HashSet<>();
    private static boolean fetching;

    private LiveEars() {}

    /** One take's live ear, not started yet. `language`: what the person speaks (SpeechLang.tag). Back at once. */
    static LiveEar of(Context context, String language, LiveEar.Heard heard) {
        Context app = context.getApplicationContext();
        CommandWords commands = new CommandWords(Arrays.asList(language, "en"));
        return new LiveEar(new VoskEar(() -> model(app, language)), commands, heard, SystemClock::elapsedRealtime);
    }

    /** When "Hey Autark" is switched on, or the language changes: the model may come now, so that the first take has it. Back at once. */
    static void prepare(Context context, String language) {
        Context app = context.getApplicationContext();
        Thread look = new Thread(() -> model(app, language), "autark-ear-model");
        look.setDaemon(true);
        look.start();
    }

    /** The language's model when it is here and may be used now; else null, and it is fetched when it can be. Not the main thread. */
    private static File model(Context app, String language) {
        EarModels.Pack pack = EarModels.of(language);
        if (pack == null || !runs(app)) return null;
        EarModels models = new EarModels(new File(app.getNoBackupFilesDir(), "live-ear"));
        File ready = models.ready(pack);
        if (ready == null) fetch(app, models, pack);
        TestLink.log("ear model " + pack.name + (ready == null ? " missing" : " ready") + ", room " + room(app) + ", unmetered " + unmetered(app) + ", switch " + (TestLink.earOff ? "off" : "on"));
        if (TestLink.earOff) return null;
        return ready == null || !room(app) ? null : ready;
    }

    /** Whether Vosk itself is in this app for this processor, and the phone is none of the small ones. */
    private static boolean runs(Context app) {
        if (app.getSystemService(ActivityManager.class).isLowRamDevice()) return false;
        try { LibVosk.setLogLevel(LogLevel.WARNINGS); return true; }
        catch (LinkageError none) { return false; }
    }

    private static boolean room(Context app) {
        ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
        app.getSystemService(ActivityManager.class).getMemoryInfo(memory);
        return !memory.lowMemory && memory.availMem > MEMORY;
    }

    private static synchronized void fetch(Context app, EarModels models, EarModels.Pack pack) {
        if (fetching || refused.contains(pack.name) || !unmetered(app) || !models.fits(pack)) return;
        fetching = true;
        Thread thread = new Thread(() -> {
            boolean wrong = false;
            try {
                // A connection that breaks is tried again, but not on mobile data: then the next take asks anew.
                models.fetch(pack, (read, waiting) -> { if (waiting && !unmetered(app)) Thread.currentThread().interrupt(); });
                Log.i(TAG, "model " + pack.name + " is here");
                TestLink.log("ear fetched " + pack.name);
            } catch (UpdateFetch.Refused error) {
                wrong = true;
                Log.w(TAG, "model " + pack.name + ": " + error.getMessage());
                TestLink.log("ear refused " + pack.name + ": " + error);
            } catch (Exception error) {
                Log.w(TAG, "model " + pack.name + " not now: " + error.getMessage());
                TestLink.log("ear not now " + pack.name + ": " + error);
            } finally {
                synchronized (LiveEars.class) { fetching = false; if (wrong) refused.add(pack.name); }
            }
        }, "autark-ear-model-fetch");
        thread.setDaemon(true);
        thread.setPriority(Thread.MIN_PRIORITY);
        thread.start();
    }

    private static boolean unmetered(Context app) {
        ConnectivityManager networks = app.getSystemService(ConnectivityManager.class);
        Network now = networks.getActiveNetwork();
        NetworkCapabilities can = now == null ? null : networks.getNetworkCapabilities(now);
        return can != null && can.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) && can.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
    }
}
