// Owns: executable checks of the phone's protocol-2 registration at the meeting server (identity-sync P5, 30.11.2026):
// the hello is protocol 2 – with the certificate, users [me.user], removed [] and the pins as before – exactly when the
// server's challenge says `max` ≥ 2 and the phone has a certificate, else protocol 1 as before; presence of an unpinned
// device of the company (key, certificate) is taken only when its key is its fingerprint's, its box is signed by that key
// and its certificate is this company's (a stranger, a wrong key, a bad box or no certificate: not online), it leaves
// again, and a phone without a certificate takes none; the dial order (PhonePairing.order) keeps the pins first and takes
// the company's unpinned devices only while no pinned PC is online (one standing stays). Against FakeWs on loopback.
// Never: a network test.
package com.teydralab.autark.android.relay;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

public final class CompanyRelayTest {
    private static int assertions;
    private static byte[] companySeed, pcSeed, phoneSeed, pinnedSeed;
    private static String company, pc, phone, pinned;

    public static void main(String[] args) throws Exception {
        Map<String, Object> v = Json.object(new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/link-vectors/company-v1.json")), StandardCharsets.UTF_8));
        Map<String, Object> inputs = cast(v.get("inputs")), keys = cast(v.get("keys"));
        companySeed = hex(Json.str(inputs, "companySeed")); pcSeed = hex(Json.str(inputs, "pcSeed")); phoneSeed = hex(Json.str(inputs, "phoneSeed"));
        company = Json.str(keys, "company"); pc = Json.str(keys, "pc"); phone = Json.str(keys, "phone");
        pinnedSeed = Crypto.random(32);
        pinned = Crypto.b64url(Crypto.ed25519Public(pinnedSeed));
        Membership member = Membership.of(Json.object(Json.write(Json.map("company", Json.map("key", Json.map("pub", company, "pkcs8", "k"), "name", "Teydra Lab"),
                "cert", cast(v.get("cert")).get("value"), "row", cast(v.get("row")).get("value"), "me", Json.map("user", 2, "device", 3)))), phone);
        check(member != null, "the phone's membership");
        hello(member);
        version();
        presence(member);
        order();
        System.out.println(assertions + " protocol-2 registration and company presence assertions passed.");
    }

    private static void hello(Membership member) throws Exception {
        RelayLink with = new RelayLink(phoneSeed, pins(), member, events(new AtomicInteger()));
        Map<String, Object> two = Json.object(Json.write(with.hello("n1", true)));
        check(Json.num(two, "v", 0) == 2 && Json.write(two.get("cert")).equals(Json.write(member.cert)) && Json.write(two.get("users")).equals("[2]")
                && Json.write(two.get("removed")).equals("[]"), "protocol 2: certificate, users [me.user], removed []");
        check(Json.write(two.get("peers")).equals("[\"" + fp(pinned) + "\"]") && Boolean.FALSE.equals(two.get("findable")), "the pins stay, never findable");
        check(Crypto.verify(Crypto.ed25519Public(phoneSeed), Crypto.utf8("wf-relay-v1|hello|n1"), Crypto.fromB64url(Json.str(two, "sig"))), "signed as before");
        Map<String, Object> one = Json.object(Json.write(with.hello("n1", false)));
        check(Json.num(one, "v", 0) == 1 && !one.containsKey("cert") && !one.containsKey("users") && !one.containsKey("removed"), "a server of protocol 1: protocol 1");
        Map<String, Object> none = Json.object(Json.write(new RelayLink(phoneSeed, pins(), null, events(new AtomicInteger())).hello("n1", true)));
        check(Json.num(none, "v", 0) == 1 && !none.containsKey("cert"), "no certificate: protocol 1");
        // over the wire: the server's challenge decides
        check(Json.num(sentHello(member, "{\"t\":\"challenge\",\"n\":\"n1\",\"max\":2}"), "v", 0) == 2, "max: 2 → v 2 on the wire");
        check(Json.num(sentHello(member, "{\"t\":\"challenge\",\"n\":\"n1\"}"), "v", 0) == 1, "no max → v 1 on the wire");
        check(Json.num(sentHello(null, "{\"t\":\"challenge\",\"n\":\"n1\",\"max\":2}"), "v", 0) == 1, "max: 2 without a certificate → v 1");
    }

    private static void version() throws Exception {
        check(!sentHello(null, "{\"t\":\"challenge\",\"n\":\"n1\"}").containsKey("app"), "no version known: the hello says none");
        for (String plain : new String[] {"0.3.80", "0.3.80-beta.1"}) {
            RelayLink.appVersion = plain;
            check(plain.equals(Json.str(sentHello(null, "{\"t\":\"challenge\",\"n\":\"n1\"}"), "app")), "the hello says the app's version: " + plain);
        }
        for (String other : new String[] {"?", "", "0.3.80-debug", "0.3"}) {
            RelayLink.appVersion = other;
            check(!sentHello(null, "{\"t\":\"challenge\",\"n\":\"n1\"}").containsKey("app"), "another form is not sent: " + other);
        }
        RelayLink.appVersion = null;
    }

    private static Map<String, Object> sentHello(Membership member, String challenge) throws Exception {
        try (FakeWs server = new FakeWs(FakeWs.Mode.RELAY_ANSWERS)) {
            server.challenge = challenge;
            RelayLink link = new RelayLink(phoneSeed, pins(), member, events(new AtomicInteger()));
            link.connect(server.url());
            String text = server.texts.poll(5, TimeUnit.SECONDS);
            link.close();
            return Json.object(text);
        }
    }

    private static void presence(Membership member) throws Exception {
        String pcFp = fp(pc);
        Map<String, Object> pcCert = Json.map("company", company, "device", 1, "user", 1, "key", pc, "sig", Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(Proofs.certText(company, 1, 1, pc)))));
        byte[] otherSeed = Crypto.random(32);
        String other = Crypto.b64url(Crypto.ed25519Public(otherSeed));
        Map<String, Object> stranger = Json.map("company", other, "device", 1, "user", 1, "key", other, "sig", Crypto.b64url(Crypto.sign(otherSeed, Crypto.utf8(Proofs.certText(other, 1, 1, other))))); // its own "company"
        Map<String, Object> otherCert = Json.map("company", company, "device", 4, "user", 1, "key", other, "sig", Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(Proofs.certText(company, 4, 1, other)))));
        try (FakeWs server = new FakeWs(FakeWs.Mode.RELAY_ANSWERS)) {
            server.challenge = "{\"t\":\"challenge\",\"n\":\"n1\",\"max\":2}";
            server.readyOnline = Json.write(Collections.singletonList(entry(pinnedSeed, pinned, null)));
            AtomicInteger news = new AtomicInteger();
            RelayLink link = new RelayLink(phoneSeed, pins(), member, events(news));
            link.connect(server.url());
            check(link.online(fp(pinned)) && link.mates().isEmpty(), "the pinned PC from ready, as before");
            Map<String, Object> wrongKey = entry(pcSeed, pc, pcCert);
            wrongKey.put("fp", fp(other)); // the key is not this fingerprint's
            Map<String, Object> badBox = entry(otherSeed, other, otherCert);
            badBox.put("boxSig", Crypto.b64url(Crypto.sign(otherSeed, Crypto.utf8("wf-relay-v1|box|something else"))));
            for (Map<String, Object> bad : Arrays.asList(entry(otherSeed, other, stranger), wrongKey, badBox, entry(otherSeed, other, null))) server.push(presence(bad, true));
            server.push(presence(entry(pcSeed, pc, pcCert), true)); // the one that counts – sent last, so the others were read before it
            check(waitFor(() -> link.online(pcFp)), "a device of the company, unpinned, is online");
            check(Arrays.equals(link.mates().get(pcFp), Crypto.ed25519Public(pcSeed)) && link.mates().size() == 1, "as a mate with its key");
            check(!link.online(fp(other)), "a stranger's certificate, a key not its fingerprint's, a bad box, no certificate: none of them");
            check(news.get() == 2, "presence heard twice (ready's pinned PC, the mate)");
            server.push(presence(Json.map("fp", pcFp), false));
            check(waitFor(() -> !link.online(pcFp)) && link.mates().isEmpty(), "it leaves again");
            link.close();
        }
        try (FakeWs server = new FakeWs(FakeWs.Mode.RELAY_ANSWERS)) {
            RelayLink link = new RelayLink(phoneSeed, pins(), null, events(new AtomicInteger()));
            link.connect(server.url());
            server.push(presence(entry(pcSeed, pc, pcCert), true));
            server.push(presence(entry(pinnedSeed, pinned, null), true));
            check(waitFor(() -> link.online(fp(pinned))) && !link.online(pcFp) && link.mates().isEmpty(), "a phone without a certificate takes only its pins");
            link.close();
        }
    }

    private static void order() {
        PhoneConnection.Pc a = pcOf("a"), b = pcOf("b");
        List<PhoneConnection.Pc> pins = Arrays.asList(a, b);
        List<String> mates = Arrays.asList("m1", a.fingerprint, "m2");
        HashSet<String> failed = new HashSet<>();
        equal(Arrays.asList(a.fingerprint, b.fingerprint, "m1", "m2"), PhonePairing.order(pins, fp -> false, mates, fp -> false, failed));
        equal(Arrays.asList(a.fingerprint, b.fingerprint), PhonePairing.order(pins, fp -> fp.equals(b.fingerprint) || fp.startsWith("m"), mates, fp -> false, failed));
        equal(Arrays.asList(a.fingerprint, b.fingerprint, "m2"), PhonePairing.order(pins, fp -> fp.equals(a.fingerprint), mates, fp -> fp.equals("m2"), failed));
        failed.add("m1");
        equal(Arrays.asList(a.fingerprint, b.fingerprint, "m2"), PhonePairing.order(pins, fp -> false, mates, fp -> false, failed));
        equal(Arrays.asList(a.fingerprint, b.fingerprint), PhonePairing.order(pins, fp -> false, Collections.emptyList(), fp -> false, failed));
    }

    private interface Condition { boolean ok(); }

    private static boolean waitFor(Condition condition) throws InterruptedException {
        for (int i = 0; i < 250; i++) { if (condition.ok()) return true; Thread.sleep(20); }
        return condition.ok();
    }

    private static Map<String, byte[]> pins() {
        Map<String, byte[]> out = new LinkedHashMap<>();
        out.put(fp(pinned), Crypto.ed25519Public(pinnedSeed));
        return out;
    }

    /** A presence entry as services/remote-relay sends it: fp, a box its key signed and – a company device – its key and certificate. */
    private static Map<String, Object> entry(byte[] seed, String pub, Map<String, Object> cert) {
        String box = Crypto.b64url(Crypto.random(32));
        Map<String, Object> out = Json.map("fp", fp(pub), "box", box, "boxSig", Crypto.b64url(Crypto.sign(seed, Crypto.utf8("wf-relay-v1|box|" + box))));
        if (cert != null) { out.put("pub", pub); out.put("cert", cert); }
        return out;
    }

    private static String presence(Map<String, Object> entry, boolean online) {
        Map<String, Object> frame = Json.map("t", "presence");
        frame.putAll(entry);
        frame.put("online", online);
        return Json.write(frame);
    }

    private static RelayLink.Events events(AtomicInteger news) {
        return new RelayLink.Events() {
            @Override public void presence(boolean online) { if (online) news.incrementAndGet(); }
            @Override public void down(String reason) {}
        };
    }

    private static PhoneConnection.Pc pcOf(String name) {
        byte[] key = Crypto.random(32);
        return new PhoneConnection.Pc(Crypto.fingerprint(key), Crypto.b64url(key), name, "dev_" + name);
    }

    private static String fp(String pub) { return Crypto.fingerprint(Crypto.fromB64url(pub)); }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }

    private static byte[] hex(String text) {
        byte[] out = new byte[text.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    private static void check(boolean value, String what) { assertions++; if (!value) throw new AssertionError(what); }
    private static void equal(Object expected, Object actual) { assertions++; if (!expected.equals(actual)) throw new AssertionError("Expected " + expected + ", got " + actual); }
}
