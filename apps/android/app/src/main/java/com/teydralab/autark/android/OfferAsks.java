// Owns: the pairing requests this app runs for a tap on "Add to this phone" (CompanyOffers), whatever screen is open: one per
// company at a time, until it ends, so that a page Android built anew meanwhile hears of it too. The code itself is OfferCode's.
// Main thread. Pure Java, so a host test pins it. Never: a code, or a request that ended.
package com.teydralab.autark.android;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Consumer;

final class OfferAsks {
    /** By the company's key: does its code wait to be typed? */
    private static final class Request {
        final int slot;
        boolean waits;
        Request(int slot) { this.slot = slot; }
    }

    private final Map<String, Request> running = new LinkedHashMap<>();

    /** A request for `key` begins; false while one runs: a second tap starts none. */
    boolean begin(String key, int slot) { return running.putIfAbsent(key, new Request(slot)) == null; }

    /** Its code waits to be typed on the other device; false when the request is over. */
    boolean waits(String key, int slot) {
        Request request = running.get(key);
        if (request == null || request.slot != slot) return false;
        request.waits = true;
        return true;
    }

    /** It ended, however it did. */
    void end(String key) { running.remove(key); }

    /** `say` gets every running request whose code waits. */
    void again(int slot, Consumer<String> say) { running.forEach((key, request) -> { if (request.slot == slot && request.waits) say.accept(key); }); }
}
