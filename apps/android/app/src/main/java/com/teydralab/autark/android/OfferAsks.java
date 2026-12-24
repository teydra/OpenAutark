// Owns: the pairing requests this app runs for a tap on "Add to this phone" (CompanyOffers), whatever screen is open: one per
// company at a time, with the 4 digits the person compares until it ends, so that a page Android built anew meanwhile gets them
// too. Main thread. Pure Java, so a host test pins it. Never: digits of a request that ended, or of another one.
package com.teydralab.autark.android;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.BiConsumer;

final class OfferAsks {
    /** Each running request's digits by its company's key; "" until they are known. */
    private final Map<String, String> running = new LinkedHashMap<>();

    /** A request for `key` begins; false while one runs: a second tap starts none. */
    boolean begin(String key) { return running.putIfAbsent(key, "") == null; }

    /** The running request's digits; false when it is over. */
    boolean digits(String key, String digits) { return running.replace(key, digits) != null; }

    /** It ended, however it did: its digits count no more. */
    void end(String key) { running.remove(key); }

    /** `say` gets every running request that has its digits. */
    void again(BiConsumer<String, String> say) { running.forEach((key, digits) -> { if (!digits.isEmpty()) say.accept(key, digits); }); }
}
