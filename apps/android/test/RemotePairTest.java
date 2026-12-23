// Owns: the phone's pairing request against the desktop's link core – the SAS math with vectors the desktop's
// shared/link/sas.ts printed (B-078, 06.11.2026: stable JSON, commitment, transcript, the 4-digit code, the MACs) – and
// identity-sync P5's request (30.11.2026) against a stand-in for the accepting PC written from runtime/remote/requests.ts
// and accept.ts, every message through JSON as on the wire: remote1 v 2 with the code and device {id, name, kind:'phone',
// pub, addresses:[]} (no role, no target), the answer's certificate checked against the code and the device found (a
// certificate of another company, a code it does not prove, another key: refused), the transcript's role ('company',
// 'personal:<user>'), the accepted grant opened with the session key into device id (P8: no token), certificate, row, company,
// numbers, the company's private key and the PCs not removed (a grant sealed with another key or for another phone: refused).
// Never: a network test (the interop harness and a real device do that).
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

public final class RemotePairTest {
    private static int assertions;

    private static final byte[] COMPANY_SEED = fill(32, 0xc1), PC_SEED = fill(32, 0x22), PHONE_SEED = fill(32, 0x11), OTHER_SEED = fill(32, 0x33);
    private static final String COMPANY = pub(COMPANY_SEED), PC = pub(PC_SEED), PHONE = pub(PHONE_SEED), OTHER = pub(OTHER_SEED);

    public static void main(String[] args) throws Exception {
        sasVectors();
        companyJoin();
        accountInReveal();
        personalJoin();
        refusals();
        longGrant();
        lostAnswer();
        aboutItself();
        System.out.println(assertions + " phone pairing (SAS, P5 request and grant) assertions passed.");
    }

    private static void sasVectors() {
        List<Object> addresses = new ArrayList<>(Arrays.asList("http://192.168.1.2:47812", "relay:x"));
        Map<String, Object> a = Json.map("id", "dev_pc00000000001", "name", "Büro-PC \"Nord\"\b\f", "role", "home", "pub", repeat('A', 43), "addresses", addresses);
        Map<String, Object> b = Json.map("id", "dev_phone00000001", "name", "Pixel 8 😀", "role", "client", "pub", repeat('B', 43), "addresses", new ArrayList<Object>());
        byte[] ephA = fill(32, 1), ephB = fill(32, 2), na = fill(16, 3), nb = fill(16, 4);
        equal("{\"addresses\":[\"http://192.168.1.2:47812\",\"relay:x\"],\"id\":\"dev_pc00000000001\",\"name\":\"Büro-PC \\\"Nord\\\"\\b\\f\",\"pub\":\"" + repeat('A', 43) + "\",\"role\":\"home\"}", RemotePair.stable(a));
        String commit = RemotePair.commitment(ephA, ephB, na);
        equal("n3COWC9UlCCqDOpIne6s5D01wBTN6IurBDoqNCHoGm4", commit);
        byte[] t = RemotePair.transcript(a, b, ephA, ephB, commit, "phone");
        equal("1db4ffb7d7e36cbf29572f5eb12ae9df9a2940aaf41059658ddc538c1c783001", Crypto.hex(t));
        equal("8629", RemotePair.code(t, na, nb));
        equal("30e2N-SIxf7uJVX2uehSOYY4OYeC8rTIEb9xP9Dn_xY", RemotePair.mac(fill(32, 5), "remote-accept", a, Crypto.b64url(t)));
        equal("PTqd7ef_lYKBJOEU4Edkrk2Gi6e3T9SYRT8MwDY96NI", RemotePair.mac(fill(32, 5), "remote-wait", "sess"));
        equal("77662d72656d6f74652d763120427c1db4ffb7d7", Crypto.hex(RemotePair.signed("B", t)).substring(0, 40));
        check(RemotePair.newDeviceId().matches("dev_[0-9a-z]{20}"), "a new device id");
        equal("company", Proofs.role("company", 0));
        equal("personal:2", Proofs.role("personal", 2));
    }

