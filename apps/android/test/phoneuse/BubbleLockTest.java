// Owns: host checks of the bubble's gear strip (R27, #83: the settings open in the bubble, no dialog): the lock-screen row
// moves through Off, On and On with a note and back, and the strip's rows are wired in place. Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class BubbleLockTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String name) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"),
                "app/src/main/java/com/teydralab/autark/android/phoneuse/" + name + ".java")), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    public static void main(String[] args) throws Exception {
        check(BubbleLock.next(null).equals(BubbleLock.ON), "never chosen (Off) goes to On");
        check(BubbleLock.next(BubbleLock.OFF).equals(BubbleLock.ON), "Off goes to On");
        check(BubbleLock.next(BubbleLock.ON).equals(BubbleLock.NOTE), "On goes to On with a note");
        check(BubbleLock.next(BubbleLock.NOTE).equals(BubbleLock.OFF), "the last goes back to Off");
        check(BubbleLock.next("garbage").equals(BubbleLock.ON), "an unknown value reads as Off");
        String button = source("TodoButton");
        int strip = button.indexOf("private void renderSettings()");
        check(strip > 0, "renderSettings exists");
        String settings = button.substring(strip, button.indexOf("\n    }\n", strip));
        check(!settings.contains("BubbleSettings.open"), "the gear strip opens no dialog");
        check(settings.contains("this::cycleLock"), "the lock row changes in place");
        check(settings.contains("this::togglePhoneAudio"), "phone audio is in the strip");
        check(settings.contains("this::toggleHotword"), "Hey Autark is in the strip");
        String cycle = button.substring(button.indexOf("private void cycleLock()"));
        check(cycle.indexOf("locked()") < cycle.indexOf("putString(BubbleLock.KEY"), "a locked phone changes nothing");
        System.out.println("BubbleLockTest: " + assertions + " assertions passed");
    }
}
