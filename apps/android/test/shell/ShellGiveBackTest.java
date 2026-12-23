package com.teydralab.autark.android.shell;

/** Switched off without the helper: when the app tries to give its right to settings back, when it waits, and when nothing is left to try. */
public final class ShellGiveBackTest {
    private static final long HOUR = 3_600_000L, WEEK = 7 * 24 * HOUR;
    private static int checks;

    public static void main(String[] args) {
        // How long the app's process runs decides only where nothing but a late helper can take the right (3.1.62),
        // and only while one may still run: a restart of the phone ends it, so "a few minutes" would be said for nothing
        for (boolean lives : new boolean[] { true, false }) for (long up : new long[] { 0, ShellGiveBack.LATE_MS - 1, ShellGiveBack.LATE_MS, 24 * HOUR }) {
            ShellGiveBack closed = lives && up < ShellGiveBack.LATE_MS ? ShellGiveBack.LATE : ShellGiveBack.DONE;
            equal(ShellGiveBack.TRY, ShellGiveBack.of(true, 34, false, ShellWhy.NOTHING, HOUR, true, up, lives), "held, on a Wi-Fi the person allowed");
            equal(ShellGiveBack.WAIT, ShellGiveBack.of(true, 34, false, ShellWhy.NOTHING, HOUR, false, up, lives), "away from it: the next one tries again");
            // Each of these alone closes the way over wireless debugging, on an allowed Wi-Fi and away from one: waiting for a Wi-Fi would keep the pairing owed for ever
            for (boolean known : new boolean[] { true, false }) {
                String where = (known ? ", on an allowed Wi-Fi" : ", away from it") + ", up " + up + (lives ? "" : ", the phone started anew");
                equal(ShellGiveBack.DONE, ShellGiveBack.of(false, 34, false, ShellWhy.NOTHING, HOUR, known, up, lives), "the app no longer holds the right" + where);
                equal(ShellGiveBack.DONE, ShellGiveBack.of(false, 32, false, ShellWhy.NOTHING, HOUR, known, up, lives), "nor on Android 12" + where);
                equal(closed, ShellGiveBack.of(true, 32, false, ShellWhy.NOTHING, HOUR, known, up, lives), "Android 12 asks the person each time" + where);
                equal(closed, ShellGiveBack.of(true, 34, true, ShellWhy.NOTHING, HOUR, known, up, lives), "only the person can switch wireless debugging on" + where);
                equal(closed, ShellGiveBack.of(true, 34, false, ShellWhy.PAIR, HOUR, known, up, lives), "Android forgot the key" + where);
                equal(closed, ShellGiveBack.of(true, 34, false, ShellWhy.NOTHING, WEEK + 1, known, up, lives), "paired longer ago than Android keeps a key" + where);
                ShellGiveBack open = known ? ShellGiveBack.TRY : ShellGiveBack.WAIT;
                equal(open, ShellGiveBack.of(true, 33, false, ShellWhy.NOTHING, HOUR, known, up, lives), "Android 13 is the first that needs no person" + where);
                equal(open, ShellGiveBack.of(true, 37, false, ShellWhy.NOTHING, HOUR, known, up, lives), "Android 17" + where);
                equal(open, ShellGiveBack.of(true, 34, false, ShellWhy.NOTHING, WEEK, known, up, lives), "a week to the millisecond still counts" + where);
                for (ShellWhy why : ShellWhy.values()) if (why != ShellWhy.PAIR)
                    equal(open, ShellGiveBack.of(true, 34, false, why, HOUR, known, up, lives), why + " does not end it" + where);
            }
        }
        if (ShellGiveBack.LATE_MS < 60_000) throw new AssertionError("twelve seconds were too short: the helper that came later left the app its right");
        System.out.println("ShellGiveBackTest: " + (checks + 1) + " checks passed");
    }

    private static void equal(Object expected, Object got, String what) {
        if (!expected.equals(got)) throw new AssertionError(what + ": expected " + expected + ", got " + got);
        checks += 1;
    }
}
