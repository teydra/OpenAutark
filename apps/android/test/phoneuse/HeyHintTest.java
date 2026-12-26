// Owns: host checks of the first "Hey Autark" card (HeyHint): when it is due, when it counts as read, both languages, and how
// TodoButton wires it: shown after the take runs, never on a locked phone, never stopping the take. Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class HeyHintTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String name) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"),
                "app/src/main/java/com/teydralab/autark/android/phoneuse/" + name + ".java")), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static String part(String text, String from, String to) {
        int at = text.indexOf(from), end = at < 0 ? -1 : text.indexOf(to, at);
        if (end < 0) throw new AssertionError("not in TodoButton: " + from);
        return text.substring(at, end);
    }

    public static void main(String[] args) throws Exception {
        String home = "com.example.launcher";
        check(HeyHint.due(false, false, home, home), "the first time on the home screen");
        check(HeyHint.due(false, false, "com.example.app", null), "a phone that names no launcher: anywhere");
        check(!HeyHint.due(true, false, home, home), "read once, never again");
        check(!HeyHint.due(false, true, home, home), "nothing on a locked phone");
        check(!HeyHint.due(false, false, "com.example.app", home) && !HeyHint.due(false, false, "", home), "over another app it waits");
        check(HeyHint.read(0, true) && HeyHint.read(HeyHint.READ_MS, false), "tapped, or long enough on screen");
        check(!HeyHint.read(HeyHint.READ_MS - 1, false), "a panel that closed at once brings it back");
        check(HeyHint.german("de-AT") && HeyHint.german("DE") && !HeyHint.german("en-US") && !HeyHint.german(null), "the language");
        for (boolean german : new boolean[] { false, true }) {
            String all = HeyHint.title(german) + String.join("\n", HeyHint.lines(german));
            check(all.contains("Hey Autark") && !all.contains("Moonwalk") && all.contains("PC") && all.toLowerCase(java.util.Locale.ROOT).contains("meeting"), "it names what can be done, and nothing that does not work yet");
            check(HeyHint.lines(german).length == 4 && !HeyHint.done(german).isEmpty(), "short, and a way out");
        }

        String button = source("TodoButton");
        String take = part(button, "private void startDictation(", "private void showWaves(");
        check(take.indexOf("mine[0].start()") < take.indexOf("showHint()") && take.contains("if (talks && !dark) showHint();"), "after the take runs, unlocked only");
        String shows = part(button, "private void showHint()", "private void loadSoon()");
        check(shows.contains("HeyHint.due(place.getBoolean(HeyHint.SEEN, false), guarded(), openedOver, service.homePackage())"), "asked with what the phone shows");
        check(!shows.contains("Dictation") && !shows.contains("stopAudio") && !shows.contains("finishDictation") && !shows.contains("say("), "the take and its line stay as they are");
        check(part(button, "private void show(Look next)", "private void closeAt(").contains("endCards();"), "it goes with the panel");
        System.out.println("HeyHintTest: " + assertions + " checks passed");
    }
}
