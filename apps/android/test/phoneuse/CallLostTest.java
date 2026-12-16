// Owns: host checks of CallLost – the bubble's line when the link to every device ends during its call (Konrad 03.12.2026, S9: it said
// "Anruf beendet" for a call whose state on the PC it could not know): English "Connection lost", it
// says the bubble stopped listening and the PC's state is unknown, neither says the call ended; and BubbleCall's wiring to it (the
// link's end says this line, nothing there writes a call end of its own). Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class CallLostTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    public static void main(String[] args) throws Exception {
        String english = CallLost.line();
        check(english.startsWith("Connection lost"), "English: starts with the fact: " + english);
        check(english.contains("no longer listens"), "it says the bubble stopped listening");
        check(english.contains("unknown"), "it says the PC's state of the call is unknown");
        check(!english.contains("ended"), "it never claims the call ended");
        check(!english.contains("Listening"), "and is not the listening state");

        String call = source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java");
        check(call.contains("PhoneRoutes.call(headId)"), "bubble opens the existing outgoing page call");
        check(!call.contains("new BubbleCall("), "no separate bubble call engine");
        System.out.println(assertions + " call-lost assertions passed.");
    }
}
