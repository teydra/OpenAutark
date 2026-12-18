// Owns: executable checks of the phone's question for its account's other companies (relay/MoreCompanies) on real channels
// (PeerChannel over a pipe that answers with link-v1.json's welcome): nothing goes out without the list of known
// companies; one PC at a time, the next one after an answer, a closed channel or WAIT_MS; an answer from a channel not
// asked is taken off it and never kept; a grant counts only with a certificate for this phone's key and a company it does
// not name already; after a find nothing is asked until the caller gave the new list; the front asks again. Also the
// grant's `alone` mark: kept in the stored company. Never: a network test.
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

public final class MoreCompaniesTest {
    private static int assertions;
    private static Map<String, Object> link;

    public static void main(String[] args) throws Exception {
        link = cast(Json.object(new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/link-vectors/link-v1.json")), StandardCharsets.UTF_8)).get("handshake"));
        byte[] seed = Crypto.random(32), first = Crypto.random(32), second = Crypto.random(32);
        String me = pub(seed);
        PhoneConnection.Paired paired = new PhoneConnection.Paired("wss://relay.test", Crypto.b64url(seed), "dev_aaaaaaaaaaaa",
                Collections.singletonList(new PhoneConnection.Pc(repeat('a', 64), "k", "PC", "dev_pc")), Membership.of(grant(first, me, "dev_aaaaaaaaaaaa"), me));
        Map<String, Object> answer = answer(grant(second, me, "dev_bbbbbbbbbbbb"));

        MoreCompanies more = new MoreCompanies(seed);
        Rig a = new Rig(), b = new Rig();
        more.due(Arrays.asList(a.channel, b.channel));
        more.ask(0);
        check(a.sent().isEmpty() && b.sent().isEmpty(), "no list of known companies: no question");
        check(more.have(Arrays.asList(pub(first))) && !more.have(Arrays.asList(pub(first))), "a list is news once");
        more.ask(0);
        equal("[{\"t\":\"companies\",\"have\":[\"" + pub(first) + "\"]}]", a.sent().toString());
        more.ask(1);
        check(b.sent().isEmpty(), "one PC at a time");
        check(more.heard(b.channel, answer) && more.take(paired).isEmpty(), "an answer from a channel not asked is taken off it, never kept");
        check(!more.heard(a.channel, Json.map("t", "enrolled")), "other messages are not taken");
        check(more.heard(a.channel, answer), "the asked channel's answer");
        more.ask(2);
        check(b.sent().isEmpty(), "an answer waits to be stored before the next question");
        List<PhoneConnection.Paired> found = more.take(paired);
        equal(1, found.size());
        check(found.get(0).seed.equals(paired.seed) && "dev_bbbbbbbbbbbb".equals(found.get(0).deviceId) && found.get(0).company.companyPub.equals(pub(second)) && found.get(0).pcs.size() == 1, "its own id, company and PCs; this phone's key");
        check(more.take(paired).isEmpty(), "once");
        more.ask(3);
        check(b.sent().isEmpty(), "the next PC is not asked with the old list");
        check(more.have(Arrays.asList(pub(first), pub(second))), "the caller's new list");
        more.ask(4);
        check(b.sent().size() == 1 && b.sent().get(0).contains(pub(second)), "the next PC hears the longer list");

        // a certificate for another key, the company the phone is in, and no list at all
        for (Map<String, Object> bad : Arrays.asList(answer(grant(Crypto.random(32), pub(Crypto.random(32)), "dev_cccccccccccc")), answer(grant(first, me, "dev_cccccccccccc")), Json.map("t", "companies"))) {
            MoreCompanies asking = new MoreCompanies(seed);
            Rig c = new Rig();
            asking.have(Arrays.asList(pub(first)));
            asking.due(Arrays.asList(c.channel));
            asking.ask(0);
            check(asking.heard(c.channel, bad) && asking.take(paired).isEmpty(), "nothing is kept");
            asking.ask(1);
            equal(1, c.sent().size());
            asking.due(Arrays.asList(c.channel)); // the app came to the front
            asking.ask(2);
            equal(2, c.sent().size());
        }

        // a PC without this answer: the next one after WAIT_MS; a closed channel: at once, and it is never asked itself
        MoreCompanies silent = new MoreCompanies(seed);
        Rig d = new Rig(), e = new Rig(), f = new Rig(), g = new Rig();
        silent.have(Arrays.asList(pub(first)));
        f.channel.close();
        silent.due(Arrays.asList(d.channel, e.channel, f.channel, g.channel));
        silent.ask(0);
        silent.ask(MoreCompanies.WAIT_MS - 1);
        check(d.sent().size() == 1 && e.sent().isEmpty(), "it has its time");
        silent.ask(MoreCompanies.WAIT_MS);
        equal(1, e.sent().size());
        check(silent.heard(d.channel, answer) && silent.take(paired).isEmpty(), "a late answer is not kept");
        e.channel.close();
        silent.ask(MoreCompanies.WAIT_MS + 1);
        check(f.sent().isEmpty() && g.sent().size() == 1, "the closed one is passed over");

        // "This company only"
        Map<String, Object> only = grant(first, me, "dev_aaaaaaaaaaaa");
        check(!Membership.of(only, me).alone && !Membership.of(only, me).json().containsKey("alone"), "no mark without it");
        only.put("alone", true);
        Membership alone = Membership.of(only, me);
        check(alone.alone && Membership.read(Json.parse(Json.write(alone.json())), null).alone, "the mark reads back");
        System.out.println(assertions + " later-company assertions passed.");
    }

    private static Map<String, Object> answer(Map<String, Object> grant) { return Json.object(Json.write(Json.map("t", "companies", "companies", Arrays.asList(grant)))); }

    /** What a sibling company gives the phone with key `phone`. */
    private static Map<String, Object> grant(byte[] companySeed, String phone, String deviceId) {
        String company = pub(companySeed);
        Map<String, Object> cert = Json.map("company", company, "device", 3, "user", 2, "key", phone, "sig", Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(Proofs.certText(company, 3, 2, phone)))));
        Map<String, Object> row = Json.map("user", Json.map("name", "Ana"), "device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel", "key", phone, "ref", deviceId, "addedAt", 1), "by", "x", "sig", "y");
        return Json.object(Json.write(Json.map("company", Json.map("key", Json.map("pub", company, "pkcs8", "secret"), "name", "Second Lab"), "cert", cert, "row", row, "me", Json.map("user", 2, "device", 3),
                "devices", Arrays.asList(Json.map("n", 1, "user", 2, "kind", "pc", "name", "PC", "key", pub(Crypto.random(32)), "ref", "dev_pc", "addedAt", 1)), "phone", Json.map("deviceId", deviceId))));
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

    private static String pub(byte[] seed) { return Crypto.b64url(Crypto.ed25519Public(seed)); }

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
