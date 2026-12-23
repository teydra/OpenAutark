package com.teydralab.autark.android.shell;

/** What the page and the agent say while the helper is away: "pair it again" stays until it is paired again. */
public final class ShellWhyTest {
    private static int checks;

    public static void main(String[] args) {
        equal(ShellWhy.PAIR, of(AdbFailure.Kind.NOT_PAIRED), "Android does not know the key");
        equal(ShellWhy.SETUP, of(AdbFailure.Kind.NOT_THERE), "wireless debugging does not come on");
        equal(ShellWhy.NOTHING, of(AdbFailure.Kind.TIMEOUT), "a try that may go better");
        // The beta after Android 17, run 51278225587: the page said "tap Connect to switch it on again", and Connect cannot
        equal(ShellWhy.HAND, ShellWhy.of(new AdbFailure(AdbFailure.Kind.NOT_THERE, "refused", new SecurityException())), "Android lets no app switch wireless debugging on");
        // Android 17, run 51253346885: NOT_PAIRED, eleven seconds later NOT_THERE, and the page said "Debugging is off" beside the notice "Tap to pair it again"
        for (AdbFailure.Kind later : AdbFailure.Kind.values()) equal(ShellWhy.PAIR, ShellWhy.PAIR.then(of(later)), "forgotten, then " + later);
        for (ShellWhy later : ShellWhy.values()) equal(ShellWhy.PAIR, ShellWhy.PAIR.then(later), "forgotten, then " + later);
        for (ShellWhy before : ShellWhy.values()) if (before != ShellWhy.PAIR)
            for (ShellWhy later : ShellWhy.values()) equal(later, before.then(later), before + " says nothing about what comes after it");
        System.out.println("ShellWhyTest: " + checks + " checks passed");
    }

    private static ShellWhy of(AdbFailure.Kind kind) { return ShellWhy.of(new AdbFailure(kind, "test")); }

    private static void equal(Object expected, Object got, String what) {
        if (!expected.equals(got)) throw new AssertionError(what + ": expected " + expected + ", got " + got);
        checks += 1;
    }
}
