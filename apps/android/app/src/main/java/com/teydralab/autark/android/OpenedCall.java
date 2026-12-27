// Owns: the chat and optional reference whose call this app just opened in the page, until the page asks for it: once, and not after `keepMs`.
// Pure, so a host test pins it. Never: starts a call.
package com.teydralab.autark.android;

final class OpenedCall {
    private final long keepMs;
    private Target target;
    private long since;

    OpenedCall(long keepMs) { this.keepMs = keepMs; }

    static final class Target {
        final String chat, chatRef;

        private Target(String chat, String chatRef) { this.chat = chat; this.chatRef = chatRef; }
    }

    /** A new place replaces the entire previous opening, even when it calls nobody. */
    void put(String route, long now) {
        String chat = PhoneRoutes.called(route);
        int ref = chat == null ? -1 : route.indexOf("?spoken=");
        target = chat == null ? null : new Target(chat, ref < 0 ? null : route.substring(ref + "?spoken=".length()));
        since = now;
    }

    /** The chat to call and its reference, or null; the next question gets null. */
    Target take(long now) {
        Target asked = now - since <= keepMs ? target : null;
        target = null;
        return asked;
    }
}