    /** A Company ID: remote1's shape, the code both sides reach, the grant opened and kept. */
    private static void companyJoin() throws Exception {
        StandIn pc = new StandIn(Crypto.companyId(COMPANY), "company", 0);
        RemotePair pair = new RemotePair(pc, PHONE_SEED, "dev_phone0000000000001", "Pixel 8\n");
        RemotePair.Asked asked = pair.ask(Crypto.companyId(COMPANY), PC, COMPANY);
        Map<String, Object> first = pc.seen.get(0);
        equal("remote1", Json.str(first, "kind"));
        check(Json.num(first, "v", 0) == 2 && Crypto.companyId(COMPANY).equals(first.get("code")), "remote1 v 2 carries the code");
        check(!first.containsKey("role") && !first.containsKey("target"), "no role, no target");
        Map<String, Object> device = cast(first.get("device"));
        equal("[addresses, id, kind, name, pub]", new TreeSet<>(device.keySet()).toString());
        check("phone".equals(device.get("kind")) && PHONE.equals(device.get("pub")) && ((List<?>) device.get("addresses")).isEmpty() && "Pixel 8".equals(device.get("name")), "the phone's device info");
        equal(pc.code, asked.code);
        equal("company", pc.role);
        equal("Joining Teydra Lab", asked.joining(null));
        equal("Joining Teydra Lab as Isa", asked.joining("Isa"));
        equal("Büro-PC", asked.pcName);
        refused(() -> pair.joinAs(asked, "ana", true), "already in this company"); // a new account never becomes someone who is there
        equal("remoteCancel", pc.seen.get(2).get("kind"));
        pair.joinAs(asked, "Ana", false); // the account already on this phone
        equal("remoteName", pc.seen.get(3).get("kind"));
        equal(RemotePair.mac(pc.key, "remote-name", "sess1", "Ana"), pc.seen.get(3).get("mac"));
        RemotePair.Accepted accepted = pair.await(asked, () -> false);
        equal(0, accepted.companies.size());
        equal("dev_phone0000000000001", accepted.deviceId);
        Membership company = accepted.company;
        equal(COMPANY, company.companyPub);
        equal(Crypto.companyId(COMPANY), company.companyId);
        equal("Teydra Lab", company.companyName);
        check(company.user == 2 && company.device == 3, "me: user 2, device 3");
        equal("MC4CAQAwBQYDK2VwBCIEIMHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHB", company.privateKey);
        check(Proofs.cert(company.cert, PHONE) != null && PHONE.equals(cast(company.row.get("device")).get("key")), "its certificate and row");
        check(!company.json().toString().contains("MC4CAQ"), "the stored part never holds the private key");
        Membership again = Membership.read(Json.parse(Json.write(company.json())), company.privateKey);
        check(again != null && again.companyId.equals(company.companyId) && again.user == 2 && Json.write(again.row).equals(Json.write(company.row)), "it reads back from storage");
        equal(2, accepted.pcs.size()); // the removed PC and the phone itself are no pins
        PhoneConnection.Pc first0 = accepted.pcs.get(0);
        check(first0.fingerprint.equals(Crypto.fingerprint(Crypto.fromB64url(PC))) && first0.publicKey.equals(PC) && first0.name.equals("Büro-PC")
                && first0.deviceId.equals("dev_pc0000000001") && first0.addresses.equals(Collections.singletonList("http://192.168.1.2:47812")), "the answering PC with its address");
        equal("Notebook", accepted.pcs.get(1).name);
        check(accepted.pcs.get(1).addresses.isEmpty(), "a PC without addresses");
    }

