// Owns: executable checks of the connect screen's input rules (a Company ID or My ID typed or as the QR's pair link, with the
// company's key when the link has it, and what a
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
        // The newer one (test/link-vectors/find-v1.json, group `qr`) says what it is for: a device, a friend, a company.
        String newer = "https://openautark.com/my-id/#id2.", tail = "0dQ-YvVn8_JRtpFqqvpM74VSktQlOHEq_QoZlBfPJfnSLL5VLZjCWfNjHwRHW838AAAAAAAAAAAAAAAAAAAAAAAA.id";
        for (String own : new String[] {newer + "AgE" + tail, newer + "AgI" + tail}) {
            equal("This code belongs to a My ID.", message(() -> ConnectionAddress.code(own)));
            equal("This code belongs to a My ID.", ConnectionAddress.refused(own.replace("#", "%23"), "other"));
            check(ConnectionAddress.scanned(own) == null && ConnectionAddress.fromLink(own) == null);
        }
        // A company's begins with /pair/, which the phone's own camera opens in this app; it is taken under either address, a My ID's never here.
        String pair = "https://openautark.com/pair/#id2.";
        for (String company : new String[] {pair + "AgM" + tail, newer + "AgM" + tail}) {
            equal("other", ConnectionAddress.refused(company, "other"));
            equal(company, ConnectionAddress.scanned(company));
            equal(company, ConnectionAddress.fromLink(company));
            equal(company, ConnectionAddress.fromLink(company.replace("#", "%23")));
            equal("", ConnectionAddress.digits(company));
            check(ConnectionAddress.incomplete(company) == null);
            for (String cut : new String[] {company.replace(".id", ""), company.substring(0, 60)}) {
                check(ConnectionAddress.fromLink(cut) == null);
                equal("This link is not complete. Scan the QR code again.", ConnectionAddress.incomplete(cut));
            }
        }
        for (String under : new String[] {pair + "AgE" + tail, pair + "AgI" + tail}) check(ConnectionAddress.scanned(under) == null && ConnectionAddress.fromLink(under) == null); // a My ID under a company's address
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
        keyLinks();
        System.out.println(assertions + " connection input/origin assertions passed.");
    }

    /** The QR of today: "<company key>#<nine digits>". The key stays with the digits, and a damaged one is never left out. */
    private static void keyLinks() {
        String key = "WyaWn9C-L7ucAZUUiwnbFwTvHgo2PjaOBZP0uCVx7yI", both = key + "#811926419", link = "https://openautark.com/pair/#" + both; // desktop/test/fixtures/same-number-companies.json
        for (String same : new String[] {link, link + "\n", link.replace("#", "%23"), "https://openautark.com/pair/#" + key + "%23811926419", "https://openautark.com/pair/#" + key + "#811 926 419"}) {
            equal(both, ConnectionAddress.code(same));
            equal(both, ConnectionAddress.scanned(same));
            check(ConnectionAddress.incomplete(same) == null);
        }
        equal(both, ConnectionAddress.fromLink(link));
        equal(both, ConnectionAddress.fromLink(link.replace("#", "%23")));
        equal(both, ConnectionAddress.code(both)); // what the screen hands on is read the same again
        equal("811926419", ConnectionAddress.digits(both));
        equal("811926419", ConnectionAddress.digits("811926419"));
        String incomplete = "This link is not complete. Scan the QR code again.";
        // Pasted with the words of the message it came in: only the first address counts.
        for (String message : new String[] {link, "Join us: " + link, link + " see you", "Join us:\n" + link.replace("#", "%23") + "\nsee https://example.com",
                "Join us: " + link + ".", link + ", see you", "(" + link + ")", "\u201c" + link + "\u201d!", "<" + link + ">", "**" + link + "**", link + "\u00a0see you"}) equal(both, ConnectionAddress.fromLink(ConnectionAddress.address(message)));
        for (String cut : new String[] {key.substring(1) + "#811926419 see you", key + "\n#811926419", key + "#", key + "."}) equal(incomplete, ConnectionAddress.refused(ConnectionAddress.address("Join us: https://openautark.com/pair/#" + cut), "other"));
        for (String foreign : new String[] {"https://evil.test/?to=" + link, "https://evil.test/ " + link, "openautark.com/pair/#" + both, ""}) check(ConnectionAddress.fromLink(ConnectionAddress.address(foreign)) == null);
        // What the code field takes as a number, whatever stands around it, and what it hands on whole: no digits are picked out of a text.
        for (String number : new String[] {"811926419", "811 926 419", "811-926-419", "811\u00a0926\u202f419", "\n811 926 419\r\n", "811\u2013926\u2013419", "\u200e811 926 419\u202c", "811\n926\n419", "811.926.419",
                "811926419.", "811 926 419,", "(811 926 419)", "\u201e811 926 419\u201c!", "**811.926.419**", "#811926419", "\ud83d\ude0a 811926419 \ud83d\ude0a", "811926419\0\ufffc"}) equal("811926419", ConnectionAddress.number(number));
        for (String[] part : new String[][] {{"811", "811"}, {"5.", "5"}, {"(4821)", "4821"}, {"4821 1234", "48211234"}, {"2026-12-25", "20261225"}, {"\u20ac 1234", "1234"}, {"", ""}, {" -- ", ""}, {"\ud83d\ude0a", ""}}) equal(part[1], ConnectionAddress.number(part[0]));
        for (String text : new String[] {both, both.substring(9), "https://openautark.com/my-id/#id1.WyaWn9C0L1234567890", link, "Join us: " + link, "My ID: 811 926 419", "811 926 419 see you", "a811926419", "ab", // words
                "+436601234", "(+43) 6601234", "811926419+", "0660 1234567", "8119264190", "4111 1111 1111 1111", "811 926 419\n147 902 985", "2026-12-25 21", // a plus sign, more than nine digits
                "192.168.1.20", "48.2081743", "25.12.2026", "12.30", "1.234.567", "811.926", "811..926.419", "811.926 419", "811926.419", "1,234,567.89", "811,926,419", "811/926/419", "811_926_419", "811\u2212926\u2212419", // other marks
                "\uff18\uff11\uff11\uff19\uff12\uff16\uff14\uff11\uff19", "\u0668\u0661\u0661\u0669\u0662\u0666\u0664\u0661\u0669", "811926419\u0669"}) check(ConnectionAddress.number(text) == null); // the digits of other scripts
        check(ConnectionAddress.number("\ud83d\ude0a".repeat(100_000)).isEmpty() && ConnectionAddress.number("1 ".repeat(100_000) + "a") == null);
        // A pasted number goes in only when all of it has room: {text, field, where it goes in, up to where it replaces}.
        for (Object[] out : new Object[][] {{"123456", "482 91", 6, 6}, {"123456", "482 91", 0, 0}, {"123456", "482 91", 3, 3}, {"12", "482 913 07", 10, 10}, {"12", "482 913 076", 11, 11}, {"1234", "482 913 076", 8, 11},
                {"811926419", "8", 1, 1}, {"4829130769", "", 0, 0}, {"07691", "482 913 076", 8, 11}, {"076a", "482 913 076", 8, 11}, {"My ID", "", 0, 0}}) check(!ConnectionAddress.fits((String) out[0], (String) out[1], (int) out[2], (int) out[3]));
        for (Object[] in : new Object[][] {{"12345", "482 9", 5, 5}, {"123", "482 913 076", 8, 11}, {"913", "482 076", 4, 4}, {"811926419", "482 913 076", 0, 11}, {"811926419", "", 0, 0}, {"", "482 913 076", 11, 11},
                {"9", "482 913 076", 11, 11}, {"0769", "482 913 076", 8, 11}, {"482 913 0769", "482 913 076", 0, 11}}) check(ConnectionAddress.fits((String) in[0], (String) in[1], (int) in[2], (int) in[3])); // the last three: a tenth digit typed
        for (String text : new String[] {both, both.substring(9), "My ID: 811 926 419"}) {
            check(ConnectionAddress.fromLink(ConnectionAddress.address(text)) == null);
            equal("other", ConnectionAddress.refused(ConnectionAddress.address(text), "other"));
        }
        for (String part : new String[] {key.substring(1), key + "A", key.substring(0, 42) + "!", key.substring(0, 20) + "#" + key.substring(20), "", " ", key.substring(0, 42) + "="}) {
            String damaged = "https://openautark.com/pair/#" + part + "#811926419";
            equal(incomplete, message(() -> ConnectionAddress.code(damaged)));
            check(ConnectionAddress.scanned(damaged) == null && ConnectionAddress.fromLink(damaged) == null);
            equal(incomplete, ConnectionAddress.incomplete(damaged));
        }
        equal(incomplete, message(() -> ConnectionAddress.code("https://openautark.com/pair/#" + key))); // the digits are cut off
        equal(incomplete, message(() -> ConnectionAddress.code("https://openautark.com/pair/#" + key + "#811926418"))); // nobody typed them, so there are no digits to check
        check(ConnectionAddress.fromLink("https://openautark.com.evil.example/pair/#" + both) == null && ConnectionAddress.incomplete("https://openautark.com.evil.example/pair/#x#811926419") == null);
        check(ConnectionAddress.incomplete("https://openautark.com/pair/#811926419") == null && ConnectionAddress.incomplete("WIFI:S:home;;") == null && ConnectionAddress.incomplete(null) == null);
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
