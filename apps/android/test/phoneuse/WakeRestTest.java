// Owns: host checks of WakeRest. While the screen is off, activity restarts the countdown but only screen-on ends a rest.
// Time keeps running while the processor sleeps. Each rest has one start and one end log line.
// Never: a device or how it detects activity.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;

public final class WakeRestTest {
    private static final long MIN = 60_000;
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static void course() {
        List<String> log = new ArrayList<>();
        WakeRest rest = new WakeRest(5 * MIN, log::add);
        long end = 35 * MIN;
        check(!rest.rests(end - 1, 0) && rest.due(end - 1) == end, "it listens until exactly 30 minutes idle");
        check(rest.rests(end, 1_000) && log.size() == 1
                && log.get(0).equals("no activity for 1800 s, it rests until the screen turns on"), "then it rests and logs why");
        check(rest.rests(end + 1, 1_001) && log.size() == 1, "looking again changes nothing");
        check(rest.due(end) == end + WakeRest.CHECK_MS, "a rest is checked periodically");
        rest.activity(500 * MIN);
        check(rest.rests(500 * MIN, 1_001) && log.size() == 1, "movement cannot end a rest");
        rest.there(535 * MIN, 1_000 + 25 * MIN, "the screen is on");
        check(log.size() == 2 && log.get(1).equals("the rest ends after 30000 s: the screen is on; the processor slept 95 % of it"), log.toString());
        check(!rest.rests(535 * MIN, 0) && !rest.rests(565 * MIN - 1, 0) && rest.rests(565 * MIN, 0),
                "screen-on resumes listening and restarts the full countdown");
    }

    private static void anew() {
        List<String> log = new ArrayList<>();
        WakeRest rest = new WakeRest(0, log::add);
        rest.activity(30 * MIN - 1); // Shake detected just before the original timeout.
        long afterShake = 60 * MIN - 1;
        check(!rest.rests(30 * MIN, 0) && rest.due(30 * MIN) == afterShake, "a shake restarts the full countdown");
        long words = afterShake - 1;
        rest.activity(words); // Wake word detected just before the new timeout.
        long afterWords = words + 30 * MIN;
        check(!rest.rests(afterShake, 0) && rest.due(afterShake) == afterWords, "a wake word also restarts the full countdown");
        check(!rest.rests(afterWords - 1, 0) && log.isEmpty(), "activity while listening does not start or end a rest");
        check(rest.rests(afterWords, 0) && log.size() == 1, "it rests exactly at the new timeout");
    }

    /** Said before the end of the time, looked at beyond it and answered then: nobody asked rests() meanwhile, and no rest begins in the take. */
    private static void answeredLate() {
        List<String> log = new ArrayList<>();
        WakeRest rest = new WakeRest(0, log::add);
        long answered = 30 * MIN + 4_000;
        rest.there(answered, 1_000, "the words were heard");
        check(!rest.rests(answered + 2_000, 3_000) && rest.due(answered + 2_000) == answered + 30 * MIN && log.isEmpty(), "a call answered past the end of the time restarts the full countdown");
    }

    /** The processor slept through the end of the time: the first look after it finds it over. */
    private static void asleep() {
        List<String> log = new ArrayList<>();
        WakeRest rest = new WakeRest(0, log::add);
        rest.activity(3 * 60 * MIN); // a motion callback arrives after the deadline but before the timer
        check(rest.rests(3 * 60 * MIN, 2_000), "by the clock, not by a timer that stood still");
        rest.there(3 * 60 * MIN, 2_000, "the screen is on");
        check(log.get(1).endsWith("the processor slept 0 % of it"), "a rest that ends in the same moment divides by nothing");
    }

    /** In a rest the phone is told not to listen at all (its switch, no company), and may again later, still dark: no silent second rest. */
    private static void stopped() {
        List<String> log = new ArrayList<>();
        WakeRest rest = new WakeRest(0, log::add);
        rest.ends(5 * MIN, 0, "nothing to end");
        check(log.isEmpty() && rest.rests(30 * MIN, 0), "without a rest there is nothing to end, and the time is not started anew");
        rest.ends(35 * MIN, 5 * MIN, "no rest is due any more");
        check(log.size() == 2 && log.get(1).equals("the rest ends after 300 s: no rest is due any more; the processor slept 0 % of it"), log.toString());
        check(rest.rests(60 * MIN, 5 * MIN) && log.size() == 3 && log.get(2).startsWith("no activity for 3600 s, it rests"), "nobody came meanwhile: it rests at once, and the log says so");
    }

    public static void main(String[] args) {
        WakeRest.Shake shake = new WakeRest.Shake();
        check(!shake.sample(0, 0, 0, 9.81f) && !shake.sample(50_000_000, 18, 0, 0)
                && !shake.sample(200_000_000, 19, 0, 0), "stationary phone and one sustained bump are not a shake");
        check(!shake.sample(250_000_000, 0, 0, 10) && shake.sample(350_000_000, 0, -18, 0), "two distinct peaks in a shake");
        check(!shake.sample(400_000_000, 0, 0, 10) && !shake.sample(450_000_000, 0, 0, 19)
                && !shake.sample(500_000_000, 0, 0, 10) && !shake.sample(2_000_000_000, 0, 0, 20), "isolated bumps do not add up");
        course();
        anew();
        answeredLate();
        asleep();
        stopped();
        System.out.println("WakeRestTest: " + assertions + " assertions passed");
    }
}
