// Owns: host checks of Again (Einfach-Runde 29.11.2026), the Java mirror of apps/desktop/src/shared/flow/again.ts: the four
// paces (plus the phone's own FRONT) and the formula first × 2^(tries−1), at most max, a hint that wins only when longer; the callers that moved onto it
// (UseLink, PhoneConnection, TodoButton) are read from their sources. Never: a timer.
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public final class AgainTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) throws Exception {
        check(Again.PAGE.first == 500 && Again.PAGE.max == 10_000, "PAGE 500 ms → 10 s");
        check(Again.LINK.first == 1_000 && Again.LINK.max == 30_000, "LINK 1 s → 30 s");
        check(Again.SEND.first == 5_000 && Again.SEND.max == 60_000, "SEND 5 s → 60 s");
        check(Again.WORK.first == 60_000 && Again.WORK.max == 30 * 60_000, "WORK 60 s → 30 min");
        // tries 1..8 for each pace, the numbers of again.ts
        long[] page = { 500, 1_000, 2_000, 4_000, 8_000, 10_000, 10_000, 10_000 };
        long[] link = { 1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000 };
        long[] send = { 5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000, 60_000 };
        long[] work = { 60_000, 120_000, 240_000, 480_000, 960_000, 1_800_000, 1_800_000, 1_800_000 };
        for (int tries = 1; tries <= 8; tries++) {
            check(Again.againIn(tries, Again.PAGE, 0) == page[tries - 1], "PAGE try " + tries);
            check(Again.againIn(tries, Again.LINK, 0) == link[tries - 1], "LINK try " + tries);
            check(Again.againIn(tries, Again.SEND, 0) == send[tries - 1], "SEND try " + tries);
            check(Again.againIn(tries, Again.WORK, 0) == work[tries - 1], "WORK try " + tries);
            check(Again.againIn(tries, Again.LINK) == link[tries - 1], "no hint is the plain wait");
        }
        // below 1 counts as the first try; a huge count never overflows
        check(Again.againIn(0, Again.LINK) == 1_000 && Again.againIn(-5, Again.SEND) == 5_000, "tries below 1 are the first");
        check(Again.againIn(Integer.MAX_VALUE, Again.WORK) == 1_800_000, "a huge count stays at max");
        // a hint wins only when it is longer
        check(Again.againIn(1, Again.LINK, 5_000) == 5_000 && Again.againIn(1, Again.LINK, 1_000) == 1_000, "a longer hint wins");
        check(Again.againIn(3, Again.LINK, 2_000) == 4_000 && Again.againIn(6, Again.LINK, 30_000) == 30_000, "a shorter or equal hint does not");
        check(Again.againIn(6, Again.LINK, 90_000) == 90_000, "a hint beyond max still wins");

        String link$ = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseLink.java");
        String phone = source("app/src/main/java/com/teydralab/autark/android/relay/PhoneConnection.java");
        String button = source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java");
        check(!link$.contains("BACKOFF_MS") && !link$.contains("Thread.sleep") && !link$.contains("pause("), "UseLink waits for nothing itself: identity-sync P8 – it follows the connection's link (PhoneConnection's LINK pace)");
        check(phone.contains("Again.againIn(Math.max(0, attempt) + 1,") && phone.contains("Again.LINK") && !phone.contains("BACKOFF_MS"), "PhoneConnection waits the LINK pace");
        // FRONT, the phone's own pace while the app is in front (owner 27.11.2026: it reconnects fast by itself)
        check(Again.FRONT.first == 500 && Again.FRONT.max == 2_000, "FRONT 500 ms → 2 s");
        long[] front = { 500, 1_000, 2_000, 2_000, 2_000 };
        for (int tries = 1; tries <= front.length; tries++) check(Again.againIn(tries, Again.FRONT) == front[tries - 1], "FRONT try " + tries);
        check(phone.contains("front ? com.teydralab.autark.android.phoneuse.Again.FRONT : com.teydralab.autark.android.phoneuse.Again.LINK"), "PhoneConnection waits FRONT in front, LINK behind");
        check(button.contains("Again.againIn(outboxTries, Again.SEND)") && !button.contains("HELD_FIRST_MS") && !button.contains("HELD_MAX_MS"), "the bubble's outbox waits the SEND pace");
        // Einfach-Runde 2 point 27: the last own ladders moved onto the rule
        String rtc = source("app/src/main/java/com/teydralab/autark/android/relay/RtcPlan.java");
        String pcLinks = source("app/src/main/java/com/teydralab/autark/android/relay/PcLinks.java");
        check(rtc.contains("Again.againIn(++lost, Again.SEND)") && !rtc.contains("AGAIN_MS"), "a lost WebRTC way waits the SEND pace (was 30 s, 2 min, 10 min)");
        check(pcLinks.contains("PhoneConnection.backoff(count - 1, front && live() == 0)") && !pcLinks.contains("SPARE_MS") && !pcLinks.contains("BACKOFF_STEPS"),
                "a failing PC waits FRONT or LINK, no own minute after five steps");
        check(phone.contains("Math.min(CHECK_MS,") && !phone.contains("Math.min(15_000,"), "the loop's 15 s is a named alive check, not a ladder");
        System.out.println(assertions + " waiting-rule assertions passed.");
    }

    private static String source(String path) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), path)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }
}
