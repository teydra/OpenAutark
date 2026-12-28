// Owns: when the app says hello to its page again (NativePort). A page that was not listening yet when its port came shows no PC and none of
// what the app adds, and cannot ask: it has no way to the app but that port. Its first message is its answer, and it always has one
// (voice.live, for every new port), with or without a PC. Pure, so a host test pins it (PageHelloTest). Never: the port itself.
package com.teydralab.autark.android;

final class PageHello {
    static final long NEVER = -1;
    private static final long FIRST_MS = 3_000;
    private static final int AGAIN = 4;

    private PageHello() {}

    /** How long the app waits for an answer to its hello after `again` earlier ones to this page; NEVER: that was the last. */
    static long waitMs(int again) { return again < 0 || again >= AGAIN ? NEVER : FIRST_MS << again; }
}