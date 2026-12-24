// Owns: the proof that the phone's two-digit proof ("My ID", 23.12.2026: Elligator, Cpace, DigitProof) is byte-exact with the desktop's and
// keeps its rules. It reads apps/desktop/test/link-vectors/proof-v1.json: the published values of draft-irtf-cfrg-cpace-21, the map at the
// edges of the field, whole exchanges typed and scanned, and all 100 pairs of digits; then somebody between the two devices who changes,
// repeats and mixes the messages. The desktop runs the same file in test/unit/link/proof.test.ts. Never: a network test.
package com.teydralab.autark.android.relay;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.atomic.AtomicInteger;

public final class ProofVectorsTest {
    private static int assertions;
    private static final byte[] NONE = new byte[0];
    private static final String NO_MATCH = "no match", OVER = "this request is over", IN = "in";

    public static void main(String[] args) throws Exception {
        byte[] file = Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/link-vectors", "proof-v1.json"));
        Map<String, Object> v = Json.object(new String(file, StandardCharsets.UTF_8));
        draft(cast(v.get("draft")));
        for (Object row : (List<?>) v.get("map")) equal(Json.str(cast(row), "out"), Crypto.hex(Elligator.map(hex(Json.str(cast(row), "in")))));
        for (int length : new int[] {0, 31, 33}) equal("bad input", what(() -> Elligator.map(new byte[length])));
        List<?> ours = (List<?>) v.get("ours");
        for (Object row : ours) vector(cast(row));
        Fixed typed = new Fixed(cast(cast(ours.get(0)).get("in"))), scan = new Fixed(cast(cast(ours.get(2)).get("in")));
        check(typed.scanned == null && scan.scanned != null, "one typed, one scanned");
        allDigits(typed, Json.str(v, "allDigits"));
        wrongDigits(typed);
        boundIn(typed, scan);
        dropped(typed, scan);
        sentBack(typed);
        badPoints(typed, cast(cast(v.get("draft")).get("lowOrder")));
        oneGuess(typed);
        once(typed);
        shapes(typed, scan);
        digits();
        System.out.println("ProofVectorsTest: " + assertions + " assertions");
    }

    // ------------------------------------------------------------------ the draft and our own values

    private static void draft(Map<String, Object> draft) {
        Map<String, Object> g = cast(draft.get("generator")), x = cast(draft.get("exchange")), low = cast(draft.get("lowOrder"));
        byte[] prs = hex(Json.str(g, "PRS")), ci = hex(Json.str(g, "CI")), sid = hex(Json.str(g, "sid"));
        byte[] text = Cpace.generatorString(prs, ci, sid);
        equal(Json.str(g, "generator_string(G.DSI,PRS,CI,sid,H.s_in_bytes)"), Crypto.hex(text));
        byte[] hashed = Arrays.copyOf(Crypto.sha512(text), 32);
        equal(Json.str(g, "hash generator string"), Crypto.hex(hashed));
        equal(Json.str(g, "generator g"), Crypto.hex(Elligator.map(hashed)));
        equal(Json.str(g, "generator g"), Crypto.hex(Elligator.map(hex(Json.str(g, "decoded field element of 255 bits")))));
        equal(Json.str(g, "generator g"), Crypto.hex(Cpace.generator(prs, ci, sid)));

        byte[] ya = hex(Json.str(x, "ya")), yb = hex(Json.str(x, "yb")), pointA = hex(Json.str(x, "Ya")), pointB = hex(Json.str(x, "Yb"));
        byte[] base = Cpace.generator(hex(Json.str(x, "PRS")), hex(Json.str(x, "CI")), hex(Json.str(x, "sid")));
        equal(Json.str(x, "g"), Crypto.hex(base));
        equal(Json.str(x, "Ya"), Crypto.hex(Crypto.x25519(ya, base)));
        equal(Json.str(x, "Yb"), Crypto.hex(Crypto.x25519(yb, base)));
        equal(Json.str(x, "K"), Crypto.hex(Crypto.x25519(ya, pointB)));
        Cpace.Said a = new Cpace.Said(pointA, hex(Json.str(x, "ADa"))), b = new Cpace.Said(pointB, hex(Json.str(x, "ADb")));
        equal(Json.str(x, "ISK_IR"), Crypto.hex(Cpace.sessionKey(ya, pointB, hex(Json.str(x, "sid")), a, b)));
        equal(Json.str(x, "ISK_IR"), Crypto.hex(Cpace.sessionKey(yb, pointA, hex(Json.str(x, "sid")), a, b)));

        byte[] s = hex(Json.str(low, "s"));
        int refused = 0;
        for (Object row : (List<?>) low.get("points")) {
            byte[] u = hex(Json.str(cast(row), "u"));
            String result = Json.str(cast(row), "result");
            if (zero(result)) { refused++; equal("weak key", what(() -> Cpace.sessionKey(s, u, sid, a, b))); }
            else equal(result, Crypto.hex(Crypto.x25519(s, u)));
        }
        check(refused == 7, "seven points end the exchange");
        equal("7f00", Crypto.hex(Cpace.lvCat(new byte[127])).substring(0, 4));
        equal("8001", Crypto.hex(Cpace.lvCat(new byte[128])).substring(0, 4));
        equal("ac02", Crypto.hex(Cpace.lvCat(new byte[300])).substring(0, 4));
    }

