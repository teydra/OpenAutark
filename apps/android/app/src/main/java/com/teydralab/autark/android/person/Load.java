// The signed ask of this phone to one other device of the person: "load this company onto me", as the desktop's
// runtime/person/companies/ask.ts and ties.ts take it, byte for byte (test/link-vectors/person-load-v1.json).
//   ask   autark-load-1 | company | holder | person | device | kind | n | id      signed by the person's key of this phone
//   tie   autark-tie-1 | device or person | company | person | device | ref       signed by the new device key and by the person's key
// `holder` is the one device it is for, `n` the word of the line it goes over, `device` the new key this phone gets in that company, `ref`
// its id there. So an ask counts once, on one line, at one device, and the tie says for good whose device that key is.
// Owns: these texts and their fields. Never: whom to ask, a line, a file, or the private half of a key in what it gives back.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.util.Map;
import java.util.function.Function;

final class Load {
    static final String KIND = "phone";
    private static final int NAME_MAX = 60;

    private Load() {}

    static String text(String company, String holder, String person, String device, String kind, String n, String id) {
        return String.join("\n", "autark-load-1", company, holder, person, device, kind, n, id);
    }

    /** `half`: "device" or "person", whose key signs it. */
    static String tieText(String half, String company, String person, String device, String ref) {
        return String.join("\n", "autark-tie-1", half, company, person, device, ref);
    }

    /** The ask as it goes over the line. `seed`: the new key for this company; `signs`: the person's key of this phone. */
    static Map<String, Object> ask(String company, String holder, String person, byte[] seed, String ref, String n, String id, String name, Function<byte[], String> signs) {
        String device = Crypto.b64url(Crypto.ed25519Public(seed));
        Map<String, Object> tie = Json.map("company", company, "person", person, "device", device, "ref", ref,
            "byDevice", Crypto.b64url(Crypto.sign(seed, Crypto.utf8(tieText("device", company, person, device, ref)))),
            "byPerson", signs.apply(Crypto.utf8(tieText("person", company, person, device, ref))));
        return Json.map("company", company, "holder", holder, "person", person, "device", device, "kind", KIND, "n", n, "id", id,
            "name", name(name), "ref", ref, "tie", tie, "sig", signs.apply(Crypto.utf8(text(company, holder, person, device, KIND, n, id))));
    }

    /** What the company will call this phone: one plain line, never empty. */
    static String name(String given) {
        String plain = given == null ? "" : given.replaceAll("[\\p{Cntrl}\\s]+", " ").trim();
        if (plain.length() > NAME_MAX) plain = plain.substring(0, NAME_MAX).trim();
        return plain.isEmpty() ? "Phone" : plain;
    }
}
