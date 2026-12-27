package com.teydralab.autark.android.shell;

/** What the app does while the helper is away, and that wireless debugging stays on only for the person who had it on. */
public final class ShellRuleTest {
    private static final int[] FROM_13 = { 33, 34, 36, 37, 38 };
    private static int checks;

    public static void main(String[] args) {
        stays();
        reasons();
        tries();
        missed();
        // The app's note is old: the helper may have switched off long ago, and the person on for themselves
        equal(false, ShellRule.askHelper(-1), "noted before a restart of the phone: no helper is left to ask, off at once");
        equal(false, ShellRule.askHelper(2_000), "the app ended seconds ago: off at once");
        equal(true, ShellRule.askHelper(60_000), "a minute later the helper is asked first");
        equal(false, ShellRule.announce(false, -1), "not where Android would ask the person");
        equal(true, ShellRule.announce(true, -1), "the first time at once");
        equal(false, ShellRule.announce(true, 3_600_000), "not every hour: wireless debugging goes on for it");
        equal(true, ShellRule.announce(true, ShellRule.ANNOUNCED_MS), "some hours later again, long before Android's week is over");
        // Android misses the end of a pairing it has not brought up yet, and waits for it from then on
        equal(5_000L, ShellRule.settles(false, 0), "just opened and no port seen: not ended yet");
        equal(4_998L, ShellRule.settles(false, 2), "nor 2 ms later, as in the run that found it");
        equal(0L, ShellRule.settles(false, 5_000), "by now it is up");
        equal(0L, ShellRule.settles(false, 40_000), "and long after it at once");
        equal(0L, ShellRule.settles(true, 60), "its port showed: ended at once");
        System.out.println("ShellRuleTest: " + checks + " checks passed");
    }

    /** The one place where a quiet mistake leaves debugging on, or takes the person's own away: every case stands here. */
    private static void stays() {
        for (Boolean before : new Boolean[] { null, true, false }) {
            equal(false, ShellRule.stays(false, false, before), "it was off, before the pairing " + before);
            equal(false, ShellRule.stays(false, true, before), "it was off and noted as Autark's, before the pairing " + before);
            equal(false, ShellRule.stays(true, true, before), "Autark left it on itself, before the pairing " + before);
        }
        equal(true, ShellRule.stays(true, false, null), "the person has it on");
        equal(true, ShellRule.stays(true, false, true), "they had it on before they came to pair");
        equal(false, ShellRule.stays(true, false, false), "they switched it on only for the pairing");
    }

    private static void reasons() {
        for (ShellRule.Cause cause : ShellRule.Cause.values()) {
            for (int sdk : new int[] { 32, 33, 36, 37, 38 }) equal(ShellRule.Next.REST, look(cause, sdk, false, true, true, false, true), "agents may not use this phone: nothing is started for them");
            equal(ShellRule.Next.TAP, look(cause, 32, true, false, false, false, true), "Android 12 needs the person on any Wi-Fi, also " + cause);
            for (int sdk : FROM_13) {
                equal(ShellRule.Next.WIFI, look(cause, sdk, true, false, false, false, true), "no Wi-Fi, Android " + sdk);
                equal(ShellRule.Next.ELSEWHERE, look(cause, sdk, true, true, false, false, true), "a Wi-Fi the person did not allow is never tried, Android " + sdk);
                equal(ShellRule.Next.HAND, look(cause, sdk, true, true, false, true, true), "only the person can switch it on there, Android " + sdk);
                equal(sdk <= 36 ? ShellRule.Next.SETUP : ShellRule.Next.TRY, look(cause, sdk, true, true, true, false, false), "USB debugging reads off: known only up to 16, Android " + sdk);
                equal(ShellRule.Next.TRY, look(cause, sdk, true, true, true, true, true), "the person may have switched it on by hand, Android " + sdk);
            }
        }
        for (ShellRule.Next next : ShellRule.Next.values()) if (next.why != null) equal(next.name(), next.why.name(), "the reason is the one the page and the agent know");
        // Run 51432933843: 44 s after its return the agent heard "starting again", and no notice came
        equal(ShellRule.Next.SETUP, ShellRule.next(ShellRule.Cause.ASKED, 36, true, true, true, false, false, 44_000, 1_000, -1, 5), "what can be read is told at once, however fresh the last try");
    }