    private static void vector(Map<String, Object> row) throws Exception {
        Fixed in = new Fixed(cast(row.get("in")));
        Exchange done = new Exchange(in);
        equal(Json.write(row.get("ask")), Json.write(done.asked.ask));
        equal(Json.write(row.get("answer")), Json.write(done.answer));
        equal(Json.write(row.get("end")), Json.write(done.end));
        for (DigitProof.Proven side : new DigitProof.Proven[] {done.atNew, done.atOld}) {
            boolean isNew = side == done.atNew;
            equal(Json.str(row, "toOld"), Crypto.hex(isNew ? side.send : side.receive));
            equal(Json.str(row, "toNew"), Crypto.hex(isNew ? side.receive : side.send));
            equal(Json.str(row, "join"), side.join);
            equal(isNew ? in.oldKey : in.newKey, side.peer);
        }
    }

    private static void allDigits(Fixed typed, String expected) throws Exception {
        MessageDigest all = MessageDigest.getInstance("SHA-256");
        for (int n = 0; n < 100; n++) {
            Exchange done = new Exchange(typed.with("digits", String.format(java.util.Locale.ROOT, "%02d", n)));
            all.update(Crypto.fromB64url(Json.str(done.answer, "y")));
            all.update(Crypto.fromB64url(Json.str(done.answer, "proof")));
        }
        equal(expected, Crypto.hex(all.digest()));
    }

    // ------------------------------------------------------------------ somebody in between

    /** Of the 100 pairs exactly the right one gets in, on both sides, and a wrong one closes the new device's request. */
    private static void wrongDigits(Fixed typed) throws Exception {
        for (int n = 0; n < 100; n++) {
            String guess = String.format(java.util.Locale.ROOT, "%02d", n);
            boolean right = guess.equals(typed.digits);
            DigitProof.Request request = typed.request();
            DigitProof.Asked asked = request.to(typed.oldKey);
            Map<String, Object> answer = typed.hear(asked.ask).answer(guess);
            equal(right ? IN : NO_MATCH, what(() -> asked.check(answer)));
            check(request.closed() == !right, "closed after a wrong proof");
            // the old device: a cheat who made the ask himself with a guess and gets the answer to the right digits
            DigitProof.Asked cheat = typed.with("digits", guess).request().to(typed.oldKey);
            DigitProof.Heard heard = typed.hear(cheat.ask);
            Map<String, Object> told = heard.answer(typed.digits);
            Map<String, Object> end;
            try { end = cheat.check(told).end; } catch (DigitProof.NoMatch no) { end = Json.map("proof", told.get("proof")); }
            Map<String, Object> sent = end;
            equal(right ? IN : NO_MATCH, what(() -> heard.finish(sent)));
        }
    }

