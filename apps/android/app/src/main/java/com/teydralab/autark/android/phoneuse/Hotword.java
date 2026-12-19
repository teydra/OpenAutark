// Owns: "Listen for 'Hey Autark'" (task 2.1.29, CEO 16.12.2026: the bubble listens all the time and reacts to "Hey Autark",
// recognised on the phone) – this phone's switch (off by default, in the bubble's preferences: a company setting would turn
// on every phone), its words for the page's row (NativePort 'hotword', Settings › General) and the listener: WakeEar, one
// microphone that stays open, with the app's own small net (WordEar) – no recognizer of the phone, whose one utterance at a
// time opened and closed the microphone and was deaf in between (CEO 19.12.2026). While the switch is on, the service
// holds the microphone with its notice and an Off (KeepAlive.hotword, set while the app is in front, as Android 14+ wants);
// TodoButton runs the listener while the bubble shows on a lit screen outside the app and no take uses the microphone, and on
// the words does what the mic button does. Never: the microphone open while the switch is off, sound that leaves the phone
// before the words were heard, or listening with the screen off.
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import com.teydralab.autark.android.KeepAlive;
import com.teydralab.autark.android.R;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

public final class Hotword {
    static final String KEY = "hotword";
    /** MainActivity's request code for the microphone the switch needs. */
    public static final int MIC_REQUEST = 49;
    /** TodoButton looks again this often while the switch is on (a take ended, the screen came on). */
    static final long CHECK_MS = 2_000;
    /** A microphone that could not be had is asked for again after this long. */
    static final long AGAIN_MS = 15_000;
    /** The words and the moment the net needs to be sure: so much from before it heard them belongs to the take. */
    private static final int BACK_MS = 1_800;

    private Hotword() {}

    private static android.content.SharedPreferences place(Context context) {
        return context.getSharedPreferences("todo_button", Context.MODE_PRIVATE);
    }

    public static boolean on(Context context) { return place(context).getBoolean(KEY, false); }

    public static boolean available(Context context) { return context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_MICROPHONE); }

    public static String title() { return "Listen for “Hey Autark”"; }

    /** The row's one line: what it costs, or what is missing. */
    public static String text(Context context) {
        if (!available(context)) return "This phone has no microphone.";
        if (on(context) && !Mic.allowed(context)) return "Allow the microphone for Autark to listen.";
        return "While the bubble shows, the microphone stays on with a notice and uses noticeably more battery. Recognised on this phone.";
    }

    /** The page's switch (in front): kept, the microphone asked for where it is missing, the service follows. */
    public static void set(Activity activity, boolean on) {
        place(activity).edit().putBoolean(KEY, on).apply();
        if (on && !Mic.allowed(activity)) activity.requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, MIC_REQUEST);
        follow(activity);
    }

    /** The notice's Off (any context). */
    public static void off(Context context) {
        place(context).edit().putBoolean(KEY, false).apply();
        follow(context);
    }

    /** The service holds the microphone while the switch is on and allowed (main thread; MainActivity in front, the switch). */
    public static void follow(Context context) {
        KeepAlive.hotword(context, on(context) && available(context) && Mic.allowed(context));
    }

    /** A new listener, its microphone not open yet (WakeEar over the bubble's Mic, WordEar hears the words). */
    static WakeWord listener(Context context) {
        return new WakeEar(new Mic(context), new WordEar(net(context)), SpokenAudio.samples(BACK_MS));
    }

    private static byte[] net(Context context) {
        try (InputStream in = context.getResources().openRawResource(R.raw.hey_autark); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] part = new byte[16_384];
            for (int count; (count = in.read(part)) > 0; ) out.write(part, 0, count);
            return out.toByteArray();
        } catch (IOException broken) { throw new IllegalStateException(broken); } // a part of the app itself
    }
}
