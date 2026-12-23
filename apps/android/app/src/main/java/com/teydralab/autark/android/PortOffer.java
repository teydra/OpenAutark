// Owns: whether the page has taken the port the app handed it, and when the app offers it again (host test PortOfferTest).
// WebView 91 can lose the first page's 'autark-port' without a word (23.12.2026, 3.1.59: the page listened, the link was up, and
// the chat stayed on its loading sign for good). So the app offers a new port until the page speaks: ui/pwa/native-port.ts
// answers 'port' at once, and any other message counts too (an interface from before that answer sends its colours).
// Never: the port itself (NativePort). Main thread.
package com.teydralab.autark.android;

final class PortOffer {
    static final long NONE = -1;
    /** How long the page may stay silent after each offer; a slow page finds them in order and keeps the newest. */
    private static final long[] WAITS = { 1_500, 3_000, 6_000, 12_000, 24_000 };
    private int offers;
    private boolean taken;

    /** A new document: nothing was offered to it yet. */
    void page() { offers = 0; taken = false; }

    /** A port was offered: how long to wait for the page before the next one, NONE after the last. */
    long offered() { return offers < WAITS.length ? WAITS[offers++] : NONE; }

    /** The page spoke over its port; true the first time. */
    boolean heard() { boolean first = !taken; taken = true; return first; }

    boolean taken() { return taken; }
}
