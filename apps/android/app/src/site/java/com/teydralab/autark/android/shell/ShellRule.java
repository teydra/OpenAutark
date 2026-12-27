package com.teydralab.autark.android.shell;

/**
 * What ShellReturn decides from what it has seen: what a look does while the helper is away, how long an agent's next question waits,
 * and whose wireless debugging it is; and for ShellHelper, when a pairing may be ended.
 * Owns: these decisions. Never: the way itself (ShellReturn), a sentence for people, or Android (the host test reads it).
 */
final class ShellRule {
    /** Why the app looks: a Wi-Fi, its own start or its own rounds; the helper ended; an agent asked. */
    enum Cause { JOINED, GONE, ASKED }

    enum Next {
        /** Nothing to do, and nothing to say. */
        REST(null),
        /** The phone ended the helper soon after it came: not at once again. */
        LATER(null),
        /** The last try is too fresh: what it found still holds. */
        WAIT(null),
        TRY(null),
        TAP(ShellWhy.TAP), WIFI(ShellWhy.WIFI), ELSEWHERE(ShellWhy.ELSEWHERE), HAND(ShellWhy.HAND), SETUP(ShellWhy.SETUP);

        /** What stands in the way and only the person, or another Wi-Fi, can change; else null. */
        final ShellWhy why;

        Next(ShellWhy why) { this.why = why; }
    }

    static final long SHORT_LIFE_MS = 10 * 60_000, LATER_MS = 30 * 60_000, AGAIN_MS = 60_000;
    /** Longer than the helper leaves wireless debugging on before it switches it off itself (ShellHelper.LENT_MS), with its rounds. */
    static final long HELPED_MS = 40_000;
    /** How often the renewal may switch wireless debugging on, where the helper cannot see the port. */
    static final long ANNOUNCED_MS = 6 * 3_600_000L;
    /** By then Android has a pairing up, which took it under a tenth of a second on the emulators. */
    static final long PAIRING_UP_MS = 5_000;

    private ShellRule() { }

    /**
     * `agents`: they may use this phone; `wifi`: it is on one; `known`: on one the person allowed; `usb`: USB debugging reads on;
     * `came`: ms since a helper last came; `tried`: since the last try ended; `started`: since a helper was started that has not come
     * (both -1: none); `missed`: looks in a row that brought none.
     */
    static Next next(Cause cause, int sdk, boolean agents, boolean wifi, boolean known, boolean byHand, boolean usb, long came, long tried, long started, int missed) {
        if (!agents) return Next.REST;
        if (cause == Cause.GONE && came < SHORT_LIFE_MS) return Next.LATER;
        if (sdk < 33) return Next.TAP; // its list of trusted networks does not outlive a restart, so no Wi-Fi brings it back by itself
        if (!known) return byHand ? Next.HAND : wifi ? Next.ELSEWHERE : Next.WIFI;
        if (sdk <= 36 && !usb) return Next.SETUP; // from 17 on an app always reads 0
        if (cause == Cause.ASKED) return tried >= 0 && tried < patience(missed) ? Next.WAIT : Next.TRY; // after the reasons above, which cost nothing: an agent hears them at once
        return started >= 0 && started < LATER_MS ? Next.WAIT : Next.TRY;
    }

    /** How long an agent's question waits after the last try: each try has wireless debugging on for up to 20 seconds. */
    static long patience(int missed) { return Math.min(LATER_MS, AGAIN_MS << Math.min(10, Math.max(0, missed - 1))); }

    /** What a look ends with that brought no helper. Once says nothing yet, twice in a row the person is needed. */
    static ShellWhy missed(ShellWhy why, boolean started, int missed) {
        return why != ShellWhy.NOTHING || missed < 2 ? why : started ? ShellWhy.LOST : ShellWhy.SILENT;
    }

    /** Wireless debugging stays on: it was before, not by Autark, and also before the person came to pair (`before`; null: no pairing goes on). */
    static boolean stays(boolean was, boolean ours, Boolean before) { return was && !ours && (before == null || before); }

    /** Autark's note that it switched wireless debugging on is `noted` ms old, -1: from another start of the phone. By now the helper may have
     *  switched it off, and the person on for themselves: it is asked first. */
    static boolean askHelper(long noted) { return noted > HELPED_MS; }

    /** The renewal may look for the port over Wi-Fi: only where Android does not ask, and `since` the last time (-1: never) long enough. */
    static boolean announce(boolean known, long since) { return known && (since < 0 || since >= ANNOUNCED_MS); }

    /** How long a pairing opened `open` ms ago still has to stay before it is ended. `shown`: its port showed, so it is up. Android misses an end that
     *  comes sooner and then waits for that pairing (14.1.15, run 51675585471: Android 12, 13 and 14 restarted). */
    static long settles(boolean shown, long open) { return shown ? 0 : Math.max(0, PAIRING_UP_MS - open); }
}
