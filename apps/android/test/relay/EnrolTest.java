// Owns: executable checks of a phone-paired-before's one re-enrolment (identity-sync P5, relay/Enrol) on real channels
// (PeerChannel over a pipe that answers with link-v1.json's welcome): {t:'enrol'} goes out once on the first open channel
// and never for a phone with a certificate; one channel asked at a time; an answer from a channel not asked, an answer
// with `error`, or an asked channel that closed: the next channel asks; the {t:'enrolled'} answer (company-v1.json's
// certificate and row, a company and its devices) becomes the pairing with its certificate, company and PCs, once – the
// token stays; other channel messages are not taken. Never: a network test.
package com.teydralab.autark.android.relay;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.bouncycastle.math.ec.rfc7748.X25519;

public final class EnrolTest {
    private static int assertions;
    private static Map<String, Object> link;

    public static void main(String[] args) throws Exception {
        link = cast(read("link-v1.json").get("handshake"));
        Map<String, Object> v = read("company-v1.json");
        Map<String, Object> keys = cast(v.get("keys"));
        byte[] phoneSeed = hex(Json.str(cast(v.get("inputs")), "phoneSeed"));
        Map<String, Object> answer = Json.object(Json.write(Json.map("t", "enrolled", "v", 1,
                "company", Json.map("key", Json.map("pub", Json.str(keys, "company"), "pkcs8", "pkcs8-of-the-company"), "name", "Teydra Lab"),
                "cert", cast(v.get("cert")).get("value"), "row", cast(v.get("row")).get("value"), "me", Json.map("user", 2, "device", 3),
                "users", Collections.emptyList(), "removed", Collections.emptyList(),
                "devices", Arrays.asList(Json.map("n", 1, "user", 1, "kind", "pc", "name", "Büro-PC", "key", Json.str(keys, "pc"), "ref", "dev_pc0000000001", "addedAt", 1),
                        Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel", "key", Json.str(keys, "phone"), "ref", "dev_0123456789abcdefghij", "addedAt", 1)))));
        List<PhoneConnection.Pc> before = Collections.singletonList(new PhoneConnection.Pc(repeat('a', 64), "old", "Old PC", "dev_old"));
        PhoneConnection.Paired paired = new PhoneConnection.Paired("wss://relay.test", Crypto.b64url(phoneSeed), "dev_phone", "tok", before);

        Enrol enrol = new Enrol(phoneSeed);
        Rig a = new Rig(), b = new Rig();
        enrol.opened(a.channel, true);
        check(a.sent().isEmpty(), "a phone with a certificate never asks");
        enrol.opened(a.channel, false);
        equal("[{\"t\":\"enrol\"}]", a.sent().toString());
        enrol.opened(b.channel, false);
        check(b.sent().isEmpty(), "one channel asked at a time");
        check(enrol.heard(b.channel, answer) && enrol.apply(paired) == null, "an answer from a channel not asked is taken off it, never applied");
        check(enrol.heard(a.channel, Json.map("t", "enrolled", "error", "not here")) && enrol.apply(paired) == null, "an error answer changes nothing");
        check(!enrol.heard(a.channel, Json.map("t", "d", "s", 1.0)), "stream messages stay the page's");
        enrol.opened(b.channel, false);
        equal("[{\"t\":\"enrol\"}]", b.sent().toString());
        check(enrol.heard(b.channel, answer), "the asked channel's answer");
        PhoneConnection.Paired next = enrol.apply(paired);
        check(next != null && next.company != null && next.company.companyId.equals(Crypto.companyId(Json.str(keys, "company"))) && next.company.user == 2 && next.company.device == 3, "the certificate and company");
        check("pkcs8-of-the-company".equals(next.company.privateKey) && "Teydra Lab".equals(next.company.companyName) && Json.str(next.company.row, "sig") != null, "the private key, name and row");
        check(next.pcs.size() == 1 && next.pcs.get(0).publicKey.equals(Json.str(keys, "pc")) && next.pcs.get(0).deviceId.equals("dev_pc0000000001"), "the company's PCs are the pins now");
        check("tok".equals(next.token) && "dev_phone".equals(next.deviceId) && next.seed.equals(paired.seed), "token, id and seed stay");
        check(enrol.apply(paired) == null && enrol.apply(next) == null, "once");

        Enrol other = new Enrol(Crypto.random(32)); // an answer for another phone's key does not check out: the next channel asks again
        Rig c = new Rig(), d = new Rig(), e = new Rig();
        other.opened(c.channel, false);
        check(other.heard(c.channel, answer) && other.apply(paired) == null, "a certificate for another key is not kept");
        other.opened(d.channel, false);
        equal(1, d.sent().size());
        d.channel.close(); // closed unanswered
        other.opened(e.channel, false);
        equal(1, e.sent().size());
        System.out.println(assertions + " re-enrolment assertions passed.");
    }

    /** A real PeerChannel over a pipe that answers the hello with link-v1.json's welcome; sent() opens what the phone sent. */
    private static final class Rig {
        final List<byte[]> frames = new ArrayList<>();
        final PeerChannel channel;
        Rig() throws Exception {
            byte[] ephPrivate = hex(Json.str(link, "ephPrivate"));
            byte[] ephPublic = new byte[32];
            X25519.generatePublicKey(ephPrivate, 0, ephPublic, 0);
            Pipe pipe = new Pipe() {
                Listener listener;
                boolean closed;
                int texts;
                @Override public void listen(Listener listener) { this.listener = listener; }
                @Override public boolean isClosed() { return closed; }
                @Override public void sendText(String text) { if (++texts == 1) listener.message(Json.str(link, "welcome").getBytes(StandardCharsets.UTF_8), true); }
                @Override public void sendBinary(byte[] data) { frames.add(data); }
                @Override public void close() { closed = true; }
            };
            channel = PeerChannel.connect(pipe, hex(Json.str(link, "phoneSeed")), Json.str(link, "phoneDeviceId"), hex(Json.str(link, "pcPublic")), new PeerChannel.Listener() {
                @Override public void message(Map<String, Object> message) {}
                @Override public void closed() {}
            }, new byte[][] {ephPrivate, ephPublic}, hex(Json.str(link, "nonce")));
        }
        List<String> sent() {
            List<String> out = new ArrayList<>();
            byte[] key = hex(Json.str(link, "clientToServerKey"));
            for (int i = 0; i < frames.size(); i++) out.add(new String(Crypto.open(key, i, frames.get(i), 8, frames.get(i).length - 8), StandardCharsets.UTF_8));
            return out;
        }
    }

    private static Map<String, Object> read(String name) throws Exception {
        return Json.object(new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/link-vectors", name)), StandardCharsets.UTF_8));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }

    private static byte[] hex(String text) {
        byte[] out = new byte[text.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    private static String repeat(char c, int n) { char[] out = new char[n]; Arrays.fill(out, c); return new String(out); }
    private static void check(boolean value, String what) { assertions++; if (!value) throw new AssertionError(what); }
    private static void equal(Object expected, Object actual) { assertions++; if (!expected.equals(actual)) throw new AssertionError("Expected " + expected + ", got " + actual); }
}