    /** 0.3.67: the account goes along in remote2, before anyone there can accept; nothing is sent after it. */
    private static void accountInReveal() throws Exception {
        String id = Crypto.companyId(COMPANY), mine = Crypto.personalId(COMPANY, 2);
        StandIn pc = new StandIn(id, "company", 0);
        pc.takesName = true;
        RemotePair pair = new RemotePair(pc, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
        RemotePair.Asked asked = pair.ask(id, PC, COMPANY, "Isa", true);
        Map<String, Object> reveal = pc.seen.get(1);
        check("Isa".equals(reveal.get("name")) && Boolean.TRUE.equals(reveal.get("new")), "the new account in remote2");
        equal(RemotePair.mac(pc.key, "remote-name", "sess1", "Isa", true), reveal.get("mac"));
        pair.joinAs(asked, "Isa", true);
        equal(2, pc.seen.size());
        StandIn old = new StandIn(id, "company", 0); // an older Autark ignores it: the name follows
        RemotePair later = new RemotePair(old, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
        later.joinAs(later.ask(id, PC, COMPANY, "Isa", true), "Isa", true);
        equal("remoteName", old.seen.get(2).get("kind"));
        StandIn twins = new StandIn(id, "company", 0); // it would take the first of two people with one name
        twins.people = Arrays.asList("Ana", "ana ");
        ended(twins, "Ana", "More than one person");
        twins.seen.clear();
        ended(twins, "Ana!", "More than one person"); // that Autark cleans the name first: "Ana!" is Ana there
        for (String[] same : new String[][] { { "Ana!", "Ana" }, { "Ana_May", "Ana May" }, { "Rene\u0301", "Ren\u00e9" }, { "Rene!\u0301", "Ren\u00e9" }, { "A\u200bna", "A na" } }) {
            StandIn there = new StandIn(id, "company", 0);
            there.people = Arrays.asList(same[1]);
            ended(there, same[0], true, "already in this company");
        }
        ended(new StandIn(id, "company", 0), "\ud83d\ude42", "no letters or digits"); // it would join under the phone's own name
        StandIn cleaned = new StandIn(id, "company", 0);
        RemotePair clean = new RemotePair(cleaned, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
        clean.joinAs(clean.ask(id, PC, COMPANY, "Ana_May!", true), "Ana_May!", true);
        equal("Ana May", cleaned.seen.get(2).get("name")); // the name checked is the name sent
        equal(RemotePair.mac(cleaned.key, "remote-name", "sess1", "Ana May"), cleaned.seen.get(2).get("mac"));
        StandIn cut = new StandIn(id, "company", 0); // a list that may be cut proves nothing
        cut.people = Collections.nCopies(200, "Ben");
        ended(cut, "Ana", "Update Autark");
        StandIn unlisted = new StandIn(id, "company", 0);
        unlisted.people = Collections.emptyList();
        ended(unlisted, "Ana", "Update Autark");
        StandIn taken = new StandIn(id, "company", 0); // a name conflict is final, any other refusal is not
        taken.refuse = "conflict";
        check(refusal(taken) instanceof RemotePair.AccountRefused && "Taken.".equals(refusal(taken).getMessage()), "a name conflict is final and keeps its reason");
        taken.refuse = "not_found";
        check(!(refusal(taken) instanceof RemotePair.AccountRefused), "another refusal lets the next device answer");
        StandIn personal = new StandIn(mine, "personal", 2);
        new RemotePair(personal, PHONE_SEED, "dev_phone0000000000001", "Pixel 8").ask(mine, PC, COMPANY, "Isa", false);
        check(!personal.seen.get(1).containsKey("name"), "a My ID names its person itself");
    }

    /** An account an older PC must not get: refused for good, the request there cancelled, no name sent. */
    private static void ended(StandIn pc, String account, String words) throws Exception { ended(pc, account, false, words); }

    private static void ended(StandIn pc, String account, boolean fresh, String words) throws Exception {
        RemotePair pair = new RemotePair(pc, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
        RemotePair.Asked asked = pair.ask(pc.typed, PC, COMPANY, account, fresh);
        refused(() -> pair.joinAs(asked, account, fresh), words);
        equal(3, pc.seen.size());
        equal("remoteCancel", pc.seen.get(2).get("kind"));
    }

    private static IOException refusal(StandIn pc) {
        try { new RemotePair(pc, PHONE_SEED, "dev_phone0000000000001", "Pixel 8").ask(pc.typed, PC, COMPANY, "Ana", false); }
        catch (IOException error) { return error; }
        throw new AssertionError("accepted");
    }

    /** A My ID: the role 'personal:2', "as Ana's device". */
    private static void personalJoin() throws Exception {
        String code = Crypto.personalId(COMPANY, 2);
        StandIn pc = new StandIn(code, "personal", 2);
        RemotePair pair = new RemotePair(pc, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
        RemotePair.Asked asked = pair.ask(code, PC, COMPANY);
        equal("personal:2", pc.role);
        equal(pc.code, asked.code);
        equal("Joining Teydra Lab as Ana's device", asked.joining("Isa"));
        pair.joinAs(asked, "Isa", false);
        equal(2, pc.seen.size()); // My ID fixes the person: no name is sent
        RemotePair.Accepted accepted = pair.await(asked, () -> false);
        check(accepted.company.user == 2, "the grant opens");
        equal(1, accepted.companies.size());
        equal(OTHER, accepted.companies.get(0).company.companyPub);
        equal(2, accepted.missed); // one offline and one wrong certificate
    }

    private static void refusals() {
        String id = Crypto.companyId(COMPANY);
        StandIn foreign = new StandIn(id, "company", 0);
        foreign.certSeed = OTHER_SEED; // a certificate of another company
        refused(() -> new RemotePair(foreign, PHONE_SEED, "dev_phone0000000000001", "P").ask(id, PC, COMPANY), "A different device answered");
        StandIn ownKey = new StandIn(Crypto.companyId(OTHER), "company", 0);
        ownKey.certSeed = OTHER_SEED; // its own company proves its own Company ID – but it is not the company found under the code
        refused(() -> new RemotePair(ownKey, PHONE_SEED, "dev_phone0000000000001", "P").ask(Crypto.companyId(OTHER), PC, COMPANY), "A different device answered");
        StandIn wrongUser = new StandIn(Crypto.personalId(COMPANY, 2), "personal", 1); // says user 1 for user 2's My ID
        refused(() -> new RemotePair(wrongUser, PHONE_SEED, "dev_phone0000000000001", "P").ask(Crypto.personalId(COMPANY, 2), PC, COMPANY), "A different device answered");
        StandIn other = new StandIn(id, "company", 0);
        refused(() -> new RemotePair(other, PHONE_SEED, "dev_phone0000000000001", "P").ask(id, OTHER, COMPANY), "A different device answered"); // found another key
        StandIn noKind = new StandIn(id, null, 0);
        refused(() -> new RemotePair(noKind, PHONE_SEED, "dev_phone0000000000001", "P").ask(id, PC, COMPANY), "Update Autark");
        StandIn badSeal = new StandIn(id, "company", 0);
        badSeal.sealWrong = true;
        refused(() -> { RemotePair p = new RemotePair(badSeal, PHONE_SEED, "dev_phone0000000000001", "P"); p.await(p.ask(id, PC, COMPANY), () -> false); }, "did not open");
        StandIn notMine = new StandIn(id, "company", 0);
        notMine.grantFor = OTHER; // a grant whose certificate is for another key
        refused(() -> { RemotePair p = new RemotePair(notMine, PHONE_SEED, "dev_phone0000000000001", "P"); p.await(p.ask(id, PC, COMPANY), () -> false); }, "not for this phone");
    }

    /** 0.3.68: a grant too long for one meeting server frame comes in MAC'd pieces; one that fails is asked for again, and only the whole opens. */
    private static void longGrant() throws Exception {
        String code = Crypto.personalId(COMPANY, 2);
        StandIn pc = new StandIn(code, "personal", 2);
        pc.partSize = 1_000;
        pc.failParts = 3;
        RemotePair pair = new RemotePair(pc, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
        pair.partPauseMs = 1;
        RemotePair.Accepted accepted = pair.await(pair.ask(code, PC, COMPANY), () -> false);
        check(accepted.company.user == 2 && accepted.companies.size() == 1 && accepted.missed == 2, "the whole grant opens as before");
        check(Boolean.TRUE.equals(pc.seen.get(2).get("parts")), "the wait says it takes pieces");
        equal(pc.parts + 3, pc.seen.size() - 3); // three failures, each asked again
        check(pc.parts > 2, "several pieces");

        StandIn gone = new StandIn(code, "personal", 2);
        gone.partSize = 1_000;
        gone.failParts = 4;
        refused(() -> { RemotePair p = new RemotePair(gone, PHONE_SEED, "dev_phone0000000000001", "P"); p.partPauseMs = 1; p.await(p.ask(code, PC, COMPANY), () -> false); }, "did not arrive completely");
        StandIn ended = new StandIn(code, "personal", 2);
        ended.partSize = 1_000;
        ended.partsEnded = true; // its request ended: no second try
        refused(() -> { RemotePair p = new RemotePair(ended, PHONE_SEED, "dev_phone0000000000001", "P"); p.await(p.ask(code, PC, COMPANY), () -> false); }, "did not arrive completely");
        equal(4, ended.seen.size());
        StandIn mixed = new StandIn(code, "personal", 2);
        mixed.partSize = 1_000;
        mixed.mixParts = true; // a piece that is not the one asked for never opens
        refused(() -> { RemotePair p = new RemotePair(mixed, PHONE_SEED, "dev_phone0000000000001", "P"); p.await(p.ask(code, PC, COMPANY), () -> false); }, "did not open");
        StandIn endless = new StandIn(code, "personal", 2);
        endless.partSize = 10;
        refused(() -> { RemotePair p = new RemotePair(endless, PHONE_SEED, "dev_phone0000000000001", "P"); p.await(p.ask(code, PC, COMPANY), () -> false); }, "too long for this app");
        StandIn stopped = new StandIn(code, "personal", 2);
        stopped.partSize = 1_000;
        refused(() -> { RemotePair p = new RemotePair(stopped, PHONE_SEED, "dev_phone0000000000001", "P"); p.await(p.ask(code, PC, COMPANY), () -> stopped.seen.size() > 3); }, "Cancelled.");
        equal("remoteCancel", stopped.seen.get(stopped.seen.size() - 1).get("kind")); // Back between two pieces: the PC hears it too
    }

    /** An older Autark's long answer never arrives: the phone names that cause; a failure before that keeps its own words. */
    private static void lostAnswer() throws Exception {
        String code = Crypto.personalId(COMPANY, 2);
        for (long after : new long[] { RemotePair.LOST_MS + 1, 5_000 }) {
            StandIn pc = new StandIn(code, "personal", 2);
            pc.silent = true;
            RemotePair pair = new RemotePair(pc, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
            RemotePair.Asked asked = pair.ask(code, PC, COMPANY);
            long[] clock = { 0 };
            pair.now = () -> clock[0]++ == 0 ? 0 : after;
            refused(() -> pair.await(asked, () -> false), after > RemotePair.LOST_MS ? "too old for an account with several companies" : "No answer in time.");
        }
    }

    /** What the phone says about itself: sealed once, the same with every wait, never readable on the way; nothing to say, nothing sent. */
    private static void aboutItself() throws Exception {
        String code = Crypto.personalId(COMPANY, 2), mark = AboutPhone.mark("9f8e7d6c5b4a3210");
        StandIn pc = new StandIn(code, "personal", 2);
        pc.pending = 2;
        RemotePair pair = new RemotePair(pc, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
        pair.have = Collections.singletonList(OTHER);
        pair.mark = mark;
        pair.await(pair.ask(code, PC, COMPANY), () -> false);
        List<String> said = new ArrayList<>();
        for (Map<String, Object> body : pc.seen) if ("remote3".equals(body.get("kind"))) said.add(Json.str(body, "about"));
        check(said.size() == 3 && said.get(0) != null && new TreeSet<>(said).size() == 1, "one sealed text with all three waits");
        byte[] raw = Crypto.fromB64url(said.get(0));
        byte[] plain = Crypto.open(Crypto.hkdf(pc.key, pc.t, "wf-about-v1 seal", 32), 0, raw, 0, raw.length);
        equal("{\"have\":[\"" + OTHER + "\"],\"mark\":\"" + mark + "\"}", new String(plain, java.nio.charset.StandardCharsets.UTF_8));
        for (Map<String, Object> body : pc.seen) check(!Json.write(body).contains(mark) && !Json.write(body).contains(OTHER), "the meeting server reads neither");

        StandIn plainPc = new StandIn(code, "personal", 2);
        RemotePair silent = new RemotePair(plainPc, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
        silent.await(silent.ask(code, PC, COMPANY), () -> false);
        check(!plainPc.seen.get(2).containsKey("about"), "a phone that knows neither says nothing");
        check(!plainPc.seen.get(1).containsKey("back"), "and asks for no way back");

        // a company deleted from this phone: the proof of its old key for the new one, sealed like the rest
        StandIn knows = new StandIn(code, "personal", 2);
        RemotePair home = new RemotePair(knows, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
        home.back = Proofs.back(new PhoneConnection.Paired("wss://relay", Crypto.b64url(Crypto.newSeed()), "dev_old0000000000001", Collections.emptyList()), 7, PHONE);
        home.await(home.ask(code, PC, COMPANY), () -> false);
        check(Boolean.TRUE.equals(knows.seen.get(1).get("back")), "the PC hears that a proof follows");
        byte[] about = Crypto.fromB64url(Json.str(knows.seen.get(2), "about"));
        equal("{\"back\":" + Json.write(home.back) + "}", new String(Crypto.open(Crypto.hkdf(knows.key, knows.t, "wf-about-v1 seal", 32), 0, about, 0, about.length), java.nio.charset.StandardCharsets.UTF_8));
        for (Map<String, Object> body : knows.seen) check(!Json.write(body).contains("dev_old0000000000001"), "the meeting server does not read the old entry");
    }

    /** The accepting PC as runtime/remote/requests.ts answers – every message goes through JSON, as on the wire. */
    static final class StandIn implements RemotePair.Transport {
        final String typed, kind;
        final long user;
        final List<Map<String, Object>> seen = new ArrayList<>();
        final Map<String, Object> info = Json.map("id", "dev_pc0000000001", "name", "Büro-PC", "kind", "pc", "pub", PC, "addresses", new ArrayList<Object>(Collections.singletonList("http://192.168.1.2:47812")));
        byte[] certSeed = COMPANY_SEED;
        boolean sealWrong, takesName, silent, partsEnded, mixParts;
        /** Above 0: the grant comes in pieces of this length; `failParts` requests for the second piece fail first. */
        int partSize, failParts, parts;
        /** So many waits end undecided first. */
        int pending;
        private String sealed;
        String grantFor = PHONE;
        String role, code, refuse;
        List<String> people = Arrays.asList("Ana");
        private Map<String, Object> phone;
        private byte[][] eph;
        private byte[] na, t, key;

        StandIn(String typed, String kind, long user) { this.typed = typed; this.kind = kind; this.user = user; }

        String mac(String label) { return RemotePair.mac(key, label, "sess1"); }

        @Override public Map<String, Object> send(Map<String, Object> sent, long timeoutMs) throws IOException {
            Map<String, Object> body = Json.object(Json.write(sent));
            seen.add(body);
            if (silent && "remote3".equals(body.get("kind"))) throw new IOException("No answer in time.");
            if (Json.num(body, "part", -1) == 1 && failParts > 0) { failParts--; throw new IOException("rate_limited"); }
            return Json.object(Json.write(answer(body)));
        }

        private Map<String, Object> answer(Map<String, Object> body) {
            switch (String.valueOf(body.get("kind"))) {
                case "remote1": {
                    if (Json.num(body, "v", 0) != 2 || !typed.equals(body.get("code"))) return Json.map("ok", false, "error", Json.map("code", "not_found", "message", "Not this company."));
                    phone = cast(body.get("device"));
                    eph = Crypto.x25519Pair();
                    na = Crypto.random(16);
                    byte[] ephB = Crypto.fromB64url(Json.str(body, "eph"));
                    String commit = RemotePair.commitment(eph[1], ephB, na);
                    role = Proofs.role(kind, user);
                    t = RemotePair.transcript(info, phone, eph[1], ephB, commit, role);
                    key = Crypto.hkdf(Crypto.x25519(eph[0], ephB), t, "wf-remote-v1 key", 32);
                    String companyPub = pub(certSeed);
                    Map<String, Object> reply = Json.map("ok", true, "session", "sess1", "device", info, "eph", Crypto.b64url(eph[1]), "commit", commit,
                            "kind", kind, "company", "Teydra Lab", "cert", cert(certSeed, companyPub, 1, 1, PC));
                    if ("personal".equals(kind)) { reply.put("user", user); reply.put("person", "Ana"); }
                    else reply.put("people", people);
                    return reply;
                }
                case "remote2": {
                    if (refuse != null) return Json.map("ok", false, "error", Json.map("code", refuse, "message", "Taken."));
                    byte[] nb = Crypto.fromB64url(Json.str(body, "nb"));
                    if (!Crypto.verify(Crypto.fromB64url(Json.str(phone, "pub")), RemotePair.signed("B", t), Crypto.fromB64url(Json.str(body, "sig")))) return Json.map("ok", false, "error", Json.map("code", "forbidden", "message", "B"));
                    code = RemotePair.code(t, na, nb);
                    Map<String, Object> shown = Json.map("ok", true, "na", Crypto.b64url(na), "sig", Crypto.b64url(Crypto.sign(PC_SEED, RemotePair.signed("A", t))));
                    if (takesName && body.containsKey("name")) shown.put("named", true);
                    return shown;
                }
                case "remote3": {
                    if (body.containsKey("part")) {
                        long part = Json.num(body, "part", -1);
                        if (partsEnded || !RemotePair.mac(key, "remote-part", "sess1", part).equals(body.get("mac"))) return Json.map("ok", true, "status", "expired");
                        int from = (int) (mixParts ? 0 : part) * partSize;
                        return Json.map("ok", true, "status", "part", "part", part, "grant", sealed.substring(from, Math.min(sealed.length(), from + partSize)));
                    }
                    if (!RemotePair.mac(key, "remote-wait", "sess1").equals(body.get("mac"))) return Json.map("ok", true, "status", "expired");
                    if (pending-- > 0) return Json.map("ok", true, "status", "pending");
                    Map<String, Object> main = grant();
                    Map<String, Object> extra = grant();
                    extra.put("company", Json.map("key", Json.map("pub", OTHER)));
                    extra.put("cert", cert(OTHER_SEED, OTHER, 3, 2, PHONE));
                    extra.put("phone", Json.map("deviceId", "dev_second000000001"));
                    Map<String, Object> wrong = new java.util.LinkedHashMap<>(extra);
                    wrong.put("cert", cert(OTHER_SEED, OTHER, 3, 2, PC));
                    main.put("companies", Arrays.asList(null, extra, wrong));
                    byte[] sealKey = sealWrong ? fill(32, 9) : key;
                    Map<String, Object> accepted = Json.map("ok", true, "status", "accepted", "device", info, "mac", RemotePair.mac(key, "remote-accept", info, Crypto.b64url(t)));
                    sealed = Proofs.sealGrant(sealKey, t, Json.write(main));
                    if (partSize > 0 && Boolean.TRUE.equals(body.get("parts"))) accepted.put("parts", parts = (sealed.length() + partSize - 1) / partSize);
                    else accepted.put("grant", sealed);
                    return accepted;
                }
                default: return Json.map("ok", true);
            }
        }

        /** As remote/accept.ts grantFor plus the phone part. */
        private Map<String, Object> grant() {
            Map<String, Object> row = Json.map("device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel 8", "key", grantFor, "ref", "dev_phone0000000000001", "addedAt", 1, "addedBy", 1),
                    "user", Json.map("n", 2, "kind", "human", "name", "Ana", "role", "member", "ref", "per_ana"), "by", PC, "sig", repeat('s', 86));
            List<Object> devices = new ArrayList<>(Arrays.asList(
                    Json.map("n", 1, "user", 1, "kind", "pc", "name", "Büro-PC", "key", PC, "ref", "dev_pc0000000001", "addedAt", 1, "addresses", Collections.singletonList("http://192.168.1.2:47812")),
                    Json.map("n", 2, "user", 1, "kind", "pc", "name", "Notebook", "key", pub(fill(32, 0x44)), "ref", "dev_pc0000000002", "addedAt", 1),
                    Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel 8", "key", PHONE, "ref", "dev_phone0000000000001", "addedAt", 1),
                    Json.map("n", 4, "user", 1, "kind", "pc", "name", "Old PC", "key", pub(fill(32, 0x55)), "ref", "dev_pc0000000004", "addedAt", 1)));
            return Json.map("v", 1, "company", Json.map("key", Json.map("pub", COMPANY, "pkcs8", "MC4CAQAwBQYDK2VwBCIEIMHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHB", "gen", 1, "madeAt", 1), "name", "Teydra Lab"),
                    "cert", cert(COMPANY_SEED, COMPANY, 3, 2, grantFor), "row", row, "me", Json.map("user", 2, "device", 3),
                    "users", Collections.emptyList(), "devices", devices,
                    "removed", Collections.singletonList(Json.map("key", pub(fill(32, 0x55)), "at", 1, "by", PC, "sig", repeat('r', 86))),
                    "phone", Json.map("deviceId", "dev_phone0000000000001"));
        }
    }

    interface Step { void run() throws Exception; }

    private static void refused(Step step, String words) {
        assertions++;
        try { step.run(); } catch (Exception error) {
            if (error.getMessage() != null && error.getMessage().contains(words)) return;
            throw new AssertionError("expected \"" + words + "\", got " + error);
        }
        throw new AssertionError("accepted, expected \"" + words + "\"");
    }

    private static Map<String, Object> cert(byte[] companySeed, String company, long device, long user, String key) {
        return Json.map("company", company, "device", device, "user", user, "key", key, "sig", Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(Proofs.certText(company, device, user, key)))));
    }

    private static String pub(byte[] seed) { return Crypto.b64url(Crypto.ed25519Public(seed)); }
    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }
    private static String repeat(char c, int n) { char[] out = new char[n]; Arrays.fill(out, c); return new String(out); }
    private static byte[] fill(int n, int value) { byte[] out = new byte[n]; Arrays.fill(out, (byte) value); return out; }
    private static void check(boolean value, String what) { assertions++; if (!value) throw new AssertionError(what); }
    private static void equal(Object expected, Object actual) { assertions++; if (!expected.equals(actual)) throw new AssertionError("Expected " + expected + ", got " + actual); }
}
