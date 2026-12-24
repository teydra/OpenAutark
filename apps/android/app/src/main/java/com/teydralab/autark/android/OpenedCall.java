// Owns: the chat whose call this app just opened in the page (#/chat/<id>?call=1), until the page asks for it: once, and not after `keepMs`.
// Pure, so a host test pins it. Never: starts a call.
package com.teydralab.autark.android;

final class OpenedCall {
    private final long keepMs;
    private String chat;
    private long since;

    OpenedCall(long keepMs) { this.keepMs = keepMs; }

    /** The app opens a place in the page: `chat` when that place calls it, else null. The newest counts. */
    void put(String chat, long now) { this.chat = chat; since = now; }

    /** The chat to call, or null; the next question gets null. */
    String take(long now) {
        String asked = chat != null && now - since <= keepMs ? chat : null;
        chat = null;
        return asked;
    }
}
