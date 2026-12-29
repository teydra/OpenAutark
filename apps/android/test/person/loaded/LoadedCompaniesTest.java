// A company that another of the person's devices gave is stored only for the key and the place that this phone asked for.
// Run with python3 apps/android/test/person/loaded/run.py --java <java> --javac <javac> --libs <BouncyCastle's jar> from the repository root.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Proofs;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

public final class LoadedCompaniesTest {
    private static final String REF = "dev_aaaaaaaaaaaa", OTHER = "dev_bbbbbbbbbbbb";

    public static void main(String[] args) {
        byte[] company = Crypto.random(32), seed = Crypto.random(32);

        check(stored(company, seed, REF, grant(company, pub(seed), OTHER)) == null, "a grant for another place than the asked one is refused");
        check(CompanyOffers.got == null, "and nothing of it is kept");
        check(stored(company, seed, REF, grant(company, pub(Crypto.random(32)), REF)) == null, "one for another key too");
        check(stored(Crypto.random(32), seed, REF, grant(company, pub(seed), REF)) == null, "and one of another company");
        check(CompanyOffers.got == null, "nothing of them is kept");

        check("c-1".equals(stored(company, seed, REF, grant(company, pub(seed), REF))), "the one that was asked for is stored");
        check(CompanyOffers.got != null && REF.equals(CompanyOffers.got.deviceId), "at its place");
        LoadedCompanies shelf = new LoadedCompanies();
        check(shelf.currentUser(null) == 3, "a cold start takes the active company owner");
        check(shelf.count(null, 3) == 1 && shelf.count(null, 0) == 0, "My ID sees only its user's count");
        System.out.println("LoadedCompaniesTest: 9 checks");
    }

    /** What the asker hears, once. */
    private static String stored(byte[] company, byte[] seed, String ref, Map<String, Object> grant) {
        List<String> heard = new ArrayList<>();
        new LoadedCompanies().store(null, 3, grant, pub(company), seed, ref, heard::add);
        check(heard.size() == 1, "one answer");
        return heard.get(0);
    }

    private static Map<String, Object> grant(byte[] company, String phone, String ref) {
        String key = pub(company);
        Map<String, Object> cert = Json.map("company", key, "device", 3, "user", 2, "key", phone, "sig", Crypto.b64url(Crypto.sign(company, Crypto.utf8(Proofs.certText(key, 3, 2, phone)))));
        Map<String, Object> row = Json.map("user", Json.map("name", "Ana"), "device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel", "key", phone, "ref", ref, "addedAt", 1), "by", "x", "sig", "y");
        return Json.object(Json.write(Json.map("company", Json.map("key", Json.map("pub", key, "pkcs8", "secret"), "name", "Second Lab"), "cert", cert, "row", row, "me", Json.map("user", 2, "device", 3),
            "devices", Arrays.asList(Json.map("n", 1, "user", 2, "kind", "pc", "name", "PC", "key", pub(Crypto.random(32)), "ref", "dev_pc", "addedAt", 1)), "phone", Json.map("deviceId", ref))));
    }

    private static String pub(byte[] seed) { return Crypto.b64url(Crypto.ed25519Public(seed)); }

    private static void check(boolean holds, String what) { if (!holds) throw new AssertionError(what); }
}
