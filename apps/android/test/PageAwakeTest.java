package com.teydralab.autark.android;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public final class PageAwakeTest {
    private static int assertions;

    public static void main(String[] args) throws Exception {
        PageAwake page = new PageAwake();
        check(page.pauses(false, true), "a call that ended in the background: the page pauses");
        check(!page.pauses(true, true), "a voice that runs keeps the page");
        check(!page.pauses(false, false), "in front it never pauses");

        page.woken(); // the bubble's Call, the page hidden for minutes
        check(!page.pauses(false, true), "the page answers 'visible again' with {t:'voice.live', on:false}: it stays awake for its call");
        check(!page.pauses(false, true), "however often it says so");
        check(!page.pauses(true, true), "the call's voice is up");
        check(page.asleep(), "the call stands: out of sight again");
        check(page.pauses(false, true), "and its end pauses the page");
        check(!page.asleep(), "a sleep without a wake does nothing");

        page.woken();
        check(page.asleep(), "hung up, failed or never come: the wake is over");
        check(page.pauses(false, true), "and a late 'off' pauses again");

        page.woken();
        check(!page.waits(false), "20 seconds on, no call came: it sleeps");
        check(page.waits(true), "20 seconds on, the call still connects: it stays seen");
        check(page.asleep(), "until the call stands or is over");
        check(!page.waits(true), "a call that stands, or an app in front, waits for nothing");

        String main = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/MainActivity.java")), StandardCharsets.UTF_8).replace("\r\n", "\n");
        String voice = part(main, "public void voiceLive(boolean on, String kind, boolean connected, boolean starting)");
        String friend = part(main, "public void friendTalk(boolean on)");
        for (String word : new String[] { voice, friend }) check(word.contains("if (awake.pauses(voiceLive, paused) && web != null) web.onPause();"), "the page's word goes through it");
        check(voice.contains("voiceLive = on || friendTalk;") && friend.contains("voiceLive = on || pageVoice;"), "the end of one voice does not hide the page while the other is live");
        String behind = part(main, "public static boolean callBehind(String route)");
        check(behind.contains("here.awake.woken();"), "the bubble's call wakes the page");
        check(behind.contains("removeCallbacks(here.asleep)") && behind.indexOf("removeCallbacks(here.asleep)") < behind.indexOf("postDelayed(here.asleep"),
                "a second call is not hidden by the first one's wait");
        check(main.contains("Runnable asleep = this::noCallCame;"), "the wait for a call ends there");
        String none = part(main, "private void noCallCame()");
        check(none.contains("if (awake.waits(voiceLive)) keys.postDelayed(asleep, DotCall.START_MS);") && none.contains("else sleepBehind();"),
                "a call still on its way is asked for again later, else the page sleeps");
        String resumed = part(main, "private void resumed()");
        check(resumed.contains("removeCallbacks(asleep)") && resumed.contains("awake.asleep();"), "in front the wake is over, nothing hides the page later");
        System.out.println("PageAwakeTest: " + assertions + " assertions passed");
    }

    /** The method's text, up to the line that closes it. */
    private static String part(String source, String head) {
        int at = source.indexOf(head);
        check(at >= 0, "there is " + head);
        return source.substring(at, source.indexOf("\n    }", at));
    }

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }
}
