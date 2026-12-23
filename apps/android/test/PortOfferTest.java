// Owns: host checks of the port the app offers until the page has it (PortOffer, 3.1.59), and that NativePort keeps to it:
// a silent page gets another one, a page that spoke never does, and what is said only once waits for the page's answer.
package com.teydralab.autark.android;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public final class PortOfferTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) throws Exception {
        PortOffer offer = new PortOffer();
        offer.page();
        long all = 0, last = 0, wait;
        int offers = 0;
        while ((wait = offer.offered()) != PortOffer.NONE) {
            check(wait > last, "each wait is longer than the one before");
            last = wait;
            all += wait;
            check(++offers < 20, "the offers end");
        }
        check(offers >= 3 && all >= 30_000 && all <= 120_000, "a silent page is offered a port for about a minute");
        check(!offer.taken() && offer.offered() == PortOffer.NONE, "then the last one stays");
        check(offer.heard() && offer.taken() && !offer.heard(), "a late page still takes it, and its first word counts once");
        offer.page();
        check(!offer.taken() && offer.offered() > 0, "a new document starts anew");

        String port = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/NativePort.java")), StandardCharsets.UTF_8).replace("\r\n", "\n");
        String hand = body(port, "private void hand(WebView loaded, String own)"), taken = body(port, "private void taken()");
        check(body(port, "void pageLoaded(WebView loaded, String url)").contains("offer.page();"), "a new page is a new offer");
        check(hand.contains("if (port == mine) { taken(); receive(message.getData()); }"), "any word over the port takes it");
        check(hand.contains("if (port == mine && !offer.taken()) { close(); hand(loaded, own); }"), "only a silent page gets another port");
        for (String once : new String[] { "sendCrash();", "sendFeedbackOpen();", "sendShare();" }) check(taken.contains(once) && !hand.contains(once), once + " waits for the page's word");
        System.out.println(assertions + " port offer assertions passed.");
    }

    /** A method's source, up to the closing brace on its own level ('' when it is not there). */
    private static String body(String source, String signature) {
        int from = source.indexOf(signature), to = from < 0 ? -1 : source.indexOf("\n    }", from);
        return to < 0 ? "" : source.substring(from, to);
    }
}
