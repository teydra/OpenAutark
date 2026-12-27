// Owns: the proof that the phone's port of identity-sync P5 is byte-exact with the desktop (30.11.2026): it reads
// apps/desktop/test/link-vectors/company-v1.json – written from the desktop's shared/company with fixed seeds – and checks
// the real classes against it: the keys, the Company ID and the Personal IDs of users 1, 2 and 42 (Crypto), the
// certificate's signed text and signature (Proofs.cert; a changed byte, key or number fails), the signed list row's text as
// the phone's stable JSON writes it after a JSON round trip (the row it forwards in the hello stays verifiable), the sealed
// grant (Proofs: it opens to exactly grant.plain with the session key and transcript, seals back to the same bytes, and
// opens with no other key), the role texts, a deleted phone's goodbye, its way back and a tap's `add` (23.12.2026: gone, back,
// add), a PC's leave, that neither a certificate nor a leave counts with a signature on which libraries do not all agree
// (odd), the hello with `rows: [row]` against link-v1.json's plain hello, and RelayLink.find / findKey against a loopback
// stand-in of the meeting server (FakeWs). Never: a network test.
package com.teydralab.autark.android.relay;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.bouncycastle.math.ec.rfc7748.X25519;

public final class CompanyVectorsTest {
    private static int assertions;