    /** Another root key, device key, request, point or scanned value on one side: neither side is content. */
    private static void boundIn(Fixed typed, Fixed scan) throws Exception {
        String other = Crypto.b64url(Crypto.sha256(Crypto.utf8("another")));
        byte[] high = Crypto.fromB64url(Json.str(new Exchange(typed).asked.ask, "y"));
        high[31] |= (byte) 0x80; // X25519 does not look at this bit: both sides still calculate the same
        Object[][] cases = {
            {"the root key", typed, null, null, typed.with("root", other)},
            {"the old device's key", typed, null, null, typed.with("oldKey", other)},
            {"the new device's key", typed, "key", other, typed},
            {"the request", typed, "request", Crypto.b64url(new byte[16]), typed},
            {"the point's bytes", typed, "y", Crypto.b64url(high), typed},
            {"the sign that it was scanned, taken away", scan, "mark", null, scan},
        };
        for (Object[] row : cases) {
            Fixed at = (Fixed) row[1];
            DigitProof.Asked asked = at.request().to(at.oldKey);
            Map<String, Object> ask = row[2] == null ? asked.ask : with(asked.ask, (String) row[2], row[3]);
            DigitProof.Heard heard = ((Fixed) row[4]).hear(ask);
            Map<String, Object> answer = heard.answer(at.digits);
            equal(NO_MATCH, what(() -> asked.check(answer)));
            Map<String, Object> right = new Exchange(at).end;
            equal(NO_MATCH, what(() -> heard.finish(right)));
        }
        Exchange right = new Exchange(typed);
        byte[] back = Crypto.fromB64url(Json.str(right.answer, "y"));
        back[31] |= (byte) 0x80;
        equal(NO_MATCH, what(() -> typed.request().to(typed.oldKey).check(with(right.answer, "y", Crypto.b64url(back)))));
    }

    /** A scanned request that does not prove the value on this screen is dropped before it rings. */
    private static void dropped(Fixed typed, Fixed scan) {
        Map<String, Object> ask = scan.request().to(scan.oldKey).ask;
        String other = Crypto.b64url(Crypto.sha256(Crypto.utf8("another")));
        check(scan.hear(ask).scanned, "the right one");
        Map<String, Object> plain = typed.request().to(typed.oldKey).ask;
        check(!typed.hear(plain).scanned, "typed");
        check(!DigitProof.hear(plain, typed.root, typed.oldKey, scan.scanned).scanned, "typed, on a device that shows a code");
        check(DigitProof.hear(ask, scan.root, scan.oldKey, new byte[16]) == null, "another code");
        check(DigitProof.hear(ask, scan.root, scan.oldKey, null) == null, "a device that shows no code");
        check(scan.hear(with(ask, "request", Crypto.b64url(new byte[16]))) == null, "another request");
        check(scan.hear(with(ask, "y", plain.get("y"))) == null, "another point");
        check(scan.hear(with(ask, "key", other)) == null, "another new device");
        check(scan.with("oldKey", other).hear(ask) == null, "another old device");
        check(scan.with("root", other).hear(ask) == null, "another person");
        check(scan.hear(with(ask, "mark", Crypto.b64url(new byte[32]))) == null, "a made-up mark");
    }

    /** A message sent back to its sender is no proof, also when both sides have the same point. */
    private static void sentBack(Fixed typed) throws Exception {
        Fixed equal = typed.with("oldScalar", Crypto.hex(typed.newScalar));
        Exchange right = new Exchange(equal);
        equal(Json.str(right.asked.ask, "y"), Json.str(right.answer, "y"));
        DigitProof.Asked asked = equal.request().to(equal.oldKey);
        DigitProof.Heard heard = equal.hear(asked.ask);
        Map<String, Object> answer = heard.answer(equal.digits);
        equal(NO_MATCH, what(() -> heard.finish(Json.map("proof", answer.get("proof")))));
        equal(NO_MATCH, what(() -> asked.check(Json.map("y", asked.ask.get("y"), "proof", right.end.get("proof")))));
    }

    private static void badPoints(Fixed typed, Map<String, Object> low) {
        for (Object row : (List<?>) low.get("points")) {
            if (!zero(Json.str(cast(row), "result"))) continue;
            String y = Crypto.b64url(hex(Json.str(cast(row), "u")));
            DigitProof.Asked asked = typed.request().to(typed.oldKey);
            equal(NO_MATCH, what(() -> asked.check(Json.map("y", y, "proof", y))));
            DigitProof.Heard heard = typed.hear(with(asked.ask, "y", y));
            equal(NO_MATCH, what(() -> heard.answer(typed.digits)));
        }
    }

