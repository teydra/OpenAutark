// Owns: the phone's pairing request against the desktop's link core – the SAS math with vectors the desktop's
// shared/link/sas.ts printed (B-078, 06.11.2026: stable JSON, commitment, transcript, the 4-digit code, the MACs) – and
// identity-sync P5's request (30.11.2026) against a stand-in for the accepting PC written from runtime/remote/requests.ts
// and accept.ts, every message through JSON as on the wire: remote1 v 2 with the code and device {id, name, kind:'phone',
// pub, addresses:[]} (no role, no target), the answer's certificate checked against the code and the device found (a
// certificate of another company, a code it does not prove, another key: refused; values that cannot be used: a message), the transcript's role ('company',
// 'personal:<user>'), the accepted grant opened with the session key into device id (P8: no token), certificate, row, company,
// numbers, the company's private key and the PCs not removed (a grant sealed with another key, for another phone or from
// another company than the certificate that answered: refused), the end of the whole wait, the one more try as a new
// device, and the code typed on the PC (`types`): four digits, or eight after nine typed ones, whose last four the PC proves first;
// and what of the other device's words reaches the screen, what ends a request there, and the rest between two waits.
// Never: a network test (the interop harness and a real device do that), a wait whose answer is lost (relay/PairWayTest), or digits typed again (relay/TypedAgainTest).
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
        wholeWait();
        againAsNew();
        aboutItself();
        typedThere();
        provesFirst();
        plainNames();
        ownSentences();
        endsThere();
        restsBetween();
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
        equal("_-5Iz3XHIhU4bLokYSTzTJG-bCl9jkqdrr5o7WMAA1k", RemotePair.mac(fill(32, 5), "remote-typed", "sess", "0127")); // the last four digits as text, a zero in front stays
        equal("qOrtVV2ZIfKqdDoUewo7Uw3qPJ518e68a9L4G0ou8vg", RemotePair.mac(fill(32, 5), "remote-typed", "sess", "0127", 2)); // the second try
        equal("FTGNTnnbo99GYlWXlqBY413sEnY-pp8dLtKFueo_YYs", RemotePair.mac(fill(32, 5), "remote-again", "sess", 1)); // the first try was wrong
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
        StandIn another = new StandIn(id, "company", 0);
        another.grantSeed = OTHER_SEED; // a whole grant for this phone, but not of the company whose certificate answered
        refused(() -> { RemotePair p = new RemotePair(another, PHONE_SEED, "dev_phone0000000000001", "P"); p.await(p.ask(id, PC, COMPANY), () -> false); }, "from another company than the one you asked for");
        equal("remoteCancel", another.seen.get(another.seen.size() - 1).get("kind")); // the other device takes its entry back
        // a value of the wrong length, no base64url, a key that gives no secret: a message, never another kind of error
        for (String eph : new String[] { "AAAA", "not base64!", repeat('A', 43), repeat('A', 200) }) {
            StandIn odd = new StandIn(id, "company", 0);
            odd.eph1 = eph;
            unusable(odd);
        }
        for (String value : new String[] { "AAAA", "not base64!", repeat('A', 86), repeat('A', 200) }) {
            StandIn sig = new StandIn(id, "company", 0), na = new StandIn(id, "company", 0);
            sig.sig2 = value;
            na.na2 = value;
            unusable(sig);
            unusable(na);
        }
    }

    private static void unusable(StandIn pc) {
        assertions++;
        try { new RemotePair(pc, PHONE_SEED, "dev_phone0000000000001", "P").ask(pc.typed, PC, COMPANY); }
        catch (IOException error) { check(error.getMessage() != null && error.getMessage().contains("Autark"), "it says what to do: " + error); return; }
        throw new AssertionError("accepted a value that cannot be used");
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

        for (boolean back : new boolean[] { true, false }) { // no way to the PC for 50 s, and for good: a piece is asked for as long as the PC holds it
            StandIn away = new StandIn(code, "personal", 2);
            away.partSize = 1_000;
            away.failParts = back ? 20 : 1_000;
            long[] clock = { 0 };
            RemotePair p = new RemotePair(away, PHONE_SEED, "dev_phone0000000000001", "P");
            p.now = () -> clock[0];
            p.sleep = (ms) -> clock[0] += ms;
            RemotePair.Asked asked = p.ask(code, PC, COMPANY);
            if (back) check(p.await(asked, () -> false).company.user == 2, "the whole grant after 50 s");
            else refused(() -> p.await(asked, () -> false), "did not arrive completely");
            equal(back ? 50_000L : RemotePair.PART_MS, clock[0]);
        }
        StandIn ended = new StandIn(code, "personal", 2);
        ended.partSize = 1_000;
        ended.partsEnded = true; // its request ended: no second try
        refused(() -> { RemotePair p = new RemotePair(ended, PHONE_SEED, "dev_phone0000000000001", "P"); p.await(p.ask(code, PC, COMPANY), () -> false); }, "did not arrive completely");
        equal(5, ended.seen.size()); // and the word that it ends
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

    /** Nobody accepts: the whole wait ends, not each answer alone, and the other device hears it. */
    private static void wholeWait() throws Exception {
        String code = Crypto.companyId(COMPANY);
        StandIn pc = new StandIn(code, "company", 0);
        pc.pending = 1_000;
        RemotePair pair = new RemotePair(pc, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
        long[] clock = { 0 };
        pair.now = () -> clock[0] += 50_000;
        RemotePair.Asked asked = pair.ask(code, PC, COMPANY);
        refused(() -> pair.await(asked, () -> false), "Nobody accepted it in time.");
        check(clock[0] > RemotePair.REQUEST_MS && pc.seen.size() < 12, "after the time the other device holds a request, no sooner: " + clock[0]);
        equal("remoteCancel", pc.seen.get(pc.seen.size() - 1).get("kind"));
    }

    /** `again` counts only for a phone on its way back; any other declined answer is final. */
    private static void againAsNew() throws Exception {
        String code = Crypto.companyId(COMPANY);
        Map<String, Object> proof = Proofs.back(new PhoneConnection.Paired("wss://relay", Crypto.b64url(Crypto.newSeed()), "dev_old0000000000001", Collections.emptyList()), 7, PHONE);
        for (boolean back : new boolean[] { true, false }) for (boolean again : new boolean[] { true, false }) {
            StandIn pc = new StandIn(code, "company", 0);
            pc.declined = again ? Json.map("ok", true, "status", "declined", "reason", "Not this way.", "again", true) : Json.map("ok", true, "status", "declined", "reason", "Not this way.");
            RemotePair pair = new RemotePair(pc, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
            if (back) pair.back = proof;
            RemotePair.Asked asked = pair.ask(code, PC, COMPANY);
            try { pair.await(asked, () -> false); throw new AssertionError("accepted"); }
            catch (IOException error) { check((error instanceof RemotePair.AskAgain) == (back && again) && "Not this way.".equals(error.getMessage()), "back " + back + ", again " + again + ": " + error); }
        }
    }

    /** What the phone says about itself: sealed once, the same with every wait, never readable on the way; nothing to say, nothing sent. */
    private static void aboutItself() throws Exception {
        String code = Crypto.personalId(COMPANY, 2), mark = AboutPhone.mark("9f8e7d6c5b4a3210");
        StandIn pc = new StandIn(code, "personal", 2);
        pc.pending = 2;
        RemotePair pair = new RemotePair(pc, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
        pair.againPauseMs = 1;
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

    private static RemotePair phone(StandIn pc, boolean digitsAlone) {
        RemotePair pair = new RemotePair(pc, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
        pair.digitsAlone = digitsAlone;
        pair.againPauseMs = 1;
        pair.have = Collections.singletonList(OTHER);
        pair.back = Proofs.back(new PhoneConnection.Paired("wss://relay", Crypto.b64url(Crypto.newSeed()), "dev_old0000000000001", Collections.emptyList()), 7, PHONE);
        return pair;
    }

    /** The PC takes the code typed: four digits when the phone holds the company's key, eight after nine typed ones; an older PC changes nothing. */
    private static void typedThere() throws Exception {
        String code = Crypto.companyId(COMPANY);
        StandIn known = new StandIn(code, "company", 0);
        known.types = true;
        RemotePair byKey = phone(known, false);
        RemotePair.Asked four = byKey.ask(code, PC, COMPANY);
        check(four.types && four.last == null && known.code.equals(four.shown()), "with the key: the four digits of the exchange");
        check(!known.seen.get(1).containsKey("digits") && Boolean.TRUE.equals(known.seen.get(1).get("back")), "and remote2 as ever");
        byKey.await(four, () -> false);
        check(known.seen.size() == 3 && known.seen.get(2).containsKey("about") && !known.seen.get(2).containsKey("proved"), "one wait, with what it holds at once");

        TreeSet<String> lasts = new TreeSet<>();
        for (int i = 0; i < 8; i++) {
            StandIn pc = new StandIn(code, "company", 0);
            pc.types = true;
            pc.pending = 2;
            RemotePair pair = phone(pc, true);
            RemotePair.Asked asked = pair.ask(code, PC, COMPANY);
            check(asked.last != null && asked.last.matches("[0-9]{4}") && (pc.code + asked.last).equals(asked.shown()), "eight digits: the exchange's, then the phone's own");
            lasts.add(asked.last);
            check(Json.num(pc.seen.get(1), "digits", 0) == 8 && !pc.seen.get(1).containsKey("back"), "remote2 says eight, and nothing of a way back");
            pc.hand = asked.shown();
            RemotePair.Accepted accepted;
            try { accepted = pair.await(asked, () -> false); }
            catch (IOException error) { throw new AssertionError("the right digits bring the company, not: " + error.getMessage()); }
            equal(COMPANY, accepted.company.companyPub);
            equal(6, pc.seen.size()); // two waits undecided, the one that was typed, the one that brings the answer
            for (int wait = 2; wait < 5; wait++) check(!pc.seen.get(wait).containsKey("about") && !pc.seen.get(wait).containsKey("proved"), "not a word before the proof");
            check(pc.seen.get(5).containsKey("about") && Boolean.TRUE.equals(pc.seen.get(5).get("proved")), "then what it holds, and that it was right");
            for (Map<String, Object> body : pc.seen) for (Object value : body.values()) check(!asked.last.equals(String.valueOf(value)) && !asked.shown().equals(String.valueOf(value)), "the digits are in no message");
        }
        check(lasts.size() > 1, "new ones for every request");

        for (Object says : new Object[] { null, "true", 1 }) { // an older PC: as before
            StandIn old = new StandIn(code, "company", 0);
            old.types = says;
            RemotePair.Asked asked = phone(old, true).ask(code, PC, COMPANY);
            check(!asked.types && asked.last == null && old.code.equals(asked.shown()) && !old.seen.get(1).containsKey("digits"), "types " + says + ": the four digits, and no word of eight");
        }
    }

    /** Eight digits: whatever comes in place of the one right proof ends the request for good, and nothing is told or taken. */
    private static void provesFirst() throws Exception {
        String code = Crypto.companyId(COMPANY);
        for (String how : new String[] { "other digits", "no proof", "the accepted answer at once", "the proof of something else" }) {
            StandIn pc = new StandIn(code, "company", 0);
            pc.types = true;
            RemotePair pair = phone(pc, true);
            RemotePair.Asked asked = pair.ask(code, PC, COMPANY);
            pc.hand = how.equals("other digits") ? pc.code + String.format(java.util.Locale.ROOT, "%04d", (Integer.parseInt(asked.last) + 1) % 10_000) : asked.shown();
            if (how.equals("no proof")) pc.typedMac = "";
            if (how.equals("the proof of something else")) pc.typedMac = RemotePair.mac(pc.key, "remote-wait", "sess1");
            pc.unasked = how.equals("the accepted answer at once");
            refused(() -> pair.await(asked, () -> false), RemotePair.NOT_THESE);
            equal(4, pc.seen.size());
            equal("remoteCancel", pc.seen.get(3).get("kind"));
            check(!pc.seen.get(2).containsKey("about") && !pc.seen.get(2).containsKey("proved"), how + ": it heard nothing");
        }
        StandIn twice = new StandIn(code, "company", 0); // right once is enough: a second one is no answer
        twice.types = true;
        twice.typedTwice = true;
        RemotePair pair = phone(twice, true);
        RemotePair.Asked asked = pair.ask(code, PC, COMPANY);
        twice.hand = asked.shown();
        refused(() -> pair.await(asked, () -> twice.seen.size() > 9), RemotePair.NOT_THESE);
        equal("remoteCancel", twice.seen.get(twice.seen.size() - 1).get("kind"));
        for (boolean proved : new boolean[] { false, true }) { // the way back counts for a proven device only
            StandIn no = new StandIn(code, "company", 0);
            no.types = true;
            Map<String, Object> declined = Json.map("ok", true, "status", "declined", "reason", "Not this way.", "again", true);
            if (proved) no.declinedThen = declined; else no.declined = declined;
            RemotePair home = phone(no, true);
            RemotePair.Asked back = home.ask(code, PC, COMPANY);
            no.hand = back.shown();
            try { home.await(back, () -> false); throw new AssertionError("accepted"); }
            catch (IOException error) { check((error instanceof RemotePair.AskAgain) == proved && (proved ? "Not this way." : RemotePair.NOT_ACCEPTED).equals(error.getMessage()), "proved " + proved + ": " + error); }
        }
        StandIn over = new StandIn(code, "company", 0); // a request that ended there is no wrong code
        over.types = true;
        over.declined = Json.map("ok", true, "status", "expired");
        RemotePair late = phone(over, true);
        RemotePair.Asked waiting = late.ask(code, PC, COMPANY);
        refused(() -> late.await(waiting, () -> false), RemotePair.FORGOTTEN); // long before its time: PairWayTest has the sentences at its end
        equal("remoteCancel", over.seen.get(over.seen.size() - 1).get("kind"));
        StandIn eight = new StandIn(code, "company", 0); // eight digits typed there, four shown here
        eight.types = true;
        eight.declined = Json.map("ok", true, "status", "typed", "typed", "x");
        RemotePair four = phone(eight, false);
        RemotePair.Asked shown = four.ask(code, PC, COMPANY);
        refused(() -> four.await(shown, () -> false), "Type only the 4 digits this phone shows.");
        equal("remoteCancel", eight.seen.get(eight.seen.size() - 1).get("kind"));
    }

    /** The other device's name is one line, and shows no digits that look like a code; the digits on the screen are the request's own. */
    private static void plainNames() throws Exception {
        String code = Crypto.companyId(COMPANY);
        StandIn pc = new StandIn(code, "company", 0);
        pc.types = true;
        pc.info.put("name", "PC\n4821 1234");
        RemotePair.Asked asked = phone(pc, false).ask(code, PC, COMPANY);
        equal("PC 4821 1234", asked.pcName);
        equal("PC •••• ••••", asked.name());
        equal(pc.code, CodeWords.spaced(asked.shown()).replace(" ", ""));
        StandIn blank = new StandIn(code, "company", 0);
        blank.info.put("name", "48\u316421\u316412\u316434"); // the same row as in the desktop's device-label.test.ts
        equal("••••••••", phone(blank, false).ask(code, PC, COMPANY).name());
        StandIn none = new StandIn(code, "company", 0);
        none.info.put("name", "\n\u202e");
        equal("Device", phone(none, false).ask(code, PC, COMPANY).pcName);
    }

    /** After nine typed digits no sentence of the other device before its proof; with the company's key one short line of it, digits as dots. */
    private static void ownSentences() throws Exception {
        String code = Crypto.companyId(COMPANY), says = "Wrong code.\nType 4821 on Tower." + repeat('x', 300);
        for (Object types : new Object[] { true, null }) {
            equal(RemotePair.NOT_ACCEPTED, why(code, types, true, Json.map("ok", true, "status", "declined", "reason", says)));
            equal(RemotePair.REFUSED, why(code, types, true, error("forbidden", says)));
            equal(RemotePair.REFUSED, why(code, types, true, error(says, says)));
            equal(RemotePair.REFUSED, why(code, types, true, Json.map("ok", false)));
            equal(RemotePair.TOO_MANY, why(code, types, true, error("rate_limited", says)));
            equal("The name you join with may be taken there, or an earlier request of this device still waits. Try another name, wait a minute, or use the QR code.", why(code, types, true, error("conflict", says)));
            equal(RemotePair.NOT_REACHABLE, why(code, types, true, error("unavailable", says)));
            for (Map<String, Object> reply : Arrays.asList(Json.map("ok", true, "status", "declined", "reason", says), error("forbidden", says))) {
                String line = why(code, types, false, reply);
                check(line.startsWith("Wrong code. Type •••• on Tower.x") && line.length() == 200, "one short line, digits as dots: " + line);
            }
            equal("Type •••••••• there", why(code, types, false, Json.map("ok", true, "status", "declined", "reason", "Type 48\u316421\u316412\u316434 there")));
            equal("The other device declined.", why(code, types, false, Json.map("ok", true, "status", "declined", "reason", "\n ")));
            equal("The other device refused the request.", why(code, types, false, Json.map("ok", false)));
        }
        String server = RelayLink.refusal("Type 4821 on Tower");
        check(!server.contains("4821") && !server.contains("Tower"), "the meeting server's code is a code word or nothing: " + server);
        check(RelayLink.refusal("too-large").contains("(too-large)") && !RelayLink.refusal(null).contains("null"), "a code word stays");
    }

    private static Map<String, Object> error(String code, String message) { return Json.map("ok", false, "error", Json.map("code", code, "message", message)); }

    /** What the person reads when `reply` answers the first wait. */
    private static String why(String code, Object types, boolean digitsAlone, Map<String, Object> reply) throws Exception {
        StandIn pc = new StandIn(code, "company", 0);
        pc.types = types;
        pc.declined = reply;
        RemotePair pair = phone(pc, digitsAlone);
        RemotePair.Asked asked = pair.ask(code, PC, COMPANY);
        try { pair.await(asked, () -> false); } catch (IOException error) { return String.valueOf(error.getMessage()); }
        throw new AssertionError("accepted");
    }

    /** Whatever ends the wait on this phone is told to the other device, once; what that device ended itself is not. */
    private static void endsThere() throws Exception {
        String code = Crypto.companyId(COMPANY);
        for (String how : new String[] { "no answer", "expired", "an unknown status", "a wrong proof of the acceptance", "a grant that does not open", "pieces that end", "an error", "declined" }) {
            StandIn pc = new StandIn(code, "company", 0);
            if (how.equals("no answer")) pc.silent = true;
            if (how.equals("expired")) pc.declined = Json.map("ok", true, "status", "expired");
            if (how.equals("an unknown status")) pc.declined = Json.map("ok", true, "status", "later");
            if (how.equals("a wrong proof of the acceptance")) pc.declined = Json.map("ok", true, "status", "accepted", "device", pc.info, "mac", "x", "grant", "x");
            if (how.equals("a grant that does not open")) pc.sealWrong = true;
            if (how.equals("pieces that end")) { pc.partSize = 1_000; pc.partsEnded = true; }
            if (how.equals("an error")) pc.declined = error("forbidden", "No.");
            if (how.equals("declined")) pc.declined = Json.map("ok", true, "status", "declined", "reason", "No.");
            RemotePair pair = phone(pc, false);
            long[] clock = { 0 };
            pair.now = () -> clock[0];
            pair.sleep = (ms) -> clock[0] += ms;
            RemotePair.Asked asked = pair.ask(code, PC, COMPANY);
            try { pair.await(asked, () -> false); throw new AssertionError("accepted: " + how); } catch (IOException expected) { assertions++; }
            pair.cancel(); // Back after it: nothing more to tell
            int told = 0;
            for (Map<String, Object> body : pc.seen) if ("remoteCancel".equals(body.get("kind"))) told++;
            check(told == (how.equals("declined") ? 0 : 1), how + ": told " + told + " times");
        }
    }

    /** 'pending' at once: a rest before the next wait, which Back ends; one that took its time needs none. */
    private static void restsBetween() throws Exception {
        String code = Crypto.companyId(COMPANY);
        equal(3_000L, new RemotePair(new StandIn(code, "company", 0), PHONE_SEED, "dev_phone0000000000001", "P").againPauseMs);
        StandIn quick = new StandIn(code, "company", 0);
        quick.pending = 2;
        RemotePair pair = phone(quick, false);
        pair.againPauseMs = 200;
        RemotePair.Asked asked = pair.ask(code, PC, COMPANY);
        long from = System.nanoTime();
        pair.await(asked, () -> false);
        check(System.nanoTime() - from >= 390_000_000L, "two rests of 200 ms");
        for (boolean back : new boolean[] { true, false }) {
            StandIn pc = new StandIn(code, "company", 0);
            pc.pending = 1;
            RemotePair waits = phone(pc, false);
            waits.againPauseMs = 6_000;
            long[] clock = { 0 };
            if (!back) waits.now = () -> clock[0] += 2_000;
            RemotePair.Asked request = waits.ask(code, PC, COMPANY);
            long start = System.nanoTime();
            if (back) refused(() -> waits.await(request, () -> pc.seen.size() > 2), "Cancelled."); else waits.await(request, () -> false);
            check(System.nanoTime() - start < 3_000_000_000L, back ? "Back does not wait for the rest" : "a slow 'pending' needs no rest");
        }
    }

    /** The accepting PC as runtime/remote/requests.ts answers – every message goes through JSON, as on the wire. */
    static final class StandIn implements RemotePair.Transport {
        final String typed, kind;
        final long user;
        final List<Map<String, Object>> seen = new ArrayList<>();
        final Map<String, Object> info = Json.map("id", "dev_pc0000000001", "name", "Büro-PC", "kind", "pc", "pub", PC, "addresses", new ArrayList<Object>(Collections.singletonList("http://192.168.1.2:47812")));
        byte[] certSeed = COMPANY_SEED;
        boolean sealWrong, takesName, invites, silent, partsEnded, mixParts;
        /** Above 0: the grant comes in pieces of this length; `failParts` requests for the second piece fail first. */
        int partSize, failParts, parts;
        /** So many waits end undecided first. */
        int pending;
        private String sealed;
        String grantFor = PHONE;
        /** The company the main grant is of. */
        byte[] grantSeed = COMPANY_SEED;
        /** In place of the right values, where set: remote1's key, remote2's nonce and signature; and the answer to a wait. */
        String eph1, na2, sig2;
        Map<String, Object> declined;
        /** The code is typed here: remote1's `types`, and all the digits the person typed. */
        Object types;
        volatile String hand;
        /** In place of the right proof ("": none); the accepted answer without one; a proof again and again; the answer after it. */
        String typedMac;
        boolean unasked, typedTwice;
        Map<String, Object> declinedThen;
        private boolean eight;
        String role, code, refuse;
        List<String> people = Arrays.asList("Ana");
        private Map<String, Object> phone;
        private byte[][] eph;
        private byte[] na, t;
        byte[] key;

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
                    if (types != null) reply.put("types", types);
                    if (invites && body.containsKey("invite")) reply.put("invite", true);
                    if (eph1 != null) reply.put("eph", eph1);
                    if ("personal".equals(kind)) { reply.put("user", user); reply.put("person", "Ana"); }
                    else reply.put("people", people);
                    return reply;
                }
                case "remote2": {
                    if (refuse != null) return Json.map("ok", false, "error", Json.map("code", refuse, "message", "Taken."));
                    byte[] nb = Crypto.fromB64url(Json.str(body, "nb"));
                    if (!Crypto.verify(Crypto.fromB64url(Json.str(phone, "pub")), RemotePair.signed("B", t), Crypto.fromB64url(Json.str(body, "sig")))) return Json.map("ok", false, "error", Json.map("code", "forbidden", "message", "B"));
                    code = RemotePair.code(t, na, nb);
                    eight = Json.num(body, "digits", 4) == 8;
                    Map<String, Object> shown = Json.map("ok", true, "na", Crypto.b64url(na), "sig", Crypto.b64url(Crypto.sign(PC_SEED, RemotePair.signed("A", t))));
                    if (na2 != null) shown.put("na", na2);
                    if (sig2 != null) shown.put("sig", sig2);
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
                    if (declined != null) return declined;
                    if (pending-- > 0) return Json.map("ok", true, "status", "pending");
                    if (eight && !unasked && (typedTwice || !Boolean.TRUE.equals(body.get("proved")))) {
                        if (hand == null) return Json.map("ok", true, "status", "pending");
                        Map<String, Object> proof = Json.map("ok", true, "status", "typed");
                        if (!"".equals(typedMac)) proof.put("typed", typedMac != null ? typedMac : RemotePair.mac(key, "remote-typed", "sess1", hand.substring(4)));
                        return proof;
                    }
                    if (declinedThen != null) return declinedThen;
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
                case "remoteInvite": return Json.map("ok", true, "status", "accepted");
                default: return Json.map("ok", true);
            }
        }

        /** As remote/accept.ts grantFor plus the phone part. */
        Map<String, Object> grant() {
            Map<String, Object> row = Json.map("device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel 8", "key", grantFor, "ref", "dev_phone0000000000001", "addedAt", 1, "addedBy", 1),
                    "user", Json.map("n", 2, "kind", "human", "name", "Ana", "role", "member", "ref", "per_ana"), "by", PC, "sig", repeat('s', 86));
            List<Object> devices = new ArrayList<>(Arrays.asList(
                    Json.map("n", 1, "user", 1, "kind", "pc", "name", "Büro-PC", "key", PC, "ref", "dev_pc0000000001", "addedAt", 1, "addresses", Collections.singletonList("http://192.168.1.2:47812")),
                    Json.map("n", 2, "user", 1, "kind", "pc", "name", "Notebook", "key", pub(fill(32, 0x44)), "ref", "dev_pc0000000002", "addedAt", 1),
                    Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel 8", "key", PHONE, "ref", "dev_phone0000000000001", "addedAt", 1),
                    Json.map("n", 4, "user", 1, "kind", "pc", "name", "Old PC", "key", pub(fill(32, 0x55)), "ref", "dev_pc0000000004", "addedAt", 1)));
            return Json.map("v", 1, "company", Json.map("key", Json.map("pub", pub(grantSeed), "pkcs8", "MC4CAQAwBQYDK2VwBCIEIMHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHB", "gen", 1, "madeAt", 1), "name", "Teydra Lab"),
                    "cert", cert(grantSeed, pub(grantSeed), 3, 2, grantFor), "row", row, "me", Json.map("user", 2, "device", 3),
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
