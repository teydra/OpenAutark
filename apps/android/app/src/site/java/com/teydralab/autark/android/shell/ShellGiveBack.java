package com.teydralab.autark.android.shell;

/**
 * Switched off while the helper is away: whether the app's right to settings can go back over wireless debugging now.
 * Owns: that decision. Never: the way itself (ShellReturn.givenBack), or Android (the host test reads it).
 */
enum ShellGiveBack {
    /** The app no longer holds it, or this way cannot open any more without the person. */
    DONE,
    /** Not on a Wi-Fi where Android does not ask: the next one tries again. */
    WAIT,
    TRY;

    /** Android forgets a paired key a week after the pairing. */
    static final long FORGOTTEN_MS = 7 * 24 * 3_600_000L;

    /** `held`: the app has the right; `age`: ms since the pairing; `known`: on a Wi-Fi the person allowed. */
    static ShellGiveBack of(boolean held, int sdk, boolean byHand, ShellWhy why, long age, boolean known) {
        if (!held || sdk < 33 || byHand || why == ShellWhy.PAIR || age > FORGOTTEN_MS) return DONE;
        return known ? TRY : WAIT;
    }
}
