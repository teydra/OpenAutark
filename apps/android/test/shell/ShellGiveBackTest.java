package com.teydralab.autark.android.shell;

/** Switched off without the helper: when the app tries to give its right to settings back, when it waits, and when nothing is left to try. */
public final class ShellGiveBackTest {
    private static final long HOUR = 3_600_000L, WEEK = 7 * 24 * HOUR;
    private static int checks;

    public static void main(String[] args) {
        equal(ShellGiveBack.TRY, ShellGiveBack.of(true, 34, false, ShellWhy.NOTHING, HOUR, true), "held, on a Wi-Fi the person allowed");
        equal(ShellGiveBack.WAIT, ShellGiveBack.of(true, 34, false, ShellWhy.NOTHING, HOUR, false), "away from it: the next one tries again");
        // Each of these alone ends it, on an allowed Wi-Fi and away from one: waiting would keep the pairing owed for ever
        for (boolean known : new boolean[] { true, false }) {
            String where = known ? ", on an allowed Wi-Fi" : ", away from it";
            equal(ShellGiveBack.DONE, ShellGiveBack.of(false, 34, false, ShellWhy.NOTHING, HOUR, known), "the app no longer holds the right" + where);
            equal(ShellGiveBack.DONE, ShellGiveBack.of(true, 32, false, ShellWhy.NOTHING, HOUR, known), "Android 12 asks the person each time" + where);
            equal(ShellGiveBack.DONE, ShellGiveBack.of(true, 34, true, ShellWhy.NOTHING, HOUR, known), "only the person can switch wireless debugging on" + where);
            equal(ShellGiveBack.DONE, ShellGiveBack.of(true, 34, false, ShellWhy.PAIR, HOUR, known), "Android forgot the key" + where);
            equal(ShellGiveBack.DONE, ShellGiveBack.of(true, 34, false, ShellWhy.NOTHING, WEEK + 1, known), "paired longer ago than Android keeps a key" + where);
            ShellGiveBack open = known ? ShellGiveBack.TRY : ShellGiveBack.WAIT;
            equal(open, ShellGiveBack.of(true, 33, false, ShellWhy.NOTHING, HOUR, known), "Android 13 is the first that needs no person" + where);
            equal(open, ShellGiveBack.of(true, 37, false, ShellWhy.NOTHING, HOUR, known), "Android 17" + where);
            equal(open, ShellGiveBack.of(true, 34, false, ShellWhy.NOTHING, WEEK, known), "a week to the millisecond still counts" + where);
            for (ShellWhy why : ShellWhy.values()) if (why != ShellWhy.PAIR)
                equal(open, ShellGiveBack.of(true, 34, false, why, HOUR, known), why + " does not end it" + where);
        }
        System.out.println("ShellGiveBackTest: " + checks + " checks passed");
    }

    private static void equal(Object expected, Object got, String what) {
        if (!expected.equals(got)) throw new AssertionError(what + ": expected " + expected + ", got " + got);
        checks += 1;
    }
}
