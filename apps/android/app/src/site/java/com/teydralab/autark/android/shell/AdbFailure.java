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
        /** No port showed, and this Android tells no app whether wireless debugging is on (from 17 on): off, or only missed. */
        SILENT,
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

    /** Android writes a new key to its list a moment after the pairing has ended, and adbd refuses it until then (Android 14 and 17, run 51389695900: "pair it
     *  again" right after a good pairing). `sincePaired`: milliseconds since the last pairing; an older one that is refused was forgotten. */
    boolean tooSoon(long sincePaired) { return kind == Kind.NOT_PAIRED && sincePaired >= 0 && sincePaired < 10_000; }

    /** No port showed in time. `on`: the phone's setting reads 1; `refused`: Android did not let the app switch it on, so only what the person did counts. */
    static AdbFailure missed(int sdk, boolean on, AdbFailure refused) {
        // where Android does not let it come on it writes the 0 back itself, so a 1 means only the search missed the port; from 17 on an app always reads 0
        if (on) return new AdbFailure(Kind.TIMEOUT, "wireless debugging is on, its port did not show");
        if (refused != null) return refused;
        return sdk > 36 ? new AdbFailure(Kind.SILENT, "no port showed, wireless debugging may be on or off") : new AdbFailure(Kind.NOT_THERE, "wireless debugging did not come on");
    }
}
