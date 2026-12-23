package com.teydralab.autark.android.shell;

import java.io.IOException;

/**
 * Why the phone's own adbd could not be reached, as something a screen can word in the person's language.
 * Owns: the kinds. Never: a sentence for people; the message is for the log and never holds the pairing code.
 */
final class AdbFailure extends IOException {
    enum Kind {
        /** Android 11 or older: the system has no open way to bind the pairing code to the TLS connection. */
        TOO_OLD,
        /** Nothing listens on this port: wireless debugging is off, the pairing window was closed, or the port is an old one. */
        NOT_THERE,
        /** The six digits are not the ones the phone shows now. */
        WRONG_CODE,
        /** adbd does not know this key: never paired, removed under "Paired devices", or paired longer ago than Android keeps a key
         *  (seven days as shipped; connecting did not prolong it on Android 13, 14, 16 and 17, pairing again did). */
        NOT_PAIRED,
        /** No answer in the time given, or wireless debugging is on and its port did not show. The connection is closed. */
        TIMEOUT,
        /** The phone's keystore cannot make or read the key. AdbKey.forget and a new pairing help when it stays so. */
        KEY,
        /** The other side is there but speaks differently, or the connection broke in the middle. */
        PROTOCOL
    }

    final Kind kind;

    AdbFailure(Kind kind, String message) { this(kind, message, null); }
    AdbFailure(Kind kind, String message, Throwable cause) {
        super(kind + ": " + message, cause);
        this.kind = kind;
    }
}
