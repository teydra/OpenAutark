// Owns: "Listen for 'Hey Autark'" (task 2.1.29, CEO 16.12.2026: the bubble listens all the time and reacts to "Hey Autark",
// recognised on the phone) – this phone's switch (off by default, in the bubble's preferences: a company setting would turn
// on every phone), its row in the bubble's gear strip and the listener: WakeEar, one
// microphone that stays open, with the app's own small net (WordEar) – no recognizer of the phone, whose one utterance at a
// time opened and closed the microphone and was deaf in between (CEO 19.12.2026). While the switch is on, the service
// holds the microphone with its notice and an Off (KeepAlive.hotword); TodoButton runs the listener while the bubble is there
// (WakeWhen, Stanislaus 23.12.2026: put away, it must not listen; turned on, it brings the bubble back: flip) unless a take uses the
// microphone, and WakeTalk does what is said after the words. It lives in the accessibility service, so the switch shows as on
// only where that is there and the microphone is allowed (ready), and turning it on asks for what is missing. On the
// locked phone it listens unless the bubble's one choice for it is Off (BubbleLock, the owner, 23.12.2026; the switch of its own it had,
// BubbleLock.OLD_EAR, only counts where somebody turned it off): where nobody is at the dark phone it rests after a while (WakeRest), and anybody near the phone can say the words – what they may
// do there says BubbleLock. Its switch stands in the bubble's gear strip and nowhere else.
// Weighed and not taken: becoming the phone's default assistant (VoiceInteractionService) – it would take the person's own
// assistant from the side key, and Android gives its hardware listener only to apps the phone's maker installed.
// Never: the microphone open while the switch is off, sound that leaves the phone before the net heard the words (then the
// BACK_MS before them go along, also when it was wrong: only the speech recognition can tell, and while a hit is looked at
// first (WakeProof) the phone shows nothing of it), or listening while the
// bubble is put away, on a locked phone or with the screen off in BubbleLock.OFF.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import com.teydralab.autark.android.KeepAlive;
import com.teydralab.autark.android.R;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

public final class Hotword {
    static final String KEY = "hotword";
    /** The words and the moment the net needs to be sure: so much from before it heard them belongs to the take. Review of PR
     *  837: the training words last up to 1.3 s and a hit comes up to 0.5 s after them, so 1.8 s had no room for a slow
     *  "Hey … Autark", whose cut start also weakens the take's text check (WakeCheck). Memory only. */
    static final int BACK_MS = 2_500;

    private Hotword() {}

    private static android.content.SharedPreferences place(Context context) {
        return context.getSharedPreferences("todo_button", Context.MODE_PRIVATE);
    }

    /** The switch, on a phone that can listen at all: a key an earlier build stored on Android 8 or 9 does not open it there. */
    public static boolean on(Context context) { return available(context) && place(context).getBoolean(KEY, false); }

    /** Android 10 and newer: before it, an app that keeps the microphone open keeps every other app from it (the phone's own
     *  assistant, a voice message, a video) all the time (review of PR 837). Not yet in Lite's bubble: the background service has no
     *  right to the microphone there so far, and a switch that hears nothing would be a lie. */
    public static boolean available(Context context) { return supported() && hasMicrophone(context) && !BubbleHost.floats(context); }

    private static boolean supported() { return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q; }