    /** However many devices a cheat plays and however fast he answers: the first wrong proof was the only guess. */
    private static void oneGuess(Fixed typed) throws Exception {
        String[] peers = new String[8];
        for (int i = 0; i < peers.length; i++) peers[i] = Crypto.b64url(Crypto.sha256(Crypto.utf8("peer " + i)));
        for (int round = 0; round < 10; round++) {
            DigitProof.Request request = new DigitProof.Request("47", typed.root, typed.newKey, null);
            CyclicBarrier together = new CyclicBarrier(peers.length);
            AtomicInteger guesses = new AtomicInteger(), late = new AtomicInteger();
            Thread[] threads = new Thread[peers.length];
            for (int i = 0; i < peers.length; i++) {
                DigitProof.Asked asked = request.to(peers[i]);
                Map<String, Object> answer = DigitProof.hear(asked.ask, typed.root, peers[i], null).answer("1" + i);
                threads[i] = new Thread(() -> {
                    try { together.await(); } catch (Exception broken) { return; }
                    String got = what(() -> asked.check(answer));
                    if (got.equals(NO_MATCH)) guesses.incrementAndGet();
                    if (got.equals(OVER)) late.incrementAndGet();
                });
                threads[i].start();
            }
            for (Thread thread : threads) thread.join();
            check(guesses.get() == 1 && late.get() == peers.length - 1, "one guess, got " + guesses.get());
            equal(OVER, what(() -> request.to(peers[0])));
        }
        // two devices that both know the digits are both given back, so that the caller can take none
        DigitProof.Request request = new DigitProof.Request("47", typed.root, typed.newKey, null);
        DigitProof.Asked one = request.to(peers[0]), two = request.to(peers[1]);
        String first = one.check(DigitProof.hear(one.ask, typed.root, peers[0], null).answer("47")).proven.join;
        String second = two.check(DigitProof.hear(two.ask, typed.root, peers[1], null).answer("47")).proven.join;
        check(!first.equals(second), "each has a join of its own");
    }

    private static void once(Fixed typed) throws Exception {
        DigitProof.Asked asked = typed.request().to(typed.oldKey);
        DigitProof.Heard heard = typed.hear(asked.ask);
        Map<String, Object> answer = heard.answer("47");
        equal(OVER, what(() -> heard.answer("47")));
        Map<String, Object> end = asked.check(answer).end;
        equal(OVER, what(() -> asked.check(answer)));
        equal(NO_MATCH, what(() -> heard.finish(Json.map("proof", Crypto.b64url(new byte[32])))));
        equal(OVER, what(() -> heard.finish(end)));

        DigitProof.Request request = typed.request();
        DigitProof.Asked late = request.to(typed.oldKey);
        request.close();
        equal(OVER, what(() -> late.check(answer)));
        DigitProof.Heard closing = typed.hear(asked.ask);
        closing.answer("47");
        closing.close();
        equal(OVER, what(() -> closing.finish(end)));
        DigitProof.Heard shut = typed.hear(asked.ask);
        shut.close();
        equal(OVER, what(() -> shut.answer("47")));
    }

    /** Messages of any other shape: no request, or no match, and nothing about why. */
    private static void shapes(Fixed typed, Fixed scan) throws Exception {
        Map<String, Object> ask = typed.request().to(typed.oldKey).ask;
        String key = Json.str(ask, "key"), y = Json.str(ask, "y");
        String other = key.substring(0, 42) + (char) (key.charAt(42) + 1); // the same 32 bytes, spelled in another way
        check(Arrays.equals(Crypto.fromB64url(key), Crypto.fromB64url(other)), "the same bytes");
        check(DigitProof.hear(null, typed.root, typed.oldKey, null) == null && DigitProof.hear(Json.map(), typed.root, typed.oldKey, null) == null, "nothing");
        Object[][] bad = {{"key", null}, {"key", "x"}, {"key", other}, {"key", key + "="}, {"key", 7.0}, {"y", null}, {"y", y + " "}, {"y", "*" + y.substring(1)}, {"y", ask.get("request")}, {"request", y}, {"request", 5.0}, {"mark", ""}, {"mark", 1.0}};
        for (Object[] row : bad) check(DigitProof.hear(with(ask, (String) row[0], row[1]), typed.root, typed.oldKey, scan.scanned) == null, row[0] + " " + row[1]);
        Map<String, Object> noMark = new LinkedHashMap<>(ask);
        noMark.put("mark", null);
        check(DigitProof.hear(noMark, typed.root, typed.oldKey, scan.scanned) == null, "a mark that is null");

        Map<String, Object> answer = new Exchange(typed).answer;
        for (Object[] row : new Object[][] {{"y", null}, {"proof", null}, {"proof", ""}, {"proof", 1.0}, {"proof", Crypto.b64url(new byte[31])}}) {
            DigitProof.Request request = typed.request();
            DigitProof.Asked asked = request.to(typed.oldKey);
            equal(NO_MATCH, what(() -> asked.check(with(answer, (String) row[0], row[1]))));
            check(request.closed(), "and that was it");
        }
        equal(NO_MATCH, what(() -> typed.request().to(typed.oldKey).check(null)));
        for (String digits : new String[] {null, "", "4", "047", "4a", " 7", "\u0664\u0667", "47\n"}) {
            equal("two digits are needed", what(() -> new DigitProof.Request(digits, typed.root, typed.newKey, null)));
            equal("two digits are needed", what(() -> typed.hear(ask).answer(digits)));
        }
        equal("bad key", what(() -> new DigitProof.Request("47", "x", typed.newKey, null)));
        equal("bad key", what(() -> typed.request().to(other)));
        equal("bad scanned value", what(() -> new DigitProof.Request("47", typed.root, typed.newKey, new byte[15])));
        equal("bad scanned value", what(() -> DigitProof.hear(ask, typed.root, typed.oldKey, NONE)));
    }

