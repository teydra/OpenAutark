// Owns: host checks of which company a pairing is meant for (PairTarget: the company's key with its nine digits, the same from an
// opened link, or the digits alone) and of the four digits a person types after nine typed ones (CodeCheck: three tries, one end, no word of the right
// digits). The two companies with the same digits are test keys, desktop/test/fixtures/same-number-companies.json.
// Never: the pairing they decide about (relay/PairMeantTest).
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

public final class PairTargetTest {
    private static int assertions;

    /** One of the two test companies. */
    static final class Company {
        final byte[] seed;
        final String key, digits;
        private Company(Map<String, Object> row) { seed = Crypto.fromB64url(Json.str(row, "seed")); key = Json.str(row, "pub"); digits = Json.str(row, "companyId"); }
    }

    /** Two companies whose Company IDs are the same nine digits. */
    @SuppressWarnings("unchecked")
    static Company[] sameDigits() throws IOException {
        String text = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/fixtures/same-number-companies.json")), StandardCharsets.UTF_8);
        List<Object> rows = (List<Object>) Json.object(text).get("companies");
        return new Company[] { new Company((Map<String, Object>) rows.get(0)), new Company((Map<String, Object>) rows.get(1)) };
    }

    public static void main(String[] args) throws Exception {
        target();
        tries();
        waits();
        System.out.println(assertions + " pairing target assertions passed.");
    }

    private static void target() throws Exception {
        Company[] both = sameDigits();
        for (Company one : both) {
            check(Crypto.b64url(Crypto.ed25519Public(one.seed)).equals(one.key) && Crypto.companyId(one.key).equals(one.digits), "a real key with these digits");
            String text = PairTarget.company(one.key);
            equal(one.key + "#" + one.digits, text);
            PairTarget read = PairTarget.of(" " + one.key + "#811 926-419 ");
            check(one.key.equals(read.companyKey) && one.digits.equals(read.digits) && text.equals(read.text()), "the key stays with the digits");
            check(!read.opened && !read.digitsAlone(), "scanned here or offered: the key vouches for the company");
            PairTarget link = PairTarget.of(read.opened().text());
            check(link.opened && link.digitsAlone() && one.key.equals(link.companyKey) && one.digits.equals(link.digits), "from an opened link it only narrows the search");
            equal(read.opened().text(), link.text());
            equal(one.digits, com.teydralab.autark.android.ConnectionAddress.digits(link.text()));
        }
        check(!both[0].key.equals(both[1].key) && both[0].digits.equals(both[1].digits), "two companies, the same digits");
        PairTarget digits = PairTarget.of("811 926 419");
        check(digits.companyKey == null && "811926419".equals(digits.text()), "digits alone name no key");
        check(digits.digitsAlone() && "811926419".equals(digits.opened().text()), "a link with digits alone is no more than typed ones");
        String key = both[0].key;
        for (String part : new String[] { "", key.substring(1), key + "A", key.substring(0, 42) + "=", key.substring(0, 42) + "J", "x", key + "#" + key })
            for (String mark : new String[] { "", "opened#" }) refused(() -> PairTarget.of(mark + part + "#811926419"), PairTarget.INCOMPLETE);
        refused(() -> PairTarget.of("opened#811926419"), PairTarget.INCOMPLETE);
        for (String rest : new String[] { "", "81192641", "811926418", "abc" }) refused(() -> PairTarget.of(key + "#" + rest), PairTarget.INCOMPLETE);
        refused(() -> PairTarget.of("81192641"), "A code has 9 digits.");
        refused(() -> PairTarget.of("811926418"), "This code has a typo. Check the digits.");
        refused(() -> PairTarget.of(null), "Enter the 9-digit Company ID or My ID.");
    }

    private static void tries() throws Exception {
        CodeCheck check = new CodeCheck("0417");
        for (String none : new String[] { null, "", "041", "04170", "abcd", "٠٤١٧" }) equal(CodeCheck.Answer.AGAIN, check.type(none));
        equal(CodeCheck.Answer.AGAIN, check.type("1111"));
        equal(CodeCheck.Answer.AGAIN, check.type("2222"));
        check(!check.failed(), "what is no four digits is no try");
        equal(CodeCheck.Answer.SAME, check.type(" 04-17 "));
        equal(CodeCheck.Answer.SAME, check.type("9999")); // decided
        check.passed(1);

        CodeCheck wrong = new CodeCheck("0417");
        wrong.type("1111");
        wrong.type("2222");
        equal(CodeCheck.Answer.ENDED, wrong.type("3333"));
        check(wrong.failed(), "three tries");
        equal(CodeCheck.Answer.ENDED, wrong.type("0417")); // too late for the right ones
        equal(CodeCheck.ENDED, message(wrong, 1));
        check(!CodeCheck.ENDED.contains("0417") && !wrong.toString().contains("0417"), "the right digits are never said");
    }

    private static void waits() throws Exception {
        equal("The four digits were not entered in time. Try again.", message(new CodeCheck("0417"), 20));
        CodeCheck late = new CodeCheck("0417");
        message(late, 20);
        equal(CodeCheck.Answer.ENDED, late.type("0417"));
        for (boolean right : new boolean[] { true, false }) {
            CodeCheck check = new CodeCheck("0417");
            AtomicReference<String> end = new AtomicReference<>();
            Thread waiting = new Thread(() -> end.set(message(check, 5_000)), "code-check-test");
            waiting.start();
            check.type("1111");
            waiting.join(100);
            check(waiting.isAlive(), "a wrong try lets nobody go on");
            if (right) check.type("0417"); else check.end();
            waiting.join(5_000);
            equal(right ? "passed" : "Cancelled.", end.get());
        }
    }

    private static String message(CodeCheck check, long ms) {
        try { check.passed(ms); return "passed"; } catch (IOException error) { return error.getMessage(); }
    }

    private static void refused(Runnable step, String words) {
        try { step.run(); } catch (IllegalArgumentException error) { equal(words, error.getMessage()); return; }
        throw new AssertionError("accepted, expected \"" + words + "\"");
    }

    private static void check(boolean value, String what) { assertions++; if (!value) throw new AssertionError(what); }
    private static void equal(Object expected, Object actual) { check(expected.equals(actual), "Expected " + expected + ", got " + actual); }
}
