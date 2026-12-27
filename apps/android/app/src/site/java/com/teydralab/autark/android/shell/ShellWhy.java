package com.teydralab.autark.android.shell;

/**
 * Why the helper is not there, as far as the app knows: what the page (ShellSetup) and an agent's answer (FullAccess) go by.
 * Owns: the reasons, and which of them a later one replaces. Never: a sentence for people, or Android (the host test reads it).
 */
enum ShellWhy {
    NOTHING,
    /** On no Wi-Fi. */
    WIFI,
    /** On a Wi-Fi the person has not allowed yet: one tap there. */
    ELSEWHERE,
    /** Android 12 asks the person again after each restart. */
    TAP,
    /** Android forgot the key. */
    PAIR,
    /** Android or the person keeps debugging off. */
    SETUP,
    /** From Android 17 on no app reads whether debugging is on, and no search found it. */
    SILENT,
    /** Android starts the helper, and it does not come, twice in a row. */
    LOST,
    /** The app may not switch wireless debugging on, because Android lets no app (ShellState.byHand) or it has no right to: the person does, then taps Connect. */
    HAND;

    /** `left`: tries that still follow; one missed search says nothing yet. */
    static ShellWhy of(AdbFailure failed, int left) {
        if (failed.kind == AdbFailure.Kind.SILENT) return left > 0 ? NOTHING : SILENT;
        if (failed.kind == AdbFailure.Kind.NOT_THERE) return failed.getCause() instanceof SecurityException ? HAND : SETUP;
        return failed.kind == AdbFailure.Kind.NOT_PAIRED ? PAIR : NOTHING;
    }

    /** A forgotten key stays forgotten when a later try does not even reach Android: only a new pairing, or the helper itself, ends PAIR. */
    ShellWhy then(ShellWhy next) { return this == PAIR ? PAIR : next; }
}
