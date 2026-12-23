package com.teydralab.autark.android.shell;

/**
 * Why the helper is not there, as far as the app knows: what the page (ShellSetup) and an agent's answer (FullAccess) go by.
 * Owns: the reasons, and which of them a later one replaces. Never: a sentence for people, or Android (the host test reads it).
 */
enum ShellWhy {
    NOTHING,
    /** Not on an allowed Wi-Fi. */
    WIFI,
    /** Android 12 asks the person again after each restart. */
    TAP,
    /** Android forgot the key. */
    PAIR,
    /** Android or the person keeps debugging off. */
    SETUP,
    /** Android lets no app switch wireless debugging on: the person does, then taps Connect. */
    HAND;

    static ShellWhy of(AdbFailure failed) {
        if (failed.kind == AdbFailure.Kind.NOT_THERE) return failed.getCause() instanceof SecurityException ? HAND : SETUP;
        return failed.kind == AdbFailure.Kind.NOT_PAIRED ? PAIR : NOTHING;
    }

    /** A forgotten key stays forgotten when a later try does not even reach Android: only a new pairing, or the helper itself, ends PAIR. */
    ShellWhy then(ShellWhy next) { return this == PAIR ? PAIR : next; }
}
