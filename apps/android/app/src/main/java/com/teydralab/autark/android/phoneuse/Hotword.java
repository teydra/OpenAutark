// Owns: "Listen for 'Hey Autark'" (task 2.1.29, CEO 16.12.2026: the bubble listens all the time and reacts to "Hey Autark",
// recognised on the phone) – this phone's switch (off by default, in the bubble's preferences: a company setting would turn
// on every phone), its words for the page's row (NativePort 'hotword', Settings › General) and the listener: WakeEar, one
// microphone that stays open, with the app's own small net (WordEar) – no recognizer of the phone, whose one utterance at a
// time opened and closed the microphone and was deaf in between (CEO 19.12.2026). While the switch is on, the service
// holds the microphone with its notice and an Off (KeepAlive.hotword); TodoButton runs the listener while the bubble is there
// (WakeWhen, Stanislaus 23.12.2026: put away, it must not listen; turned on, it brings the bubble back: flip) unless a take uses the
// microphone, and WakeTalk does what is said after the words. It lives in the accessibility service, so the switch shows as on
// only where that is there and the microphone is allowed (ready), and turning it on asks for what is missing. The locked phone (task
// 2.1.99, Stanislaus: "wenn dieses Hey Autark auch funktionieren würde, wenn das Ding im Lockscreen oder Bildschirm aus ist") comes
// with the switch when it is turned on in the page (not in the gear strip: toggle), and has one of its own to leave it out
// (LOCKED): it costs battery day and night, and anybody near the phone can say the words (what they may do there: BubbleLock). A phone that listened before that keeps what it had.
// Weighed and not taken: becoming the phone's default assistant (VoiceInteractionService) – it would take the person's own
// assistant from the side key, and Android gives its hardware listener only to apps the phone's maker installed.
// Never: the microphone open while the switch is off, sound that leaves the phone before the net heard the words (then the
// BACK_MS before them go along, also when it was wrong: only the speech recognition can tell), or listening while the
// bubble is put away, on a locked phone or with the screen off without LOCKED or without a PC that could do something with it.
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.app.Activity;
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
    /** Gap b1 G2: the second switch, "Without the words" – any voice starts a take and its first seconds decide whether it was
     *  meant for me (VoiceStart, WakeCheck with Addressed). Off by default; only while KEY is on. */
    static final String ALWAYS = "hotword_always";
    /** The third switch, "Also while the phone is locked": comes with KEY being turned on in the page, until the person chose here; only while KEY is on. */
    static final String LOCKED = "hotword_locked";
    /** MainActivity's request code for the microphone the switch needs. */
    public static final int MIC_REQUEST = 49;
    /** TodoButton looks again this often while the switch is on (a take ended, the screen came on). */
    static final long CHECK_MS = 2_000;
    /** The words and the moment the net needs to be sure: so much from before it heard them belongs to the take. Review of PR
     *  837: the training words last up to 1.3 s and a hit comes up to 0.5 s after them, so 1.8 s had no room for a slow
     *  "Hey … Autark", whose cut start also weakens the take's text check (WakeCheck). Memory only. */
    private static final int BACK_MS = 2_500;

    private Hotword() {}

    private static android.content.SharedPreferences place(Context context) {
        return context.getSharedPreferences("todo_button", Context.MODE_PRIVATE);
    }

    /** The switch, on a phone that can listen at all: a key an earlier build stored on Android 8 or 9 does not open it there. */
    public static boolean on(Context context) { return available(context) && place(context).getBoolean(KEY, false); }

    /** Android 10 and newer: before it, an app that keeps the microphone open keeps every other app from it (the phone's own
     *  assistant, a voice message, a video) all the time (review of PR 837). */
    public static boolean available(Context context) { return supported() && hasMicrophone(context); }

    private static boolean supported() { return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q; }

    private static boolean hasMicrophone(Context context) { return context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_MICROPHONE); }

    public static String title() { return "Listen for “Hey Autark”"; }

    /** "Without the words": on, and the first switch on too. */
    public static boolean always(Context context) { return on(context) && place(context).getBoolean(ALWAYS, false); }

    public static String alwaysTitle() { return "Without the words"; }

    public static String alwaysText() {
        return "Experimental: any voice starts listening, and Autark decides from the first seconds whether it was spoken to – by its "
                + "name or a request like “Can you …” or “Erinnere mich …”. Those seconds go to your hearing each time somebody speaks; "
                + "a line that was not meant for Autark folds away.";
    }

    /** The page's second switch (in front); the listener starts anew with its new ear (TodoButton). */
    public static void setAlways(Context context, boolean on) { place(context).edit().putBoolean(ALWAYS, on).apply(); }

    /** "Also while the phone is locked": on, and the first switch on too. */
    public static boolean locked(Context context) { return on(context) && place(context).getBoolean(LOCKED, false); }

    public static String lockedTitle() { return "Also while the phone is locked"; }

    /** What is heard, what leaves the phone, what a stranger could do, what it costs – in the page's row, before the switch. */
    public static String lockedText() {
        return "Also with the screen off. This phone waits for the words itself; when it thinks it heard them, the 2.5 seconds before and what "
                + "follows go to the speech recognition you chose, also when it was wrong. Anyone near the phone can call, join a meeting or send a request that way; your agents are told that it "
                + "may not be you and to read nothing private aloud. Uses battery day and night.";
    }

    /** The page's third switch (in front); TodoButton follows it at once. */
    public static void setLocked(Context context, boolean on) { place(context).edit().putBoolean(LOCKED, on).apply(); }

    /** On, and nothing is missing: what the page's switch shows – never on while the phone is deaf. */
    public static boolean ready(Context context) { return on(context) && Mic.allowed(context) && there(context); }

    /** The bubble's service, which the listener lives in, is on and agreed to. */
    private static boolean there(Context context) { return UseService.current() != null && UseConsent.agreed(context); }

    /** The row's words: where it listens, what to say, what leaves the phone and what it costs – or what is missing. */
    public static String text(Context context) {
        if (!supported()) return "Needs Android 10 or newer.";
        if (!hasMicrophone(context)) return "This phone has no microphone.";
        if (on(context) && !Mic.allowed(context)) return "Not listening yet: allow the microphone for Autark. Turning this on asks for it.";
        if (on(context) && !there(context)) return "Not listening yet: “Use this phone” is off in Android's Accessibility settings. Turning this on takes you there.";
        if (on(context) && putAway(context)) return "Not listening now: the bubble is put away. Tap the round icon at the top of the app: the bubble comes back, and this phone listens again.";
        String where = on(context) && !locked(context) ? "Listens while the phone is unlocked and the bubble is there, in every app; the switch below adds the locked phone. "
                : "Listens while the bubble is there: in every app, with the phone locked or its screen off. Put the bubble away, and it rests. ";
        return where + "Say “Hey Autark, call Thomas”, or what you need and end with “" + SpokenTurn.END_WORD + "”. This phone waits for the words "
                + "itself (similar words can set it off); what follows and 2.5 seconds before go to the speech recognition you chose. "
                + "The microphone stays on, with a notice, and uses noticeably more battery.";
    }

    /** The page's switch (in front): kept, what is missing asked for – the microphone first (asked) –, the service follows. */
    public static void set(Activity activity, boolean on) {
        keep(activity, on);
        if (on && !Mic.allowed(activity)) activity.requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, MIC_REQUEST);
        else asked(activity);
        follow(activity);
    }

    /** The microphone's question is answered (MIC_REQUEST), or there was none: the bubble's service is offered where it is missing. */
    public static void asked(Activity activity) {
        if (on(activity) && Mic.allowed(activity) && !there(activity)) BubblePull.enable(activity);
    }

    /** Turned on in the page, it listens everywhere: the locked phone comes along unless the person chose there. */
    private static void keep(Context context, boolean on) {
        android.content.SharedPreferences.Editor edit = flip(context, on);
        if (on && !on(context) && !place(context).contains(LOCKED)) edit.putBoolean(LOCKED, true);
        edit.apply();
    }

    /** The person put the bubble away (TodoButton.hide, park): nothing listens until it is back. */
    static boolean putAway(Context context) { return place(context).getBoolean(TodoButton.HIDDEN, false); }

    /** The switch as it is to be stored. Turned on, it brings back a bubble that was put away (TodoButton hears that change),
     *  else the switch would be on and nothing would listen. */
    private static android.content.SharedPreferences.Editor flip(Context context, boolean on) {
        android.content.SharedPreferences.Editor edit = place(context).edit().putBoolean(KEY, on);
        return on && putAway(context) ? edit.putBoolean(TodoButton.HIDDEN, false).putBoolean("tab", false) : edit;
    }

    /** The bubble's gear strip (R27, a service, not in front): the switch flipped and kept. True when it is now on but the
     *  microphone is not allowed – the caller has Android ask for it (BubblePick) and follows then. The locked phone
     *  comes along only where its row says what anybody near it could do (lockedText, the page): one tap here turns on the
     *  open one. Android 14+ may refuse the microphone type from the background: the listener then waits for the app's next resume. */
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
    static boolean anyVoice(Context context, boolean locked) { return !locked && always(context); }

    /** A new listener, its microphone not open yet (WakeEar over the bubble's Mic, WordEar hears the words). */
    static WakeWord listener(Context context, boolean locked) {
        WakeEar.Spotter ear = anyVoice(context, locked) ? new VoiceStart() : new WordEar(net(context, R.raw.hey_autark), locked ? WordEar.LOCKED : 0); // b1 G2: any voice, else the words
        return new WakeEar(new Mic(context), ear, SpokenAudio.samples(BACK_MS));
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
