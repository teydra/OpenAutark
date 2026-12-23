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
    SETUP;

    static ShellWhy of(AdbFailure.Kind failed) {
        return failed == AdbFailure.Kind.NOT_PAIRED ? PAIR : failed == AdbFailure.Kind.NOT_THERE ? SETUP : NOTHING;
    }

    /** A forgotten key stays forgotten when a later try does not even reach Android: only a new pairing, or the helper itself, ends PAIR. */
    ShellWhy then(ShellWhy next) { return this == PAIR ? PAIR : next; }
}