    public static void main(String[] args) throws Exception {
        Map<String, Object> v = read("company-v1.json");
        Map<String, Object> inputs = cast(v.get("inputs")), keys = cast(v.get("keys"));
        byte[] companySeed = hex(Json.str(inputs, "companySeed")), pcSeed = hex(Json.str(inputs, "pcSeed")), phoneSeed = hex(Json.str(inputs, "phoneSeed"));
        String company = Json.str(keys, "company"), pc = Json.str(keys, "pc"), phone = Json.str(keys, "phone");
        equal(company, Crypto.b64url(Crypto.ed25519Public(companySeed)));
        equal(pc, Crypto.b64url(Crypto.ed25519Public(pcSeed)));
        equal(phone, Crypto.b64url(Crypto.ed25519Public(phoneSeed)));

        // the codes
        Map<String, Object> codes = cast(v.get("codes")), personal = cast(codes.get("personal"));
        equal(Json.str(codes, "companyId"), Crypto.companyId(company));
        for (String n : new String[] {"1", "2", "42"}) equal(Json.str(personal, n), Crypto.personalId(company, Long.parseLong(n)));
        check(Crypto.codeOk(Json.str(codes, "companyId")) && Crypto.codeOk(Json.str(personal, "42")), "the codes carry their check digit");
        check(!Crypto.personalId(company, 2).equals(Crypto.personalId(pc, 2)), "a Personal ID belongs to one company key");

        // the certificate
        Map<String, Object> certV = cast(v.get("cert"));
        Map<String, Object> cert = cast(certV.get("value"));
        equal(Json.str(certV, "text"), Proofs.certText(company, 3, 2, phone));
        equal(Json.str(cert, "sig"), Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(Json.str(certV, "text"))))); // Ed25519 is deterministic
        Proofs.Cert ok = Proofs.cert(cert, phone);
        check(ok != null && ok.company.equals(company) && ok.device == 3 && ok.user == 2 && ok.key.equals(phone), "the certificate verifies for the phone's key");
        check(Proofs.cert(cert, null) != null, "and without a key to compare");
        check(Proofs.cert(cert, pc) == null, "a certificate shown for another key fails");
        String sig = Json.str(cert, "sig");
        byte[] raw = Crypto.fromB64url(sig);
        raw[10] ^= 1;
        check(Proofs.cert(with(cert, "sig", Crypto.b64url(raw)), phone) == null, "a changed byte of the signature fails");
        check(Proofs.cert(with(cert, "device", 4.0), phone) == null, "a changed device number fails");
        check(Proofs.cert(with(cert, "user", 1.0), phone) == null, "a changed user fails");
        check(Proofs.cert(with(cert, "company", pc), phone) == null, "another company key fails");
        check(Proofs.cert(with(cert, "device", 0.0), phone) == null && Proofs.cert(with(cert, "user", 2.5), phone) == null, "numbers below 1 or not whole fail");
        Map<String, Object> entry = Json.map("pub", phone, "cert", cert);
        check(Proofs.proves(entry, phone, Json.str(codes, "companyId")) != null, "a find entry proves the Company ID");
        check(Proofs.proves(entry, phone, Json.str(personal, "2")) == null, "a Personal ID needs `as`");
        check(Proofs.proves(with(entry, "as", 2.0), phone, Json.str(personal, "2")) != null, "with as: 2 it proves user 2's My ID");
        check(Proofs.proves(with(entry, "as", 2.0), phone, Json.str(personal, "1")) == null, "but not user 1's");
        check(Proofs.proves(entry, pc, Json.str(codes, "companyId")) == null, "an entry whose key the certificate does not name");
        check(Proofs.means(ok, Json.str(personal, "42"), "personal", 42) && !Proofs.means(ok, Json.str(personal, "42"), "personal", 2)
                && Proofs.means(ok, Json.str(codes, "companyId"), "company", 0) && !Proofs.means(ok, Json.str(codes, "companyId"), "personal", 0), "what a code means");

        // the signed list row: the phone's stable JSON writes the same signed text after a JSON round trip
        Map<String, Object> rowV = cast(v.get("row"));
        Map<String, Object> row = Json.object(Json.write(rowV.get("value")));
        String rowText = "wf-row-v1|" + RemotePair.stable(Json.map("device", row.get("device"), "user", row.get("user"))) + "|" + Json.str(row, "by");
        equal(Json.str(rowV, "text"), rowText);
        check(Crypto.verify(Crypto.fromB64url(pc), Crypto.utf8(rowText), Crypto.fromB64url(Json.str(row, "sig"))), "the row's signature verifies under its signer");

        // the sealed grant
        Map<String, Object> grant = cast(v.get("grant"));
        byte[] sessionKey = hex(Json.str(inputs, "sessionKey")), transcript = hex(Json.str(inputs, "transcript"));
        equal(Json.str(grant, "plain"), Proofs.openGrantText(sessionKey, transcript, Json.str(grant, "sealed")));
        equal(Json.str(grant, "sealed"), Proofs.sealGrant(sessionKey, transcript, Json.str(grant, "plain")));
        Map<String, Object> opened = Proofs.openGrant(sessionKey, transcript, Json.str(grant, "sealed"));
        check(opened != null && Proofs.cert(opened.get("cert"), phone) != null, "the opened grant carries the phone's certificate");
        byte[] otherKey = sessionKey.clone();
        otherKey[0] ^= 1;
        byte[] otherT = transcript.clone();
        otherT[31] ^= 1;
        check(Proofs.openGrant(otherKey, transcript, Json.str(grant, "sealed")) == null && Proofs.openGrant(sessionKey, otherT, Json.str(grant, "sealed")) == null, "it opens with this session only");
        check(Proofs.openGrant(sessionKey, transcript, "not base64!") == null && Proofs.openGrant(sessionKey, transcript, 7.0) == null, "garbage opens to nothing");

        // this device's mark, and what a joining phone says about itself (AboutPhone)
        Map<String, Object> androidMark = cast(cast(v.get("marks")).get("android")), about = cast(v.get("about"));
        String mark = AboutPhone.mark(Json.str(androidMark, "value"));
        equal(Json.str(androidMark, "mark"), mark);
        check(AboutPhone.mark(null) == null && AboutPhone.mark("") == null, "no value, no mark");
        equal(Json.str(about, "sealed"), AboutPhone.seal(sessionKey, transcript, java.util.Collections.singletonList(company), mark, null));
        check(AboutPhone.seal(sessionKey, transcript, null, null, null) == null && AboutPhone.seal(sessionKey, transcript, new java.util.ArrayList<>(), null, null) == null, "nothing to say");

        // the goodbye of one deleted phone, the same phone asking to come back with a new key, and one tap's `add`
        Map<String, Object> gone = cast(v.get("gone")), back = cast(v.get("back")), add = cast(v.get("add"));
        String again = Crypto.b64url(Crypto.ed25519Public(hex(Json.str(inputs, "againSeed"))));
        PhoneConnection.Paired was = new PhoneConnection.Paired("wss://relay", Crypto.b64url(phoneSeed), "dev_0123456789abcdefghij", java.util.Collections.emptyList());
        equal(Json.write(gone.get("value")), Json.write(Proofs.gone(was, 1_790_000_000_000L)));
        equal(again, Json.str(back, "pub"));
        equal(Json.write(back.get("value")), Json.write(Proofs.back(was, 1_790_000_000_000L, again)));
        equal(again, Json.str(add, "pub"));
        equal(Json.str(add, "sig"), Proofs.add(phoneSeed, company, again));
        for (Map<String, Object> signed : java.util.Arrays.asList(gone, back, add)) {
            Object value = signed.get("value");
            check(Crypto.verify(Crypto.fromB64url(phone), Crypto.utf8(Json.str(signed, "text")), Crypto.fromB64url(Json.str(value == null ? signed : cast(value), "sig"))), "signed by this phone's old key");
        }

        // a PC's leave; and signatures on which the libraries do not all agree: no check takes one of those
        Map<String, Object> leave = cast(cast(v.get("leave")).get("value"));
        check(LeaveHeard.carried(leave, pinned(pc), Crypto.fromB64url(phone)), "a PC's leave that names this phone counts");
        Map<String, Object> odd = cast(v.get("odd"));
        for (Object one : (List<?>) odd.get("certs")) {
            Map<String, Object> made = cast(one);
            check(Proofs.cert(made.get("value"), phone) == null, "no certificate: " + made.get("why"));
        }
        for (Object one : (List<?>) odd.get("leaves")) {
            Map<String, Object> made = cast(one), value = cast(made.get("value"));
            check(!LeaveHeard.carried(value, pinned(Json.str(value, "by")), Crypto.fromB64url(phone)), "no leave: " + made.get("why"));
        }

        // the role texts the transcript covers
        Map<String, Object> roles = cast(v.get("roles"));
        equal(Json.str(roles, "company"), Proofs.role("company", 0));
        equal(Json.str(roles, "personal2"), Proofs.role("personal", 2));

        hello(row);
        find(companySeed, pcSeed, phoneSeed, company, pc, phone, cert, Json.str(codes, "companyId"), Json.str(personal, "2"));
        System.out.println(assertions + " company vector assertions passed.");
    }

    /** RelayLink.find against a stand-in meeting server: only entries with a signed box and a certificate proving the code,
     *  that person's own devices first; findKey finds a wake helper (no certificate) by exactly its key. */
    private static void find(byte[] companySeed, byte[] pcSeed, byte[] phoneSeed, String company, String pc, String phone, Map<String, Object> phoneCert,
                             String companyId, String personal2) throws Exception {
        Map<String, Object> pcCert = Json.map("company", company, "device", 1, "user", 1, "key", pc, "sig", Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(Proofs.certText(company, 1, 1, pc)))));
        Map<String, Object> stranger = Json.map("company", pc, "device", 1, "user", 1, "key", pc, "sig", Crypto.b64url(Crypto.sign(pcSeed, Crypto.utf8(Proofs.certText(pc, 1, 1, pc)))));
        byte[] helperSeed = Crypto.random(32);
        String helper = Crypto.b64url(Crypto.ed25519Public(helperSeed));
        Map<String, Object> badBox = entry(phoneSeed, phone, phoneCert, 2);
        badBox.put("box", Crypto.b64url(Crypto.random(32)));
        try (FakeWs server = new FakeWs(FakeWs.Mode.RELAY_ANSWERS)) {
            RelayLink link = new RelayLink(Crypto.newSeed(), java.util.Collections.emptyMap(), new RelayLink.Events() {
                @Override public void presence(boolean online) {}
                @Override public void down(String reason) {}
            });
            link.connect(server.url());
            server.foundEntries = Json.write(java.util.Arrays.asList(entry(pcSeed, pc, pcCert, 2), entry(helperSeed, helper, null, 0), badBox, entry(phoneSeed, phone, phoneCert, 2), entry(pcSeed, pc, stranger, 2)));
            List<RelayLink.Found> found = link.find(PairTarget.of(personal2));
            check(found.size() == 2 && Crypto.b64url(found.get(0).publicKey).equals(phone) && Crypto.b64url(found.get(1).publicKey).equals(pc), "a My ID: user 2's own device, then the device answering for user 2 – no device from before, no bad box, no stranger");
            check(found.get(0).cert.user == 2 && found.get(0).fingerprint.equals(Crypto.fingerprint(Crypto.fromB64url(phone))) && found.get(0).box != null, "with its certificate, fingerprint and box");
            server.foundEntries = Json.write(java.util.Arrays.asList(entry(pcSeed, pc, pcCert, 0), entry(pcSeed, pc, phoneCert, 0)));
            found = link.find(PairTarget.of(companyId));
            check(found.size() == 1 && found.get(0).cert.device == 1, "the Company ID: a certificate shown for another key is skipped");
            check(link.find(PairTarget.of(personal2)).isEmpty(), "a Company ID entry without `as` does not prove a My ID");
            server.foundEntries = Json.write(java.util.Arrays.asList(entry(pcSeed, pc, pcCert, 0), entry(helperSeed, helper, null, 0)));
            RelayLink.Found waiting = link.findKey(Crypto.fromB64url(helper));
            check(waiting != null && waiting.cert == null && waiting.fingerprint.equals(Crypto.fingerprint(Crypto.fromB64url(helper))), "a wake helper by exactly its key");
            check(link.findKey(Crypto.ed25519Public(Crypto.random(32))) == null, "another key: none");
            link.close();
        }
    }

    /** A find entry as services/remote-relay sends it: its key, a box it signed, its certificate and `as` when given. */
    private static Map<String, Object> entry(byte[] seed, String pub, Map<String, Object> cert, long as) {
        String box = Crypto.b64url(Crypto.random(32));
        Map<String, Object> out = Json.map("pub", pub, "box", box, "boxSig", Crypto.b64url(Crypto.sign(seed, Crypto.utf8("wf-relay-v1|box|" + box))));
        if (cert != null) out.put("cert", cert);
        if (as > 0) out.put("as", as);
        return out;
    }

    /** link-v1.json's handshake with the phone's row: the plain hello with `rows: [row]` appended, nothing else changed. */
    private static void hello(Map<String, Object> row) throws Exception {
        Map<String, Object> h = cast(read("link-v1.json").get("handshake"));
        byte[] ephPrivate = hex(Json.str(h, "ephPrivate"));
        byte[] ephPublic = new byte[32];
        X25519.generatePublicKey(ephPrivate, 0, ephPublic, 0);
        List<String> texts = new ArrayList<>();
        Pipe pipe = new Pipe() {
            Listener listener;
            @Override public void listen(Listener listener) { this.listener = listener; }
            @Override public boolean isClosed() { return false; }
            @Override public void sendText(String text) {
                texts.add(text);
                if (texts.size() == 1) listener.message(Json.str(h, "welcome").getBytes(StandardCharsets.UTF_8), true);
            }
            @Override public void sendBinary(byte[] data) {}
            @Override public void close() { throw new AssertionError("the channel closed the pipe"); }
        };
        PeerChannel.connect(pipe, hex(Json.str(h, "phoneSeed")), Json.str(h, "phoneDeviceId"), hex(Json.str(h, "pcPublic")), new PeerChannel.Listener() {
            @Override public void message(Map<String, Object> message) {}
            @Override public void closed() {}
        }, new byte[][] {ephPrivate, ephPublic}, hex(Json.str(h, "nonce")), row);
        String plain = Json.str(h, "hello");
        equal(plain.substring(0, plain.length() - 1) + ",\"rows\":[" + Json.write(row) + "]}", texts.get(0));
        equal(Json.str(h, "auth"), texts.get(1)); // the row is not in the transcript: the same auth
        check(texts.get(0).length() < 4096, "the hello stays one small text frame");
    }

    private static List<PhoneConnection.Pc> pinned(String publicKey) {
        return java.util.Collections.singletonList(new PhoneConnection.Pc(Crypto.fingerprint(Crypto.fromB64url(publicKey)), publicKey, "PC", ""));
    }

    private static Map<String, Object> read(String name) throws Exception {
        byte[] file = Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/link-vectors", name));
        return Json.object(new String(file, StandardCharsets.UTF_8));
    }

    private static Map<String, Object> with(Map<String, Object> map, String key, Object value) {
        Map<String, Object> out = new java.util.LinkedHashMap<>(map);
        out.put(key, value);
        return out;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }

    private static byte[] hex(String text) {
        byte[] out = new byte[text.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    private static void check(boolean value, String what) { assertions++; if (!value) throw new AssertionError(what); }
    private static void equal(String expected, String actual) { assertions++; if (!expected.equals(actual)) throw new AssertionError("Expected " + expected + ", got " + actual); }
}
