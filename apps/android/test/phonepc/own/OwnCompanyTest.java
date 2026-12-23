package com.teydralab.autark.android.phonepc;

import com.teydralab.autark.android.ConnectionAddress;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PhoneConnection;
import com.teydralab.autark.android.relay.Proofs;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * This phone's place in its own company: what it asks with, and that the runtime's answer becomes the pairing a Company ID gives.
 * Run by apps/android/test.ps1; the real runtime that answers is apps/desktop test/unit/remote.
 */
public final class OwnCompanyTest {
    private static final String SECRET = "the-company-private-key";
    private static int checks;

    public static void main(String[] args) throws Exception {
        asks();
        answered();
        whichPc();
        refused();
        System.out.println("OwnCompanyTest: " + checks + " checks passed");
    }

    private static void asks() {
        OwnCompany first = new OwnCompany(null, null, "Pixel \"9\"", null);
        Map<String, Object> phone = map(Json.object(first.asks()).get("phone"));
        check(first.asks().startsWith("{\"phone\":{"), "one line with the phone");
        check(first.asks().indexOf('\n') < 0, "on one line");
        check(first.device.equals(phone.get("id")) && "Pixel \"9\"".equals(phone.get("name")), "its id and its name");
        check(pub(first.seed).equals(phone.get("pub")), "its public key");
        check(!first.asks().contains(first.seed), "never the private one");
        check(phone.size() == 3, "and nothing else");
        check("m1".equals(map(Json.object(new OwnCompany(null, null, "x", "m1").asks()).get("phone")).get("mark")), "its device mark, where Android names one");
        check(!first.seed.equals(new OwnCompany(null, null, "x", null).seed), "another phone has another key");
        check(new OwnCompany(first.seed, first.device, "Pixel \"9\"", null).asks().equals(first.asks()), "asked again it is the same phone");
    }

    private static void answered() throws Exception {
        OwnCompany phone = new OwnCompany(null, "dev_mine", "Pixel", null);
        String here = pub(null);
        OwnCompany.Seat seat = phone.answer(line(grant(phone, "dev_given", here, here)), null);
        PhoneConnection.Paired paired = seat.paired;
        check("dev_given".equals(paired.deviceId), "the id is the one the company gave");
        check(phone.seed.equals(paired.seed) && ConnectionAddress.DEFAULT_RELAY.equals(paired.relay), "its key and the ordinary meeting server");
        check(paired.company != null && "Ana's company".equals(paired.company.companyName), "with the company");
        check(paired.pcs.size() == 1 && paired.pcs.get(0).publicKey.equals(here), "and its PC");
        check(seat.pc.equals(Crypto.fingerprint(Crypto.fromB64url(here))), "which is the one on this phone");
    }

    private static void whichPc() throws Exception {
        OwnCompany phone = new OwnCompany(null, null, "Pixel", null);
        String office = pub(null), here = pub(null);
        String print = Crypto.fingerprint(Crypto.fromB64url(here));
        check(phone.answer(line(grant(phone, "dev_1", here, office, here)), null).pc.equals(print), "of two PCs the one that took the phone in");
        check(phone.answer(line(grant(phone, "dev_1", office, office, here)), print).pc.equals(print), "known from before counts more");
        check(phone.answer(line(grant(phone, "dev_1", "somebody", here)), null).pc.equals(print), "an only PC is the one");
        refusedWith(phone, line(grant(phone, "dev_1", "somebody", office, here)), OwnCompany.UNREADABLE);
    }

    private static void refused() {
        OwnCompany phone = new OwnCompany(null, null, "Pixel", null), other = new OwnCompany(null, null, "Other", null);
        refusedWith(phone, "{\"grant\":null,\"why\":\"This company is full.\"}", "This company is full.");
        refusedWith(phone, "{\"grant\":null}", OwnCompany.UNREADABLE);
        refusedWith(phone, "{\"grant\":{}}", OwnCompany.UNREADABLE);
        String here = pub(null), good = line(grant(phone, "dev_1", here, here));
        refusedWith(phone, good.substring(0, good.length() - 4), OwnCompany.UNREADABLE);
        refusedWith(other, good, OwnCompany.UNREADABLE); // another phone's place
        refusedWith(phone, line(grant(phone, null, here, here)), OwnCompany.UNREADABLE);
        refusedWith(phone, line(grant(phone, "dev_1", here)), OwnCompany.UNREADABLE);
    }

    private static void refusedWith(OwnCompany phone, String line, String words) {
        try {
            phone.answer(line, null);
        } catch (IOException e) {
            check(words.equals(e.getMessage()), "says: " + words);
            for (Throwable t = e; t != null; t = t.getCause()) check(!String.valueOf(t).contains(SECRET), "and not the company's key");
            return;
        }
        throw new AssertionError("taken although: " + words);
    }

    private static String line(Map<String, Object> grant) { return Json.write(Json.map("grant", grant)); }

    /** What linkPhone answers (apps/desktop src/runtime/remote/service.ts); `by`: the PC that signed the phone's row. */
    private static Map<String, Object> grant(OwnCompany phone, String deviceId, String by, String... pcs) {
        byte[] companySeed = Crypto.newSeed();
        String company = Crypto.b64url(Crypto.ed25519Public(companySeed)), key = pub(phone.seed);
        String said = Proofs.certText(company, 3, 2, key);
        List<Object> devices = new ArrayList<>();
        for (int i = 0; i < pcs.length; i++) devices.add(Json.map("n", i + 1, "user", 2, "kind", "pc", "name", "PC " + i, "key", pcs[i], "ref", "dev_pc" + i, "addedAt", 1));
        return Json.map("company", Json.map("key", Json.map("pub", company, "pkcs8", SECRET), "name", "Ana's company"),
            "cert", Json.map("company", company, "device", 3, "user", 2, "key", key, "sig", Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(said)))),
            "row", Json.map("user", Json.map("name", "Ana"), "device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel", "key", key, "ref", deviceId, "addedAt", 1), "by", by, "sig", "y"),
            "me", Json.map("user", 2, "device", 3), "devices", devices, "phone", Json.map("deviceId", deviceId));
    }

    /** The public key of `seed`, or of a new device. */
    private static String pub(String seed) { return Crypto.b64url(Crypto.ed25519Public(seed == null ? Crypto.newSeed() : Crypto.fromB64url(seed))); }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) { return (Map<String, Object>) value; }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError(what);
    }
}
