package com.teydralab.autark.android.shell;

/** What the page and the agent say while the helper is away: "pair it again" stays until it is paired again. */
public final class ShellWhyTest {
    private static int checks;

    public static void main(String[] args) {
        equal(ShellWhy.PAIR, of(AdbFailure.Kind.NOT_PAIRED), "Android does not know the key");
        equal(ShellWhy.SETUP, of(AdbFailure.Kind.NOT_THERE), "wireless debugging does not come on");
        equal(ShellWhy.NOTHING, of(AdbFailure.Kind.TIMEOUT), "a try that may go better");
        // The beta after Android 17, run 51278225587: the page said "tap Connect to switch it on again", and Connect cannot
        equal(ShellWhy.HAND, ShellWhy.of(new AdbFailure(AdbFailure.Kind.NOT_THERE, "refused", new SecurityException()), 0), "Android lets no app switch wireless debugging on");
        // Android 17 tells no app whether debugging is on (3.1.62): one search that missed the port ended all three tries with "Debugging is off on this phone"
        for (int sdk : new int[] { 31, 34, 36, 37, 38 }) {
            AdbFailure refused = new AdbFailure(AdbFailure.Kind.NOT_THERE, "refused", new SecurityException());
            equal(AdbFailure.Kind.TIMEOUT, AdbFailure.missed(sdk, true, null).kind, "it reads on: only its port was missed, on " + sdk);
            equal(AdbFailure.Kind.TIMEOUT, AdbFailure.missed(sdk, true, refused).kind, "the person has just switched it on, on " + sdk);
            equal(refused, AdbFailure.missed(sdk, false, refused), "refused, and the person did not switch it on, on " + sdk);
            equal(sdk > 36 ? AdbFailure.Kind.SILENT : AdbFailure.Kind.NOT_THERE, AdbFailure.missed(sdk, false, null).kind, "a 0 is known to be off only where an app may read it, on " + sdk);
        }
        for (int left : new int[] { 2, 1 }) equal(ShellWhy.NOTHING, ShellWhy.of(AdbFailure.missed(37, false, null), left), "one missed search, tries left " + left);
        equal(ShellWhy.SILENT, ShellWhy.of(AdbFailure.missed(37, false, null), 0), "no try found it: that is said, and not \"off\"");
        for (int left : new int[] { 2, 0 }) equal(ShellWhy.SETUP, ShellWhy.of(new AdbFailure(AdbFailure.Kind.NOT_THERE, "USB debugging was switched off on the phone"), left), "known to be off: no more tries, left " + left);
        // Android 14 and 17, run 51389695900: adbd read its list before Android had written the new key to it, and the page said "pair it again" right after a good pairing
        for (AdbFailure.Kind kind : AdbFailure.Kind.values()) {
            AdbFailure failed = new AdbFailure(kind, "test");
            for (long since : new long[] { 0, 200, 9_999 }) equal(kind == AdbFailure.Kind.NOT_PAIRED, failed.tooSoon(since), kind + ", " + since + " ms after the pairing: only a refused key is worth another try");
            for (long since : new long[] { 10_000, 7 * 24 * 3_600_000L, -1, System.currentTimeMillis() }) equal(false, failed.tooSoon(since), kind + ", " + since + " ms after the pairing: said at once");
        }
        // Android 17, run 51253346885: NOT_PAIRED, eleven seconds later NOT_THERE, and the page said "Debugging is off" beside the notice "Tap to pair it again"
        for (AdbFailure.Kind later : AdbFailure.Kind.values()) equal(ShellWhy.PAIR, ShellWhy.PAIR.then(of(later)), "forgotten, then " + later);
        for (ShellWhy later : ShellWhy.values()) equal(ShellWhy.PAIR, ShellWhy.PAIR.then(later), "forgotten, then " + later);
        for (ShellWhy before : ShellWhy.values()) if (before != ShellWhy.PAIR)
            for (ShellWhy later : ShellWhy.values()) equal(later, before.then(later), before + " says nothing about what comes after it");
        System.out.println("ShellWhyTest: " + checks + " checks passed");
    }

    private static ShellWhy of(AdbFailure.Kind kind) { return ShellWhy.of(new AdbFailure(kind, "test"), 0); }

    private static void equal(Object expected, Object got, String what) {
        if (!expected.equals(got)) throw new AssertionError(what + ": expected " + expected + ", got " + got);
        checks += 1;
    }
}
