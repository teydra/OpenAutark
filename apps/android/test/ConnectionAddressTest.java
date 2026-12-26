// Owns: executable checks of the connect screen's input rules (a Company ID or My ID typed or as the QR's pair link, and what a
// scanned QR may carry) and the local origin, without an Android device. Never: claims WebView acceptance.
package com.teydralab.autark.android;

public final class ConnectionAddressTest {
    private static int assertions;

    public static void main(String[] args) {
        equal("482913076", ConnectionAddress.code(" 482 913 076 "));
        equal("482913076", ConnectionAddress.code("482-913-076"));
        // P5: the 9th digit is the Luhn check digit of the first 8 – a typo is caught before anything is sent (codes.ts readCode's words)
        equal("This code has a typo. Check the digits.", message(() -> ConnectionAddress.code("482 913 071")));
        equal("A code has 9 digits.", message(() -> ConnectionAddress.code("12345678")));
        equal("Enter the 9-digit Company ID or My ID.", message(() -> ConnectionAddress.code("abc")));
        check(ConnectionAddress.scanned("482913071") == null && ConnectionAddress.fromLink("https://openautark.com/pair/#482913071") == null);
        equal("147902985", ConnectionAddress.code("147 902 985")); // the Company ID of the vectors (test/relay/CompanyVectorsTest)
        equal("482913076", ConnectionAddress.code("https://metajarvis.teydralab.com/autark/pair#482913076"));
        equal("482913076", ConnectionAddress.fromLink("https://metajarvis.teydralab.com/autark/pair#482913076"));
        equal("482913076", ConnectionAddress.code("https://metajarvis.teydralab.com/autark/pair/#482913076"));
        equal("482913076", ConnectionAddress.fromLink("https://metajarvis.teydralab.com/autark/pair/#482913076"));
        check(ConnectionAddress.fromLink("https://evil.test/autark/pair#482913076") == null);
        check(ConnectionAddress.fromLink("https://metajarvis.teydralab.com/autark/pair#12") == null);
        check(ConnectionAddress.fromLink(null) == null);
        // 2.1.145: an update ends the app, and Android starts its task again with the pair link the task once began with
        check(!ConnectionAddress.follows(false, 10, 10, true, false)); // linked by it already: the company opens, not "Enter ID"
        check(ConnectionAddress.follows(false, 10, 10, false, false)); // not linked yet: the code stands there again
        check(ConnectionAddress.follows(false, 11, 10, true, false) && ConnectionAddress.follows(false, 10, -1, true, false)); // opened from outside: a new task
        check(ConnectionAddress.follows(true, 10, 10, true, false)); // opened again while the app runs
        // 26.12.2026: a link that opened nothing on an agents' screen opens nothing later either, also on a phone in no company yet
        for (boolean linked : new boolean[] {true, false}) for (int last : new int[] {-1, 9, 10}) {
            check(!ConnectionAddress.follows(false, 10, last, linked, true));
            check(ConnectionAddress.follows(true, 10, last, linked, true)); // the person opens that very link: always
        }
        String lie = ConnectionAddress.letLie("", 10, "482913076");
        check(ConnectionAddress.lies(lie, 10, "482913076") && !ConnectionAddress.lies("", 10, "482913076"));
        check(!ConnectionAddress.lies(lie, 10, "147902985") && !ConnectionAddress.lies(lie, 1, "482913076") && !ConnectionAddress.lies(lie, 11, "482913076")); // the person's other link, or another task
        String both = ConnectionAddress.letLie(lie, 10, "147902985");
        check(ConnectionAddress.lies(both, 10, "482913076") && ConnectionAddress.lies(both, 10, "147902985")); // the task began with the first one: it still lies
        equal(both, ConnectionAddress.letLie(both, 10, "482913076"));
        check(!ConnectionAddress.lies(ConnectionAddress.letLie(both, 11, "147902985"), 10, "147902985")); // a new task: a new mark
        String rest = ConnectionAddress.taken(both, "482913076");
        check(!ConnectionAddress.lies(rest, 10, "482913076") && ConnectionAddress.lies(rest, 10, "147902985")); // the person opened it since: theirs
        check(ConnectionAddress.lies(ConnectionAddress.letLie(ConnectionAddress.taken(lie, "482913076"), 10, "147902985"), 10, "147902985"));
        equal("482913076", ConnectionAddress.scanned("https://metajarvis.teydralab.com/autark/pair/#482913076\n"));
        equal("482913076", ConnectionAddress.fromLink("https://openautark.com/pair/#482913076"));
        equal("482913076", ConnectionAddress.scanned("https://openautark.com/pair/#482 913 076"));
        check(ConnectionAddress.fromLink("https://openautark.com.evil.example/pair/#482913076") == null);
        equal("482913076", ConnectionAddress.scanned("https://metajarvis.teydralab.com/autark/pair#482913076"));
        equal("482913076", ConnectionAddress.scanned(" 482 913 076 "));
        equal("482913076", ConnectionAddress.scanned("482913076"));
        for (String foreign : new String[] {"https://evil.test/autark/pair/#482913076", "https://x/pair#482913076", "WIFI:S:home;P:482913076;;",
                "tel:482913076", "12345678", "1234567890", "", null}) check(ConnectionAddress.scanned(foreign) == null);
        for (String invalid : new String[] {"", "12345678", "1234567890", "abcdefghi", "48291307x", "https://x/pair#1234"}) rejects(() -> ConnectionAddress.code(invalid));
        // The code of a My ID (the desktop's test/unit/person/scan-code.test.ts): it joins no company, and the screen says whose it is.
        String myId = "https://openautark.com/my-id/#id1.AQC8YU8AAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eH_Dx8vP09fb3-Pn6-_z9_v_AqAEUuscKAAAHBAA.id";
        equal("This code belongs to a My ID.", message(() -> ConnectionAddress.code(" " + myId + "\n")));
        check(ConnectionAddress.scanned(myId) == null && ConnectionAddress.fromLink(myId) == null);
        equal("This code belongs to a My ID.", ConnectionAddress.refused(myId, "other"));
        for (String foreign : new String[] {"https://evil.test/my-id/#id1.AQC8", "https://openautark.com/pair/#12", "", null}) equal("other", ConnectionAddress.refused(foreign, "other"));
        check(ConnectionAddress.sameOrigin("http://127.0.0.1:47920", "http://127.0.0.1:47920/#/chat/x"));
        check(ConnectionAddress.sameOrigin("http://127.0.0.1:47920", "http://127.0.0.1:47920/ws"));
        check(!ConnectionAddress.sameOrigin("http://127.0.0.1:47920", "http://127.0.0.1:47921/"));
        check(!ConnectionAddress.sameOrigin("http://127.0.0.1:47920", "https://127.0.0.1:47920/"));
        check(!ConnectionAddress.sameOrigin("http://127.0.0.1:47920", "http://localhost:47920/"));
        check(!ConnectionAddress.sameOrigin("http://127.0.0.1:47920", "http://127.0.0.1:47920@evil.test/"));
        check(!ConnectionAddress.sameOrigin("http://127.0.0.1:47920", "about:blank"));
        check(!ConnectionAddress.sameOrigin("http://127.0.0.1:47920", null));
        check(!ConnectionAddress.sameOrigin(null, "http://127.0.0.1:47920/"));
        System.out.println(assertions + " connection input/origin assertions passed.");
    }

    private static String message(Runnable action) {
        try { action.run(); return "accepted"; } catch (IllegalArgumentException expected) { return expected.getMessage(); }
    }

    private static void rejects(Runnable action) {
        try { action.run(); throw new AssertionError("Accepted invalid input"); }
        catch (IllegalArgumentException expected) { assertions++; }
    }

    private static void check(boolean value) { assertions++; if (!value) throw new AssertionError("Unexpected result"); }
    private static void equal(String expected, String actual) { assertions++; if (!expected.equals(actual)) throw new AssertionError("Expected " + expected + ", got " + actual); }
}
