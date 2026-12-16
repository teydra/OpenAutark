// Owns: host checks of "Hey Autark" (task 2.1.29) – the phrase in the spellings recognizers write, no wake on everyday words,
// and the wiring: the switch is the phone's own (Hotword, the bubble's preferences, off by default), the page sets and hears
// it (NativePort 'hotword'), the service holds the microphone for it (KeepAlive.hotword), the bubble stops listening before its
// own takes and starts the mic's take on the phrase (TodoButton). Never: a device test (recognizer, microphone, battery).
package com.teydralab.autark.android.phoneuse;

public final class WakeWordTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    public static void main(String[] args) throws Exception {
        for (String said : new String[] { "Hey Autark", "hey autark", "Hey, Autark!", "hey Autark schreib mir was", "ok so hey autark",
                "Hey Autarch", "hey auto ark", "hey out arc", "Hi Autark", "Hej autark", "heyautark", "Hey Autarq", "hey Autárk" }) {
            check(WakeWord.heard(said), "wakes: " + said);
        }
        for (String said : new String[] { null, "", "autark", "Autark ist toll", "hey", "hey auto", "hey, are you there", "heater park",
                "hey Mark", "hey otto", "das Auto parkt", "the house is autark", "hey alter", "hey what are you" }) {
            check(!WakeWord.heard(said), "stays asleep: " + said);
        }

        String hotword = source("app/src/main/java/com/teydralab/autark/android/phoneuse/Hotword.java");
        check(hotword.contains("getBoolean(KEY, false)"), "the switch is off by default");
        check(hotword.contains("getSharedPreferences(\"todo_button\""), "the switch is this phone's own, beside the bubble's");
        check(hotword.contains("createOnDeviceSpeechRecognizer") && hotword.contains("EXTRA_PREFER_OFFLINE"), "recognised on the phone where it can be");
        check(hotword.contains("implements WakeWord"), "today's listener sits behind the one seam");
        check(!hotword.contains("http"), "no cloud of its own");
        String port = source("app/src/main/java/com/teydralab/autark/android/NativePort.java");
        check(port.contains("case \"hotword\": if (in.has(\"on\")) Hotword.set(activity, in.optBoolean(\"on\")); sendHotword();"), "the page sets the switch and hears the answer");
        String keep = source("app/src/main/java/com/teydralab/autark/android/KeepAlive.java");
        check(keep.contains("mic = on || hotword;"), "the service holds the microphone while it listens");
        check(keep.contains("service.micHeld && service.live"), "the bubble's call logic still sees only the page's voice");
        String button = source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java");
        check(button.contains("String why) {\n        stopWake();"), "the mic's take stops the listener first");
        check(button.contains("if (wakeTake) { wakeTake = false; dictate(); }"), "the phrase starts what the mic button starts");
        check(button.contains("root == null || appFront || locked() || micBusy() || wakeTake"), "no listening without the bubble, in the app, locked or with the microphone busy");
        String manifest = source("app/src/main/AndroidManifest.xml");
        check(manifest.contains("android.speech.RecognitionService"), "Android 11+ lets the app bind the recognizer");
        System.out.println("WakeWordTest: " + assertions + " assertions passed");
    }
}
