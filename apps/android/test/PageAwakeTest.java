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

        String main = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/MainActivity.java")), StandardCharsets.UTF_8).replace("\r\n", "\n");
        check(main.contains("if (awake.pauses(on, paused) && web != null) web.onPause();"), "the page's word goes through it");
        String behind = part(main, "public static boolean callBehind(String route)");
        check(behind.contains("here.awake.woken();"), "the bubble's call wakes the page");
        check(behind.contains("removeCallbacks(here.asleep)") && behind.indexOf("removeCallbacks(here.asleep)") < behind.indexOf("postDelayed(here.asleep"),
                "a second call is not hidden by the first one's wait");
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
