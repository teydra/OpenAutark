// Owns: host checks for two rules of the Android call (task 3.4.44, S. 9.12.2026: the bubble's call line came in German while the
// app's Accept, Decline and Calls are English, and a tap right after the bubble opened found no chat): (1) the first tap on Call
// with no chat yet asks for the PC's last chat and goes on – no "pick it here" dead end, no wait on the chat's title; (2) the
// phone's own words (bubble, call screen, notices) are UiLang's – the app's language, English – and never the profile language
// (that one is for how dictation hears and is asked again when it changed, SpeechLang.due). Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class BubbleCallLanguageTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/" + path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static String method(String text, String head) {
        int at = text.indexOf(head);
        check(at >= 0, "method present: " + head);
        int end = text.indexOf("\n    }\n", at);
        return text.substring(at, end < 0 ? text.length() : end);
    }

    public static void main(String[] args) throws Exception {
        // (2) the words are the app's own (English like Accept, Decline and Calls) – not the profile's and not the phone's
        String ui = source("phoneuse/UiLang.java");
        check(ui.contains("public static boolean german() { return false; }"), "the app's words are English");
        check(!ui.contains("getSharedPreferences") && !ui.contains("speech_lang") && !ui.contains("Locale"), "UiLang reads neither the profile language nor the phone's");
        check(!source("phoneuse/SpeechLang.java").contains("static boolean german("), "the profile language never decides the words");
        for (String file : new String[] {"CallNotice.java", "CallScreen.java", "KeepAlive.java", "phoneuse/TodoButton.java"}) {
            String text = source(file);
            check(!text.contains("profileLanguage") || file.endsWith("TodoButton.java"), file + " takes no word from the profile language");
        }
        // a changed speech language is asked again (not only at a new link)
        check(SpeechLang.due(0, 1_000_000), "never asked is due");
        check(!SpeechLang.due(1_000_000, 1_000_000 + SpeechLang.STALE_MS - 1), "a fresh answer is kept");
        check(SpeechLang.due(1_000_000, 1_000_000 + SpeechLang.STALE_MS), "an old answer is due");
        check(SpeechLang.due(5_000_000, 1_000_000), "a clock that went back asks again");

        // the call's words never read the phone's language
        String[] files = { "CallNotice.java", "CallScreen.java", "CallRingPlan.java", "KeepAlive.java", "phoneuse/BubbleTarget.java", "phoneuse/BubbleChat.java", "phoneuse/EndSignal.java" };
        for (String file : files) {
            String text = source(file);
            check(!text.contains("Locale.getDefault()") && !text.contains("getConfiguration().locale") && !text.contains("getLocales()"), file + " never reads the phone's language");
        }
        String todo = source("phoneuse/TodoButton.java");
        int at = 0, uses = 0;
        while ((at = todo.indexOf("Locale.getDefault()", at)) >= 0) { uses++; at++; }
        check(uses == 1 && method(todo, "private String language()").contains("Locale.getDefault()"), "only the speech language reads the phone's language");
        check(todo.contains("this.german = UiLang.german();") && !todo.contains("german = UiLang.german(found)"), "the bubble's words never follow the profile language");
        String refresh = method(todo, "private void refreshLanguage()");
        check(refresh.contains("SpeechLang.due(languageAt, now)"), "the speech language is asked again when due");
        check(method(todo, "private void show(Look next)").contains("refreshLanguage()"), "every look change may ask again");

        // (1) the first tap with no chat yet
        check(BubbleTarget.seekFirst(null, false), "no chat yet: ask for the PC's last chat first");
        check(!BubbleTarget.seekFirst("ch_a", false), "a chosen chat calls at once, whatever its title is");
        check(!BubbleTarget.seekFirst(null, true), "a gone chat is not asked for again");
        String call = method(todo, "private void call()");
        int seek = call.indexOf("BubbleTarget.seekFirst(headId, headGone)"), problem = call.indexOf("headProblem()");
        check(seek >= 0 && problem > seek, "call() asks for a chat before it says a problem");
        check(call.contains("callWhenChat(link)"), "call() goes on with the chat it found");
        String wait = method(todo, "private void callWhenChat(UseLink link)");
        check(wait.contains("ui.state") && wait.contains("call();"), "the found chat starts the call");
        check(!wait.contains("headTitle ==") && !wait.contains("title == null"), "the call never waits on a title");
        System.out.println("BubbleCallLanguageTest ok (" + assertions + " checks)");
    }
}
