// Owns: the words of "Include phone audio" (owner 24.11.2026, task_ce8270pp), one place for the app's Settings (the page
// asks for them through NativePort, in English like the rest of the page) and the bubble's quick area (the phone's
// the switch, the sentence under it – calls are heard only over the speaker, and the other side is
// recorded only with their consent (Konrad 26.11.2026: recording a conversation without it is a crime in Germany) – and
// the one line a take says when it hears the microphone alone (the reasons PhoneAudioAsk and MixedMic name). Pure Java.
// Never: logic.
package com.teydralab.autark.android.phoneuse;

public final class PhoneAudioText {
    /** The first Android with AudioPlaybackCapture (API 29, Android 10). Should the S9 (Android 10) spike fail, both go to
     *  30 / "11" and the switch shows greyed out there (task_ce8270pp). */
    public static final int MIN_SDK = 29;
    public static final String MIN_ANDROID = "10";
    /** Why a take hears the microphone alone. */
    public static final String REFUSED = "refused", FAILED = "failed", STOPPED = "stopped", LOCKED = "locked";

    public static String title() { return "Include phone audio"; }

    /** Under the switch: what it does, that Android asks at each start, and calls. */
    public static String sentence() {
        return "Dictation also records the sound of other apps, e.g. a video – also when you switch apps. Android shows its \"screen sharing\" question at the start of every take; Android allows no shorter way, and nothing of the screen is captured – sound only. Calls: the other side is only heard with the speaker on – record them only with their consent.";
    }

    /** Where Android cannot capture other apps' sound. */
    public static String unavailable() {
        return "Needs Android " + MIN_ANDROID + " or newer.";
    }

    /** The bubble's quick-area row. */
    public static String row(boolean on) {
        return "Phone audio: " + (on ? "On" : "Off");
    }

    /** The one line of a take that hears the microphone alone; null for an unknown reason. */
    public static String line(String why) {
        if (REFUSED.equals(why)) return "Phone audio not allowed – recording the microphone only.";
        if (FAILED.equals(why)) return "Phone audio did not start – recording the microphone only.";
        if (STOPPED.equals(why)) return "Phone audio stopped – the microphone records on.";
        if (LOCKED.equals(why)) return "Phone audio needs the unlocked phone – recording the microphone only.";
        return null;
    }

    private PhoneAudioText() {}
}
