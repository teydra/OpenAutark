package com.teydralab.autark.android.phonepc;

import java.io.IOException;

/**
 * Why the phone's Linux could not be set up, as something a screen can word in the person's language.
 * Owns: the reasons, and for SPACE the two numbers a person needs. Never: a sentence for people; the message is for the log.
 */
final class LinuxFailure extends IOException {
    enum Reason {
        /** No connection, or none of the servers answers. */
        OFFLINE,
        /** A server answered, but not with the file whose hash is pinned: something on the way changes or blocks it. */
        DOWNLOAD,
        /** Too little room on the phone: `needed` and `free`, in bytes. */
        SPACE,
        /** A 32-bit processor, for which neither Node nor the agent CLIs exist. */
        PROCESSOR,
        /** Alpine's package tool failed although its servers answer; logs/packages.log says why. */
        PACKAGES,
        /** Anything else; the message and the cause say what. */
        OTHER
    }

    final Reason reason;
    final long needed;
    final long free;

    LinuxFailure(Reason reason, String message, Throwable cause) { this(reason, message, cause, 0, 0); }
    LinuxFailure(Reason reason, String message, Throwable cause, long needed, long free) {
        super(reason + ": " + message, cause);
        this.reason = reason;
        this.needed = needed;
        this.free = free;
    }
}
