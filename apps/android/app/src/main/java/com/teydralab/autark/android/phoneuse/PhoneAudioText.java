// Owns: the words of "Include phone audio" (owner 24.11.2026, task_ce8270pp), one place for the app's Settings (the page
// asks for them through NativePort, in English like the rest of the page) and the bubble's quick area (the phone's
// language, UiLang): the switch, the sentence under it – calls have no direct audio feed, and the other side is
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
    public static final String REFUSED = "refused", FAILED = "failed", STOPPED = "stopped", UNAVAILABLE = "unavailable";

    public static String title(boolean german) { return german ? "Ton des Handys mit aufnehmen" : "Include phone audio"; }

    /** Under the switch: what it does, that Android asks at each start, and calls. */
    public static String sentence(boolean german) {
        return german
                ? "Diktate nutzen nur das Mikrofon. Diese Option ergänzt erlaubten Medienton anderer Apps. Android fragt bei jedem Start. Telefonate werden nicht direkt aufgenommen. Auch mit Lautsprecher an kann die Gegenseite fehlen. Nimm sie nur mit ihrer Zustimmung auf."
                : "Dictation uses only the microphone. This option adds permitted media from other apps. Android asks each time a take starts. There is no direct call audio. Even with the speaker on, the microphone may miss the other caller. Record them only with their consent.";
    }

    /** Where Android cannot capture other apps' sound. */
    public static String unavailable(boolean german) {
        return german ? "Geht erst ab Android " + MIN_ANDROID + "." : "Needs Android " + MIN_ANDROID + " or newer.";
    }

    /** The bubble's quick-area row. */
    public static String row(boolean on, boolean german) {
        return german ? "Ton des Handys: " + (on ? "An" : "Aus") : "Phone audio: " + (on ? "On" : "Off");
    }

    /** The one line of a take that hears the microphone alone; null for an unknown reason. */
    public static String line(String why, boolean german) {
        if (REFUSED.equals(why)) return german ? "Ton des Handys nicht erlaubt – nur das Mikrofon nimmt auf." : "Phone audio not allowed – recording the microphone only.";
        if (FAILED.equals(why)) return german ? "Der Ton des Handys ging nicht an – nur das Mikrofon nimmt auf." : "Phone audio did not start – recording the microphone only.";
        if (STOPPED.equals(why)) return german ? "Der Ton des Handys wurde beendet – das Mikrofon nimmt weiter auf." : "Phone audio stopped – the microphone records on.";
        if (UNAVAILABLE.equals(why)) return unavailable(german);
        return null;
    }

    private PhoneAudioText() {}
}
