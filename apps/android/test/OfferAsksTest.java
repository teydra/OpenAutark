// Owns: host checks of OfferAsks (5.1.23): a page built anew hears of every running "Add to this phone" whose code waits, never of an
// ended one; and that CompanyOffers says them again when a page asks for its list.
package com.teydralab.autark.android;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;

public final class OfferAsksTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** What a page that opens now is told. */
    private static String page(OfferAsks asks) {
        List<String> said = new ArrayList<>();
        asks.again(0, said::add);
        return String.join(" ", said);
    }

    public static void main(String[] args) throws Exception {
        OfferAsks asks = new OfferAsks();
        check(page(asks).isEmpty(), "nothing runs, nothing is said");
        check(asks.begin("a", 0) && !asks.begin("a", 0), "a second tap starts no second request");
        check(page(asks).isEmpty(), "nothing before the code stands");
        check(asks.waits("a", 0) && page(asks).equals("a") && page(asks).equals("a"), "every page built anew hears of it");
        check(!asks.begin("a", 0) && page(asks).equals("a"), "a tap on the new page changes nothing");
        check(asks.begin("b", 0) && page(asks).equals("a"), "another company's request is not waiting yet");
        check(asks.waits("b", 0) && page(asks).equals("a b"), "then both wait");
        asks.end("a");
        check(page(asks).equals("b"), "an ended request is gone, the other stays");
        check(!asks.waits("a", 0) && page(asks).equals("b"), "a code that comes after the end is not shown");
        check(asks.begin("a", 0) && page(asks).equals("b"), "a new request for the same company starts from the beginning");

        check(asks.begin("c", 2) && !asks.begin("c", 0), "one active pairing per key across users");
        check(!asks.waits("c", 0) && asks.waits("c", 2) && page(asks).equals("b"), "one user's code is not shown to another");
        List<String> second = new ArrayList<>();
        asks.again(2, second::add);
        check(second.size() == 1 && second.get(0).equals("c"), "the second user hears only their own request");

        String offers = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/CompanyOffers.java")), StandardCharsets.UTF_8);
        check(offers.replaceAll("\\s+", " ").contains("changed(); int slot = MainActivity.selectedUser(); if (!showing(slot)) return; ASKING.again(slot, this::asking);"), "a page that asks for the list hears of them, after the rows they belong to");
        check(offers.contains("private static final OfferAsks ASKING"), "they outlive the screen");
        check(offers.contains("if (!ASKING.waits(key, slot)) return;"), "a code after the end shows nowhere");
        check(offers.replaceAll("\\s+", " ").contains("(paired, why) -> MainActivity.offers(app, (shown) -> { ASKING.end(key); OfferCode.ended(key); running.stored(shown.store("), "every end of the request, good or not, ends them first");
        check(offers.contains("shown.store(key, Collections.emptyList(), paired, null, slot)") && offers.contains("shown.link.get() == source && shown.showing(slot)"), "a posted grant uses the original link's slot; only the same link may still ask");
        System.out.println(assertions + " offer asks assertions passed.");
    }
}
