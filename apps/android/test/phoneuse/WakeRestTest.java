// Owns: host checks of WakeRest: "Hey Autark" listens on for the chosen time after somebody was there, then rests until somebody is there
// again; each sign starts the time anew; the time is the clock's, also when the processor slept through it; "always" never rests; the log
// has one line for the beginning of a rest and one for its end. Never: a device, or who counts as somebody (WakeWordTest reads that).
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
        check(!rest.rests(20 * MIN - 1, 0, 15) && rest.due(20 * MIN - 1, 15) == 20 * MIN, "it listens until the last moment, and the next look comes exactly then");
        check(rest.rests(20 * MIN, 1_000, 15) && log.size() == 1 && log.get(0).startsWith("nobody was there for 900 s, it rests"), "then it rests, and the log says so");
        check(rest.rests(20 * MIN + 1, 1_001, 15) && log.size() == 1, "looking again changes nothing");
        check(rest.due(20 * MIN, 15) == 20 * MIN + WakeRest.CHECK_MS, "a rest is looked at now and then, never at once again");
        check(rest.rests(500 * MIN, 1_000, 15), "it does not end by itself, however long");
        rest.there(520 * MIN, 1_000 + 25 * MIN, "the phone was lifted");
        check(log.size() == 2 && log.get(1).equals("the rest ends after 30000 s: the phone was lifted; the processor slept 95 % of it"), log.toString());
        check(!rest.rests(520 * MIN, 0, 15) && !rest.rests(535 * MIN - 1, 0, 15) && rest.rests(535 * MIN, 0, 15), "it listens at once, and the time runs anew");
    }

    private static void anew() {
        List<String> log = new ArrayList<>();
        WakeRest rest = new WakeRest(0, log::add);
        rest.there(14 * MIN, 0, "the words were heard");
        check(log.isEmpty(), "somebody there while it listens: nothing to say");
        check(!rest.rests(28 * MIN, 0, 15) && rest.rests(29 * MIN, 0, 15), "words shortly before the end start the time anew");
    }

    /** The processor slept through the end of the time: the first look after it finds it over. */
    private static void asleep() {
        List<String> log = new ArrayList<>();
        WakeRest rest = new WakeRest(0, log::add);
        check(rest.rests(3 * 60 * MIN, 2_000, 15), "by the clock, not by a timer that stood still");
        rest.there(3 * 60 * MIN, 2_000, "the screen is on");
        check(log.get(1).endsWith("the processor slept 0 % of it"), "a rest that ends in the same moment divides by nothing");
    }

    /** In a rest the phone is told not to listen at all (its switch, no company), and may again later, still dark: no silent second rest. */
    private static void stopped() {
        List<String> log = new ArrayList<>();
        WakeRest rest = new WakeRest(0, log::add);
        rest.ends(5 * MIN, 0, "nothing to end");
        check(log.isEmpty() && rest.rests(15 * MIN, 0, 15), "without a rest there is nothing to end, and the time is not started anew");
        rest.ends(20 * MIN, 5 * MIN, "no rest is due any more");
        check(log.size() == 2 && log.get(1).equals("the rest ends after 300 s: no rest is due any more; the processor slept 0 % of it"), log.toString());
        check(rest.rests(60 * MIN, 5 * MIN, 15) && log.size() == 3 && log.get(2).startsWith("nobody was there for 3600 s, it rests"), "nobody came meanwhile: it rests at once, and the log says so");
    }

    private static void choice() {
        WakeRest rest = new WakeRest(0, line -> { throw new AssertionError(line); });
        check(!rest.rests(10_000 * MIN, 0, WakeRest.ALWAYS) && rest.due(10_000 * MIN, WakeRest.ALWAYS) == Long.MAX_VALUE, "always: it never rests and needs no look");
        check(!rest.rests(29 * MIN, 0, 30) && !rest.rests(59 * MIN, 0, 60), "30 minutes and 1 hour are what they say");
        int after = WakeRest.USUAL;
        StringBuilder rows = new StringBuilder();
        for (int tap = 0; tap < 4; tap++, after = WakeRest.next(after)) rows.append(WakeRest.row(after)).append('\n');
        check(after == WakeRest.USUAL && rows.toString().equals("Screen off: listens 15 minutes\nScreen off: listens 30 minutes\nScreen off: listens 1 hour\nScreen off: listens always\n"),
                "each tap is the next choice, and the fourth is the first again: " + rows);
        check(WakeRest.after(15) == 15 && WakeRest.after(WakeRest.ALWAYS) == WakeRest.ALWAYS && WakeRest.after(7) == WakeRest.USUAL && WakeRest.next(7) == WakeRest.USUAL,
                "a stored number that is no choice counts as the usual one, never as always");
        check(WakeRest.back(true).equals("Power button or a lift wakes it") && WakeRest.back(false).equals("The power button wakes it"),
                "a lift is promised only on a phone that feels it");
    }

    public static void main(String[] args) {
        course();
        anew();
        asleep();
        stopped();
        choice();
        System.out.println("WakeRestTest: " + assertions + " assertions passed");
    }
}
