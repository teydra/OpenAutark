// Owns: "Listen for 'Hey Autark'" (task 2.1.29, CEO 16.12.2026: the bubble listens all the time and reacts to "Hey Autark",
// recognised on the phone) – this phone's switch (off by default, in the bubble's preferences: a company setting would turn
// on every phone), its words for the page's row (NativePort 'hotword', Settings › General) and today's WakeWord: Android's own
// recognizer – on-device where the phone has one (API 31+), else the default one asked to stay offline – started again after
// every pause in speech. While the switch is on, the service holds the microphone with its notice and an Off (KeepAlive.hotword,
// set while the app is in front, as Android 14+ wants); TodoButton runs the listener while the bubble shows on a lit screen
// outside the app and no take uses the microphone, and on the phrase does what the mic button does. Never: a second speech
// stack (the words after the phrase go the mic button's way, Dictation), a cloud of its own, or listening with the screen off.
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.teydralab.autark.android.KeepAlive;
import java.util.ArrayList;

public final class Hotword {
    static final String KEY = "hotword";
    /** MainActivity's request code for the microphone the switch needs. */
    public static final int MIC_REQUEST = 49;
    /** TodoButton looks again this often while the switch is on (a take ended, the screen came on). */
    static final long CHECK_MS = 2_000;

    private Hotword() {}

    private static android.content.SharedPreferences place(Context context) {
        return context.getSharedPreferences("todo_button", Context.MODE_PRIVATE);
    }

    public static boolean on(Context context) { return place(context).getBoolean(KEY, false); }

    public static boolean available(Context context) { return SpeechRecognizer.isRecognitionAvailable(context); }

    public static String title() { return "Listen for “Hey Autark”"; }

    /** The row's one line: what it costs, or what is missing. */
    public static String text(Context context) {
        if (!available(context)) return "This phone has no speech recognition.";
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

    static WakeWord listener(Context context) { return new PhoneWake(context); }

    /** Android's recognizer in a loop: one utterance at a time, its words checked as they come (WakeWord.heard). */
    static final class PhoneWake implements WakeWord, RecognitionListener {
        private final Context context;
        private final Handler main = new Handler(Looper.getMainLooper());
        private final Runnable again = this::listen;
        private SpeechRecognizer recognizer;
        private boolean onDevice;
        private Runnable heard;
        private int failures;

        PhoneWake(Context context) { this.context = context; }

        @Override public boolean start(Runnable heard) {
            if (!Mic.allowed(context) || !available(context)) return false;
            this.heard = heard;
            onDevice = Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(context);
            return open() && listen();
        }

        private boolean open() {
            try {
                // The SDK check stands here too, not only in `onDevice`: lint reads one expression, not a field set elsewhere.
                if (onDevice && Build.VERSION.SDK_INT >= 31) recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context);
                else recognizer = SpeechRecognizer.createSpeechRecognizer(context);
                recognizer.setRecognitionListener(this);
                return true;
            } catch (RuntimeException error) {
                recognizer = null;
                return false;
            }
        }

        private boolean listen() {
            if (recognizer == null || heard == null) return false;
            Intent ask = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                    .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.getPackageName());
            try { recognizer.startListening(ask); return true; }
            catch (RuntimeException error) { later(5_000); return true; }
        }

        @Override public void stop() {
            heard = null;
            main.removeCallbacks(again);
            if (recognizer == null) return;
            try { recognizer.cancel(); recognizer.destroy(); } catch (RuntimeException ignored) { /* gone already */ }
            recognizer = null;
        }

        private void later(long ms) { main.removeCallbacks(again); main.postDelayed(again, ms); }

        private void check(Bundle results) {
            ArrayList<String> words = results == null ? null : results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            if (words != null) for (String said : words) {
                if (!WakeWord.heard(said) || heard == null) continue;
                Runnable wake = heard;
                stop();
                wake.run();
                return;
            }
        }

        @Override public void onPartialResults(Bundle partial) { check(partial); }
        @Override public void onResults(Bundle results) {
            failures = 0;
            check(results);
            if (heard != null) later(100); // the next utterance
        }
        @Override public void onError(int error) {
            if (heard == null) return;
            if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) { stop(); return; }
            boolean quiet = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT;
            if (!quiet) failures++;
            if (!quiet && onDevice && failures >= 3) { // the on-device recognizer lacks the language: the phone's default one, asked to stay offline
                Runnable keep = heard;
                stop();
                heard = keep;
                onDevice = false;
                failures = 0;
                if (!open()) { heard = null; return; }
            }
            later(quiet ? 100 : Math.min(30_000, 1_000L << Math.min(failures, 5)));
        }
        @Override public void onReadyForSpeech(Bundle params) {}
        @Override public void onBeginningOfSpeech() {}
        @Override public void onRmsChanged(float rms) {}
        @Override public void onBufferReceived(byte[] buffer) {}
        @Override public void onEndOfSpeech() {}
        @Override public void onEvent(int type, Bundle params) {}
    }
}