    private static void tries() {
        equal(ShellRule.Next.LATER, asked(ShellRule.Cause.GONE, 60_000, -1, -1, 0), "a phone that ends the helper after a minute is not circled");
        equal(ShellRule.Next.TRY, asked(ShellRule.Cause.GONE, ShellRule.SHORT_LIFE_MS, -1, -1, 0), "one that ran for ten minutes comes back at once");
        // Run 51454364367: behind Android's crash window wireless debugging went on six times, 21 s each
        equal(ShellRule.Next.WAIT, asked(ShellRule.Cause.JOINED, 0, 1_000, 21_000, 1), "a started helper comes by itself");
        equal(ShellRule.Next.TRY, asked(ShellRule.Cause.JOINED, 0, 1_000, ShellRule.LATER_MS, 1), "half an hour later it does not come any more");
        equal(ShellRule.Next.TRY, asked(ShellRule.Cause.JOINED, 0, 1_000, -1, 9), "a Wi-Fi the phone joins is tried whatever went wrong on the last one");
        equal(ShellRule.Next.TRY, asked(ShellRule.Cause.ASKED, 0, -1, -1, 0), "an agent's first question");
        equal(ShellRule.Next.WAIT, asked(ShellRule.Cause.ASKED, 0, 59_000, -1, 1), "asked again within the minute");
        equal(ShellRule.Next.TRY, asked(ShellRule.Cause.ASKED, 0, 60_000, 60_000, 1), "\"ask again in a minute\" (FullAccess) is true after the first miss, started or not");
        equal(ShellRule.Next.WAIT, asked(ShellRule.Cause.ASKED, 0, 60_000, 60_000, 2), "and longer after the second");
        long last = 0;
        for (int missed = 1; missed < 100; missed++) {
            long now = ShellRule.patience(missed);
            equal(true, now >= last && now >= ShellRule.AGAIN_MS && now <= ShellRule.LATER_MS, "never shorter, never over half an hour, after " + missed);
            last = now;
        }
        equal(ShellRule.LATER_MS, last, "and it gets there");
        equal(ShellRule.AGAIN_MS, ShellRule.patience(0), "none missed");
    }

    private static void missed() {
        for (boolean started : new boolean[] { true, false }) equal(ShellWhy.NOTHING, ShellRule.missed(ShellWhy.NOTHING, started, 1), "once says nothing yet");
        for (int times : new int[] { 2, 3, 40 }) {
            equal(ShellWhy.LOST, ShellRule.missed(ShellWhy.NOTHING, true, times), "started and not come, " + times + " times");
            equal(ShellWhy.SILENT, ShellRule.missed(ShellWhy.NOTHING, false, times), "not even reached, " + times + " times");
        }
        for (ShellWhy why : ShellWhy.values()) if (why != ShellWhy.NOTHING)
            for (int times : new int[] { 1, 2 }) equal(why, ShellRule.missed(why, true, times), "a reason that is known stays");
    }

    private static ShellRule.Next look(ShellRule.Cause cause, int sdk, boolean agents, boolean wifi, boolean known, boolean byHand, boolean usb) {
        return ShellRule.next(cause, sdk, agents, wifi, known, byHand, usb, ShellRule.SHORT_LIFE_MS, -1, -1, 0);
    }

    private static ShellRule.Next asked(ShellRule.Cause cause, long came, long tried, long started, int missed) {
        return ShellRule.next(cause, 34, true, true, true, false, true, came, tried, started, missed);
    }

    private static void equal(Object expected, Object got, String what) {
        if (!expected.equals(got)) throw new AssertionError(what + ": expected " + expected + ", got " + got);
        checks += 1;
    }
}
