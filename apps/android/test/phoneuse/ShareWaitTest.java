// Owns: host checks of ShareWait (19.12.2026): how long a shared screen outlives its call's voice or link, and that the app's times are
// the page's and the PC's (read from the desktop's sources), so there is one rule. Never: the share itself (share/ShareEndsTest).
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class ShareWaitTest {
    private static int assertions;
    private static long now = 5_000;
    /** When the share ends (NONE: it does not). */
    private static long ends = ShareWait.NONE;

    private static void ends(long at, String what) {
        assertions++;
        if (ends != at) throw new AssertionError(what + ": ends at " + ends + ", not " + at);
    }

    public static void main(String[] args) throws Exception {
        ShareWait wait = new ShareWait(() -> now, (ms) -> ends = ms == ShareWait.NONE ? ShareWait.NONE : now + ms);
        wait.link(true);
        wait.voice(true);
        ends(ShareWait.NONE, "a call that runs");

        now = 10_000;
        wait.voice(false);
        ends(14_000, "the voice went, the link stands");
        now = 12_000;
        wait.voice(false);
        ends(14_000, "said twice, it waits no longer");
        wait.voice(true);
        ends(ShareWait.NONE, "another voice took over");

        now = 100_000;
        wait.link(false);
        ends(130_000, "the link went under a voice that counts as live");
        now = 101_000;
        wait.voice(false);
        ends(130_000, "the voice goes with the link: the link's time stays");
        now = 120_000;
        wait.link(true);
        ends(150_000, "the link is back, the page connects again");
        now = 123_000;
        wait.voice(true);
        ends(ShareWait.NONE, "and talks again");

        now = 200_000;
        wait.voice(false);
        now = 201_000;
        wait.link(false);
        ends(231_000, "the link went after the voice");
        now = 240_000;
        wait.link(true);
        wait.voice(true);
        now = 280_000;
        wait.voice(false);
        ends(284_000, "a loss long ago gives no more time");
        wait.gone();
        ends(ShareWait.NONE, "the page went: no wait is left");
        wait.voice(false);
        wait.link(true);
        ends(ShareWait.NONE, "a new page that has said nothing sets none");

        String shared = source("../desktop/src/shared/model/call-share.ts"), page = source("../desktop/src/ui/chat/call/share-link.ts");
        assertions += 2;
        if (number(shared, "DROP_GRACE_MS") != ShareWait.LINK_MS) throw new AssertionError("the app waits for a lost link as long as the page and the PC");
        if (number(page, "SHARE_GONE_MS") >= ShareWait.VOICE_GONE_MS) throw new AssertionError("a living page ends its share before the app does");
        System.out.println("ShareWaitTest: " + assertions + " assertions passed");
    }

    private static String source(String path) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), path)), StandardCharsets.UTF_8);
    }

    private static long number(String source, String name) {
        Matcher found = Pattern.compile("export const " + name + " = ([0-9_]+);").matcher(source);
        if (!found.find()) throw new AssertionError(name + " is gone");
        return Long.parseLong(found.group(1).replace("_", ""));
    }
}