    private static boolean hasMicrophone(Context context) { return context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_MICROPHONE); }

    /** Gap b1 G2, "Without the words": any voice starts a take and its first seconds decide whether it was meant for me (VoiceStart,
     *  WakeCheck with Addressed). Off for everybody since 24.12.2026 (the owner: nobody could tell what the row was for): the row is
     *  gone, and what an earlier build stored as "hotword_always" counts no more. Should it come back, then under a new key. */
    static boolean always() { return false; }

    /** It listens on the locked phone too: on, and the bubble's choice for that is not Off. */
    static boolean locked(Context context) { return on(context) && BubbleLock.shows(BubbleSettings.choice(place(context)), true); }

    /** On, and nothing is missing: what the switch shows – never on while the phone is deaf. */
    public static boolean ready(Context context) { return on(context) && Mic.allowed(context) && there(context); }

    /** The bubble's service, which the listener lives in, is on and agreed to. */
    private static boolean there(Context context) { return UseService.current() != null && UseConsent.agreed(context); }

    /** The person put the bubble away (TodoButton.hide, park): nothing listens until it is back. */
    static boolean putAway(Context context) { return place(context).getBoolean(TodoButton.HIDDEN, false); }

    /** The switch as it is to be stored. Turned on, it brings back a bubble that was put away (TodoButton hears that change),
     *  else the switch would be on and nothing would listen. */
    private static android.content.SharedPreferences.Editor flip(Context context, boolean on) {
        android.content.SharedPreferences.Editor edit = place(context).edit().putBoolean(KEY, on);
        return on && putAway(context) ? edit.putBoolean(TodoButton.HIDDEN, false).putBoolean("tab", false) : edit;
    }

    /** The bubble's gear strip (R27, a service, not in front): the switch flipped and kept. True when it is now on but the
     *  microphone is not allowed – the caller has Android ask for it (BubblePick) and follows then. Android 14+ may refuse the microphone type from the background: the listener then waits for the app's next resume. */
    public static boolean toggle(Context context) {
        boolean on = !ready(context);
        flip(context, on).apply();
        try { follow(context); } catch (RuntimeException refused) { /* the front sets it (MainActivity.onResume) */ }
        return on && !Mic.allowed(context);
    }

    /** The gear strip's row: the switch in a few words. */
    static String row(Context context) { return "Hey Autark: " + (!ready(context) ? "Off" : locked(context) ? "On" : "On while unlocked"); }

    /** The notice's Off (any context). */
    public static void off(Context context) {
        place(context).edit().putBoolean(KEY, false).apply();
        follow(context);
    }

    /** The service holds the microphone while the switch is on and nothing is missing (main thread; MainActivity in front, the
     *  switch, the listener's start, the bubble's service going). */
    public static void follow(Context context) { KeepAlive.hotword(context, ready(context)); }

    /** Whether any voice starts it now: never on the locked phone, where nobody sees what it does with a television's. */
    static boolean anyVoice(Context context, boolean locked) { return !locked && on(context) && always(); }

    /** A new listener, its microphone not open yet (WakeEar over the bubble's Mic, WordEar hears the words behind SoundGate, and
     *  VoiceGate lets them count only with a voice in them); a hit it is not certain of is looked at before it counts (WakeProof).
     *  `language`: what the person speaks. */
    static WakeWord listener(Context context, boolean locked, String language) {
        WakeEar.Spotter ear = anyVoice(context, locked) ? new VoiceStart() : new WordEar(net(context, R.raw.hey_autark), locked ? WordEar.LOCKED : 0); // b1 G2: any voice, else the words
        if (ear instanceof WordEar) ear = new SoundGate((WordEar) ear); // the net rests while nothing stands out from the room
        if (ear instanceof SoundGate) ear = new VoiceGate(ear, () -> new VoiceEar(net(context, R.raw.silero_vad)), (line) -> android.util.Log.i("autark", "Hey Autark: " + line)); // before anything vibrates
        WakeProof proof = ear instanceof VoiceGate ? new WakeProof(() -> Dictation.looks(language, locked)) : null; // a hit it is not certain of
        return new WakeEar(new Mic(context, true), ear, SpokenAudio.samples(BACK_MS), ear instanceof VoiceGate, proof);
    }

    /** One of the app's own small nets, as WordEar and VoiceEar read it. */
    static byte[] net(Context context, int file) {
        try (InputStream in = context.getResources().openRawResource(file); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] part = new byte[16_384];
            for (int count; (count = in.read(part)) > 0; ) out.write(part, 0, count);
            return out.toByteArray();
        } catch (IOException broken) { throw new IllegalStateException(broken); } // a part of the app itself
    }
}
