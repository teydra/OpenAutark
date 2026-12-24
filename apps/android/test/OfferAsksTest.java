// Owns: host checks of OfferAsks (5.1.23): the 4 digits of a running "Add to this phone" stay for a page built anew, those of an
// ended or another request never show; and that CompanyOffers says them again when a page asks for its list.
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
        asks.again((key, digits) -> said.add(key + "=" + digits));
        return String.join(" ", said);
    }

    public static void main(String[] args) throws Exception {
        OfferAsks asks = new OfferAsks();
        check(page(asks).isEmpty(), "nothing runs, nothing is said");
        check(asks.begin("a") && !asks.begin("a"), "a second tap starts no second request");
        check(page(asks).isEmpty(), "no digits before the other device has them");
        check(asks.digits("a", "1234") && page(asks).equals("a=1234") && page(asks).equals("a=1234"), "every page built anew gets them");
        check(!asks.begin("a") && page(asks).equals("a=1234"), "a tap on the new page changes nothing");
        check(asks.begin("b") && page(asks).equals("a=1234"), "another company's request has none of them");
        check(asks.digits("b", "5678") && page(asks).equals("a=1234 b=5678"), "each has its own");
        asks.end("a");
        check(page(asks).equals("b=5678"), "an ended request's digits are gone, the other's stay");
        check(!asks.digits("a", "1234") && page(asks).equals("b=5678"), "digits that come after the end are not shown");
        check(asks.begin("a") && page(asks).equals("b=5678"), "a new request for the same company does not show the old digits");

        String offers = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/CompanyOffers.java")), StandardCharsets.UTF_8);
        check(offers.contains("void send() { sent = null; changed(); ASKING.again(this::asking); }"), "a page that asks for the list gets the digits, after the rows they belong to");
        check(offers.contains("private static final OfferAsks ASKING"), "they outlive the screen");
        check(offers.contains("if (ASKING.digits(key, digits)) shown.asking(key, digits);"), "the digits are kept when they come");
        check(offers.contains("(paired, why) -> MainActivity.offers(app, (shown) -> { ASKING.end(key); shown.store("), "every end of the request, good or not, ends them first");
        System.out.println(assertions + " offer asks assertions passed.");
    }
}
