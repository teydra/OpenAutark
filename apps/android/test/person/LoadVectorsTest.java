package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;

/**
 * The ask to load a company against the desktop's vectors (apps/desktop/test/link-vectors/person-load-v1.json): with the same keys and
 * words this phone writes the PC's own bytes. One byte else, and no PC would take the ask.
 */
public final class LoadVectorsTest {
    public static void main(String[] args) throws Exception {
        Map<String, Object> file = Json.object(new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/link-vectors", "person-load-v1.json")), StandardCharsets.UTF_8));
        Map<String, Object> keys = map(file.get("keys"));
        byte[] person = seed(keys, "person"), device = seed(keys, "device");
        for (String name : List.of("company", "holder", "person", "device")) equal(map(keys.get(name)).get("pub"), Crypto.b64url(Crypto.ed25519Public(seed(keys, name))), "the key of " + name);

        int phones = 0;
        for (Object one : (List<?>) file.get("loads")) {
            Map<String, Object> load = map(one), body = map(load.get("body"));
            equal(load.get("text"), Load.text(str(body, "company"), str(body, "holder"), str(body, "person"), str(body, "device"), str(body, "kind"), str(body, "n"), str(body, "id")), "the text of " + load.get("name"));
            equal(file.get("byDevice"), Load.tieText("device", str(body, "company"), str(body, "person"), str(body, "device"), str(body, "ref")), "the device's half");
            equal(file.get("byPerson"), Load.tieText("person", str(body, "company"), str(body, "person"), str(body, "device"), str(body, "ref")), "the person's half");
            if (!Load.KIND.equals(body.get("kind"))) continue;
            phones++;
            equal(body, Load.ask(str(body, "company"), str(body, "holder"), str(body, "person"), device, str(body, "ref"), str(body, "n"), str(body, "id"), str(body, "name"),
                data -> Crypto.b64url(Crypto.sign(person, data))), "the whole ask");
        }
        equal(1, phones, "the phone's example is there");

        equal("Pocket Phone", Load.name("  Pocket\n\tPhone "), "one plain line");
        equal(60, Load.name("x".repeat(90)).length(), "no longer than a PC takes");
        equal("Phone", Load.name(" \n "), "never empty");
        check(Load.name(null).equals("Phone"), "a phone without a name has one here");
        System.out.println("LoadVectorsTest: " + People.assertions + " assertions");
    }

    private static byte[] seed(Map<String, Object> keys, String name) {
        String hex = str(map(keys.get(name)), "seed");
        byte[] seed = new byte[hex.length() / 2];
        for (int i = 0; i < seed.length; i++) seed[i] = (byte) Integer.parseInt(hex.substring(2 * i, 2 * i + 2), 16);
        return seed;
    }

    private static String str(Map<String, Object> map, String key) { return Json.str(map, key); }
    @SuppressWarnings("unchecked") private static Map<String, Object> map(Object value) { return (Map<String, Object>) value; }
}
