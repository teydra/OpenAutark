// Owns: host checks of HoldWords (audit 20.12.2026, chat 1.4.299): a hold's take cut mid-sentence stays in the draft, a whole
// one goes; and TodoButton's quick send asks before anything goes into the outbox.
// Never: a device test; what the PC hears only the phone and the PC show.
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

public final class HoldWordsTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static void words() {
        check(HoldWords.unfinished("und halten und dann kannst du reinsprechen und diese Task"), "the lost end of 1.4.299");
        check(HoldWords.unfinished("Ruf Anna an und sag ihr,"), "a comma last");
        check(HoldWords.unfinished("Termin am 12 "), "a digit last, spaces around");
        check(HoldWords.unfinished("Bitte prüfe das –"), "a dash last");
        for (String whole : new String[]{"Ruf Anna morgen an.", "Kannst du das prüfen?", "Sofort!", "Das Budget reicht bis März…", "Sag „Hallo.“", "(Notiz.)"})
            check(!HoldWords.unfinished(whole), "a whole sentence goes: " + whole);
        for (String none : new String[]{null, "", "   "}) check(!HoldWords.unfinished(none), "no words: the empty path says so itself");
        check(HoldWords.KEPT.endsWith(".") && HoldWords.KEPT.length() <= 140, "a short whole sentence");
    }

    private static void wiring() throws Exception {
        String root = System.getProperty("autark.android", ".");
        String source = new String(Files.readAllBytes(Path.of(root, "app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java")), StandardCharsets.UTF_8);
        int done = source.indexOf("private void holdDone()");
        int asks = source.indexOf("HoldWords.unfinished(text)", done);
        int put = source.indexOf("put(company, text,", done);
        check(done >= 0 && asks > done && put > asks, "the quick send asks before the outbox gets the words");
        check(source.indexOf("recoverHold(text, voice, ended, HoldWords.KEPT", asks) > asks, "and keeps them as an entry that waits, with its recording");
    }

    public static void main(String[] args) throws Exception {
        words();
        wiring();
        System.out.println("HoldWordsTest: " + assertions + " assertions passed.");
    }
}
