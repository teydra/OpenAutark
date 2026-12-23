package com.teydralab.autark.android.shell;

/**
 * Switched off while the helper is away: whether the app's right to settings can go back over wireless debugging now.
 * Owns: that decision. Never: the way itself (ShellReturn.givenBack), or Android (the host test reads it).
 */
enum ShellGiveBack {
    /** The app no longer holds it, or no way is left without the person. */
    DONE,
    /** Not on a Wi-Fi where Android does not ask: the next one tries again. */
    WAIT,
    TRY,
    /** Only a helper that still runs can take it, and one that lives comes to a new app process: the door stays open for it a little longer. */
    LATE;

    /** Android forgets a paired key a week after the pairing. */
    static final long FORGOTTEN_MS = 7 * 24 * 3_600_000L;
    /** The helper looks for the app's process every five seconds; a phone that has just started, or is busy, takes its time. */
    static final long LATE_MS = 2 * 60_000;

    /** `held`: the app has the right; `age`: ms since the pairing; `known`: on a Wi-Fi the person allowed; `up`: ms this process runs awake;
     *  `lives`: a helper came in since the phone started, so one may still run (a restart ends it). */
    static ShellGiveBack of(boolean held, int sdk, boolean byHand, ShellWhy why, long age, boolean known, long up, boolean lives) {
        if (!held) return DONE;
        if (sdk < 33 || byHand || why == ShellWhy.PAIR || age > FORGOTTEN_MS) return lives && up < LATE_MS ? LATE : DONE;
        return known ? TRY : WAIT;
    }
}