    private static void digits() {
        int[] count = new int[100];
        for (int value = 0; value < 256; value++) {
            int[] next = {value, 7};
            int[] at = {0};
            String digits = DigitProof.newDigits(new DigitProof.Fresh() {
                @Override public byte[][] pair() { throw new AssertionError("no key"); }
                @Override public byte[] bytes(int length) { return new byte[] {(byte) next[at[0]++]}; }
            });
            if (value >= 200) equal("07", digits); else count[Integer.parseInt(digits)]++;
        }
        for (int each : count) check(each == 2, "every pair equally likely");
        for (int i = 0; i < 50; i++) check(DigitProof.newDigits().matches("[0-9]{2}"), "two digits");
    }

    // ------------------------------------------------------------------ helpers

    /** The fixed inputs of one exchange. */
    private static final class Fixed {
        final Map<String, Object> in;
        final String digits, root, newKey, oldKey;
        final byte[] request, newScalar, oldScalar, scanned;

        Fixed(Map<String, Object> in) {
            this.in = in;
            digits = Json.str(in, "digits"); root = Json.str(in, "root"); newKey = Json.str(in, "newKey"); oldKey = Json.str(in, "oldKey");
            request = hex(Json.str(in, "request")); newScalar = hex(Json.str(in, "newScalar")); oldScalar = hex(Json.str(in, "oldScalar"));
            scanned = in.containsKey("scanned") ? hex(Json.str(in, "scanned")) : null;
        }

        Fixed with(String key, String value) { return new Fixed(ProofVectorsTest.with(in, key, value)); }
        DigitProof.Request request() { return new DigitProof.Request(digits, root, newKey, scanned, fresh(newScalar, request)); }
        DigitProof.Heard hear(Map<String, Object> ask) { return DigitProof.hear(ask, root, oldKey, scanned, fresh(oldScalar, null)); }
    }

    /** One whole exchange. */
    private static final class Exchange {
        final DigitProof.Asked asked;
        final Map<String, Object> answer, end;
        final DigitProof.Proven atNew, atOld;

        Exchange(Fixed in) throws Exception {
            asked = in.request().to(in.oldKey);
            DigitProof.Heard heard = in.hear(asked.ask);
            answer = heard.answer(in.digits);
            DigitProof.Checked checked = asked.check(answer);
            end = checked.end;
            atNew = checked.proven;
            atOld = heard.finish(end);
        }
    }

    private static DigitProof.Fresh fresh(byte[] scalar, byte[] request) {
        return new DigitProof.Fresh() {
            @Override public byte[][] pair() { return new byte[][] {scalar.clone(), null}; }
            @Override public byte[] bytes(int length) { return request.clone(); }
        };
    }

    private interface Step { Object run() throws Exception; }

    /** What came of it: "in", or the words of what was thrown. */
    private static String what(Step step) {
        try { step.run(); return IN; } catch (Exception thrown) { return String.valueOf(thrown.getMessage()); }
    }

    /** A copy with this value; null takes it out. */
    private static Map<String, Object> with(Map<String, Object> map, String key, Object value) {
        Map<String, Object> out = new LinkedHashMap<>(map);
        if (value == null) out.remove(key); else out.put(key, value);
        return out;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }

    private static boolean zero(String hex) { return hex.matches("0+"); }

    private static byte[] hex(String text) {
        byte[] out = new byte[text.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    private static void check(boolean value, String what) { assertions++; if (!value) throw new AssertionError(what); }
    private static void equal(String expected, String actual) { assertions++; if (!expected.equals(actual)) throw new AssertionError("Expected " + expected + ", got " + actual); }
}
