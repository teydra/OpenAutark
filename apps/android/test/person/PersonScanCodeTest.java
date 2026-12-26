package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.PersonLineTest.all;
import static com.teydralab.autark.android.person.PersonLineTest.cast;
import static com.teydralab.autark.android.person.PersonLineTest.ended;
import static com.teydralab.autark.android.person.PersonLineTest.known;
import static com.teydralab.autark.android.person.PersonLineTest.rows;
import static com.teydralab.autark.android.person.PersonLineTest.text;

import com.teydralab.autark.android.ConnectionAddress;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * The code one of a person's devices shows another to scan, against the desktop's cases (the group `code` of
 * apps/desktop/test/link-vectors/person-join-v1.json), there and back with numbers and places at their limits, and apart from the
 * links of a company: neither reader takes the other's.
 */
public final class PersonScanCodeTest {
    /** The code the company links of ConnectionAddressTest carry. */
    private static final String COMPANY = "482913076";
    private static final List<String> PLACES = Arrays.asList("192.168.1.20:47815", "0.0.0.0:1024", "255.255.255.255:65535");

    public static void main(String[] args) throws Exception {
        Map<String, Object> file = Json.object(new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/link-vectors", "person-join-v1.json")), StandardCharsets.UTF_8));
        List<Map<String, Object>> cases = rows(file, "code");
        // By their numbers, so that a case that is dropped is seen; one that is added there is counted here.
        equal(4L, cases.stream().filter(one -> one.containsKey("makes")).count(), "codes to make");
        equal(3L, cases.stream().filter(one -> one.get("reads") != null).count(), "codes to read");
        equal(19L, cases.stream().filter(one -> one.containsKey("reads") && one.get("reads") == null).count(), "texts that are no code");
        equal(26, cases.size(), "and no others");
        all("code", cases, PersonScanCodeTest::code);
        all("no company takes it", cases, PersonScanCodeTest::noCompany);
        all("by hand", Arrays.asList(
                Json.map("name", "there and back", "run", (PersonLineTest.Case) one -> thereAndBack()),
                Json.map("name", "a company's links", "run", (PersonLineTest.Case) one -> companyLinks()),
                Json.map("name", "what makes no code", "run", (PersonLineTest.Case) one -> makesNone()),
                Json.map("name", "around the text", "run", (PersonLineTest.Case) one -> around()),
                Json.map("name", "the value stays inside", "run", (PersonLineTest.Case) one -> inside())), one -> ((PersonLineTest.Case) one.get("run")).run(one));
        ended("person scan code");
    }

    // ------------------------------------------------------------------ the desktop's cases

    private static void code(Map<String, Object> one) {
        if (one.containsKey("makes")) {
            known(one, "name", "guards", "makes", "text");
            Map<String, Object> to = cast(one.get("makes"));
            known(to, "number", "device", "value", "at");
            equal(text(one, "text"), ScanCode.text(text(to, "number"), text(to, "device"), fromHex(text(to, "value")), strings(to.get("at"))), "the text of the code");
            return;
        }
        known(one, "name", "guards", "text", "reads");
        check(one.containsKey("reads"), "the case says what is read");
        ScanCode is = ScanCode.read(text(one, "text"));
        equal(one.get("reads"), is == null ? null : said(is), "what the text says");
    }

    /** No text of these cases is a company's code, and the screen of the company links says whose code it is. */
    private static void noCompany(Map<String, Object> one) {
        String text = text(one, "text");
        equal(null, ConnectionAddress.fromLink(text), "opened as a company's link");
        equal(null, ConnectionAddress.scanned(text), "scanned as a company's code");
        if (ScanCode.read(text) == null) return;
        equal("This code belongs to a My ID.", ConnectionAddress.refused(text, "other"), "the words for it");
        rejects(() -> ConnectionAddress.code(text), "typed as a company's code");
    }

    // ------------------------------------------------------------------ by hand

    private static void thereAndBack() {
        for (String eight : new String[] { "00000000", "00000001", "12345678", "99999999" }) {
            String number = numberOf(eight), device = Crypto.fingerprint(Crypto.utf8("scan code " + eight));
            byte[] value = Arrays.copyOf(Crypto.sha256(Crypto.utf8("scan value " + eight)), 16);
            for (int places = 0; places <= ScanCode.MOST_PLACES; places++) {
                List<String> at = PLACES.subList(0, places);
                String text = ScanCode.text(number, device, value, at);
                check(text.matches("https://openautark\\.com/my-id/#id1\\.[A-Za-z0-9_-]{71,95}\\.id"), "the form of the text");
                ScanCode is = ScanCode.read(text);
                check(is != null, "the text is read again");
                equal(Json.map("number", number, "device", device, "value", Crypto.hex(value), "at", at), said(is), "there and back with " + places + " places");
            }
        }
    }

    private static void companyLinks() {
        for (String link : new String[] { "https://openautark.com/pair/#" + COMPANY, "https://metajarvis.teydralab.com/autark/pair/#" + COMPANY,
                "https://metajarvis.teydralab.com/autark/pair#" + COMPANY, COMPANY }) {
            equal(COMPANY, ConnectionAddress.scanned(link), "a company's code stays one");
            check(ScanCode.read(link) == null, "and is no code of a My ID");
        }
        check(ScanCode.read("https://openautark.com/my-id/#" + COMPANY) == null, "nine digits behind the address of a My ID are no code");
    }

    private static void makesNone() {
        String number = numberOf("12345678"), device = Crypto.fingerprint(Crypto.utf8("scan code"));
        byte[] value = new byte[16];
        List<String> at = Collections.emptyList();
        check(ScanCode.read(ScanCode.text(number, device, value, at)) != null, "with nothing wrong it is a code");
        for (String wrong : new String[] { COMPANY, number.substring(1), number + "0", "", null }) rejects(() -> ScanCode.text(wrong, device, value, at), "a number that is none");
        for (String wrong : new String[] { device.substring(2), device + "00", "AB" + device.substring(2), "", null }) rejects(() -> ScanCode.text(number, wrong, value, at), "a fingerprint that is none");
        for (byte[] wrong : new byte[][] { new byte[15], new byte[17], null }) rejects(() -> ScanCode.text(number, device, wrong, at), "a value of another length");
        rejects(() -> ScanCode.text(number, device, value, null), "no list of places");
    }

    private static void around() {
        String text = ScanCode.text(numberOf("12345678"), Crypto.fingerprint(Crypto.utf8("scan code")), new byte[16], PLACES);
        for (String wrong : new String[] { null, " " + text, text + "\n", text + text, "https://openautark.com/my-id/#id1.id", "https://openautark.com/my-id/#id1..id" })
            check(ScanCode.read(wrong) == null, "only the text itself is a code");
    }

    /** Whoever holds a code can neither change its value nor see it by writing the code somewhere. */
    private static void inside() {
        byte[] value = Arrays.copyOf(Crypto.sha256(Crypto.utf8("scan value")), 16);
        String number = numberOf("12345678");
        ScanCode is = ScanCode.read(ScanCode.text(number, Crypto.fingerprint(Crypto.utf8("scan code")), value, PLACES));
        check(is != null, "the text is read again");
        is.value()[0] ^= 1;
        equal(Crypto.hex(value), Crypto.hex(is.value()), "its value");
        String written = String.valueOf(is);
        check(!written.contains(number) && !written.contains(Crypto.hex(value)) && !written.contains(Crypto.b64url(value)), "written out it says nothing of itself");
    }

    // ------------------------------------------------------------------ helpers

    /** What a code says, in the fields of the file. */
    private static Map<String, Object> said(ScanCode is) { return Json.map("number", is.number, "device", is.device, "value", Crypto.hex(is.value()), "at", is.at); }

    /** The number of a My ID that begins with these eight digits. */
    private static String numberOf(String eight) {
        for (char last = '0'; last <= '9'; last++) if (PersonProof.isNumber(eight + last)) return eight + last;
        throw new AssertionError("no digit fits behind " + eight);
    }

    private static void rejects(Runnable action, String what) {
        boolean taken = true;
        try { action.run(); } catch (IllegalArgumentException refused) { taken = false; }
        check(!taken, what + " was taken");
    }

    @SuppressWarnings("unchecked")
    private static List<String> strings(Object value) { return (List<String>) value; }

    private static byte[] fromHex(String hex) {
        byte[] out = new byte[hex.length() / 2];
        for (int at = 0; at < out.length; at++) out[at] = (byte) Integer.parseInt(hex.substring(2 * at, 2 * at + 2), 16);
        return out;
    }
}
