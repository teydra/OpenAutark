// Owns: executable checks of the phone's company list (B-084) with a map as the store – the 0.3.x 'pairing' move to c1
// on port 47920, one never-reused port per company, which record a pairing replaces (its company
// key's; one from before the keys by the PC that answered), cards, remove and the page list
// without keys; identity-sync P5: the company record (certificate, row, private key next to the seed), the
// same-company replace and a re-enrolment's update. Never: claims SharedPreferences or WebView behaviour.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Membership;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class CompaniesTest {
    private static int assertions;

    static final class MapStore implements Companies.Store {
        final Map<String, String> values = new HashMap<>();
        @Override public String get(String key) { return values.get(key); }
        @Override public void put(String key, String value) { if (value == null) values.remove(key); else values.put(key, value); }
    }

    public static void main(String[] args) {
        PhoneConnection.Pc a = pc("PC A"), b = pc("PC B"), c = pc("PC C");

        // 0.3.x: one 'pairing' record becomes c1 on the old port; gate and askedNotifications stay where they were.
        MapStore old = new MapStore(), store = new MapStore();
        PhoneConnection.Paired first = new PhoneConnection.Paired("wss://relay.test", "seed1", "dev_1", Arrays.asList(a));
        old.put("relay", first.relay); old.put("seed", first.seed); old.put("deviceId", first.deviceId); old.put("token", "tok1"); // 0.3.x kept a token
        old.put("pcs", first.pcsJson()); old.put("gate", "g"); old.put("askedNotifications", "true");
        Companies companies = new Companies(store, old);
        equal("c1", companies.currentId());
        equal(47920, companies.port());
        equal("seed1", companies.current().seed);
        equal(a.fingerprint, companies.current().pcs.get(0).fingerprint);
        check(old.get("seed") == null && old.get("pcs") == null && old.get("token") == null);
        check(!store.get("list").contains("tok1"), "identity-sync P8: no token is kept (the link names the phone)");
        equal("g", old.get("gate"));
        equal("true", old.get("askedNotifications"));

        // A reload reads the same list and does not migrate twice.
        old.put("seed", "stale");
        companies = new Companies(store, old);
        equal("seed1", companies.current().seed);
        equal(1, companies.size());

        // 0.3.x before B-078: a single PC by fingerprint.
        MapStore older = new MapStore();
        older.put("seed", "s0"); older.put("pcFingerprint", a.fingerprint); older.put("pcPublicKey", a.publicKey); older.put("pcName", "Old PC");
        Companies legacy = new Companies(new MapStore(), older);
        equal("Old PC", legacy.current().pcs.get(0).name);
        check(older.get("pcFingerprint") == null);

        // A second company: own id and the next port; it becomes current.
        String second = companies.add(new PhoneConnection.Paired("wss://relay.test", "seed2", "dev_2", Arrays.asList(b)));
        equal("c2", second);
        equal(47921, companies.port());
        equal(2, companies.size());

        // Pairing again, answered by a PC that c1 has: replaces c1's keys and keeps its id, port, name and logo; whose name and
        // picture the card had is not kept: another person may have paired it.
        check(companies.setCurrent("c1"));
        companies.setCard("Teydra Lab", "data:image/jpeg;base64,AAAA", " Sam ", "data:image/png;base64,BBBB");
        companies.setCurrent("c2");
        String again = companies.add(new PhoneConnection.Paired("wss://relay.test", "seed1b", "dev_1b", Arrays.asList(c, a), null, a.fingerprint));
        equal("c1", again);
        equal(2, companies.size());
        equal(47920, companies.port());
        equal("seed1b", companies.current().seed);
        check(companies.listJson(null).contains("\"name\":\"Teydra Lab\""));

        check(!store.get("list").contains("Sam") && !store.get("list").contains("data:image/jpeg;base64,AAAA"), "the person before is not in the record any more");
        check(companies.listJson(null).contains("\"logo\":\"data:image/png;base64,BBBB\""));

        // Cards: name is trimmed and capped; a picture over 16 KB or not data:image is dropped.
        companies.setCard("  Long  ", "https://evil.test/x.png", null, "https://evil.test/y.png");
        check(!companies.listJson(null).contains("evil.test"));
        companies.setCard("Big", "data:image/png;base64," + repeat('A', Companies.AVATAR_LIMIT), null, null);
        check(!companies.listJson(null).contains("data:image/png"));
        companies.setCard(repeat('n', 100), null, null, null);
        check(companies.listJson(null).contains("\"name\":\"" + repeat('n', 80) + "\""));

        // PCs grow for the company whose connection reported them; empty lists change nothing.
        companies.setPcs("c2", Arrays.asList(b, pc("PC D")));
        companies.setCurrent("c2");
        equal(2, companies.current().pcs.size());
        companies.setPcs("c2", new ArrayList<>());
        equal(2, companies.current().pcs.size());
        check(!companies.setCurrent("c9"));
        equal("c2", companies.currentId());

        // The page list: current ticked, the PC name only on the current one, never a seed or key; unnamed → first PC's name.
        String list = companies.listJson("Büro-PC");
        @SuppressWarnings("unchecked") List<Object> rows = (List<Object>) Json.parse(list);
        equal(2, rows.size());
        Map<?, ?> row2 = (Map<?, ?>) rows.get(1);
        equal("c2", row2.get("id"));
        equal(Boolean.TRUE, row2.get("current"));
        equal("Büro-PC", row2.get("pc"));
        equal("PC B", row2.get("name"));
        check(((Map<?, ?>) rows.get(0)).get("pc") == null);
        check(!list.contains("seed") && !list.contains("tok") && !list.contains("dev_"));

        // Remove: the first remaining one becomes current; a removed port is never handed out again.
        equal("c1", companies.remove("c2"));
        String third = companies.add(new PhoneConnection.Paired("wss://relay.test", "seed3", "dev_3", Arrays.asList(pc("PC E"))));
        equal("c3", third);
        equal(47922, companies.port());
        companies = new Companies(store, old);
        equal("c3", companies.currentId());
        equal(47922, companies.port());
        companies.remove("c3");
        equal("c1", companies.remove("missing"));
        equal(null, companies.remove("c1"));
        check(companies.current() == null);
        equal(47920, companies.port());

        // A fresh phone starts at c1 on 47920.
        Companies fresh = new Companies(new MapStore(), new MapStore());
        check(fresh.current() == null);
        equal("c1", fresh.add(new PhoneConnection.Paired("wss://relay.test", "s", "d", Arrays.asList(a))));
        equal(47920, fresh.port());

        // identity-sync P8: a record stored with its token (before P8) loses it at the next save
        MapStore kept = new MapStore();
        kept.put("list", "[{\"id\":\"c1\",\"port\":47920,\"relay\":\"wss://relay.test\",\"seed\":\"s\",\"deviceId\":\"d\",\"token\":\"tok-old\",\"pcs\":"
                + new PhoneConnection.Paired("wss://relay.test", "s", "d", Arrays.asList(a)).pcsJson() + "}]");
        kept.put("current", "c1");
        Companies keeping = new Companies(kept, new MapStore());
        keeping.setCard("Kept", null, null, null);
        check(keeping.current() != null && "d".equals(keeping.current().deviceId) && !kept.get("list").contains("tok-old"), "an old record's token goes at the next save");
        membership();
        whichRecord();
        System.out.println(assertions + " company list assertions passed.");
    }

    /** identity-sync P5: what the grant gives is kept – the private key next to the seed, the rest under "company" – read back,
     *  named in the page's list without any key; a re-enrolment fills an old record; the same company paired again replaces it. */
    private static void membership() {
        byte[] companySeed = Crypto.random(32), phoneSeed = Crypto.random(32);
        String company = Crypto.b64url(Crypto.ed25519Public(companySeed)), phone = Crypto.b64url(Crypto.ed25519Public(phoneSeed));
        Membership member = Membership.of(grant(companySeed, company, phone), phone);
        check(member != null);
        PhoneConnection.Pc a = pc("PC A"), b = pc("PC B");
        MapStore store = new MapStore();
        Companies companies = new Companies(store, new MapStore());
        String seed = Crypto.b64url(phoneSeed);
        equal("c1", companies.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_p", Arrays.asList(a), member)));
        String saved = store.get("list");
        check(saved.contains("\"companyKey\":\"pkcs8-secret\"") && saved.indexOf("pkcs8-secret") == saved.lastIndexOf("pkcs8-secret"), "the private key is kept once, next to the seed");
        check(companies.listJson(null).contains("\"name\":\"Teydra Lab\"") && !companies.listJson(null).contains("pkcs8") && !companies.listJson(null).contains("cert"), "the list names the company, never a key");
        PhoneConnection.Paired back = new Companies(store, new MapStore()).current();
        check(back.company != null && back.company.companyId.equals(Crypto.companyId(company)) && back.company.user == 2 && "pkcs8-secret".equals(back.company.privateKey), "it reads back");
        // the same company paired again (another PC only): replaces c1
        equal("c1", companies.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_p2", Arrays.asList(b), member)));
        equal(1, companies.size());
        equal(Arrays.asList("Ana"), companies.users());
        check(companies.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_replacement", Arrays.asList(a), member), true) == null, "an extra grant cannot replace a stored company");
        byte[] otherSeed = Crypto.random(32);
        Membership other = Membership.of(grant(otherSeed, Crypto.b64url(Crypto.ed25519Public(otherSeed)), phone), phone);
        equal("c2", companies.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_other", Arrays.asList(a), other), true));
        companies.add(back.withPcs(Arrays.asList(b)));
        Companies both = new Companies(store, new MapStore());
        equal(2, both.size());
        equal(Arrays.asList("Ana"), both.users()); // one account in two companies
        equal("c1", both.currentId());
        both.setCard("Teydra Lab", null, "Ana Berger", null); // renamed since the pairing: the next join offers today's name
        equal(Arrays.asList("Ana Berger", "Ana"), both.users()); // c2 has had no page yet: its pairing's name
        // a phone paired before: a re-enrolment fills its record and its pins
        Companies old = new Companies(new MapStore(), new MapStore());
        String id = old.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_p", Arrays.asList(a)));
        check(old.current().company == null);
        old.setCompany(id, new PhoneConnection.Paired("wss://relay.test", "another seed", "dev_p", Arrays.asList(b), member));
        check(old.current().company == null, "another seed's pairing never lands in this record");
        old.setCompany(id, new PhoneConnection.Paired("wss://relay.test", seed, "dev_p", Arrays.asList(a, b), member));
        check(old.current().company != null && old.current().pcs.size() == 2 && "dev_p".equals(old.current().deviceId), "the record has its company and pins, its id unchanged");
        later(seed, phone, company, member);
        held(seed, phone, company, member);
        agentScreen(seed, phone, company, member);
    }

    /** On an agents' screen only the company it is for is here; what the person chose stays, and is back with their own screen. */
    private static void agentScreen(String seed, String phone, String company, Membership member) {
        equal("b2988384a4b8baf9", Companies.signOf("pub-of-a-company")); // the same example as in second-screen.test.ts
        equal(null, Companies.signIn(null));
        equal(null, Companies.signIn("Built-in Screen"));
        equal(null, Companies.signIn("AutarkX"));
        equal("", Companies.signIn("Autark"));
        equal("abc", Companies.signIn("Autark abc"));
        byte[] secondSeed = Crypto.random(32);
        String second = Crypto.b64url(Crypto.ed25519Public(secondSeed));
        MapStore store = new MapStore();
        Companies companies = new Companies(store, new MapStore());
        companies.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_p", Arrays.asList(pc("PC A")), member));
        companies.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_x", Arrays.asList(pc("PC B")), Membership.of(grant(secondSeed, second, phone), phone)));
        check(companies.setCurrent("c1") && companies.shows("c1") && companies.shows("c2"), "the person's own screen has every company");
        String chosen = store.get("current");
        companies.screen(Companies.signOf(second));
        equal("c2", companies.currentId());
        equal("dev_x", companies.current().deviceId);
        equal(47921, companies.port());
        List<?> rows = (List<?>) Json.parse(companies.listJson("PC B"));
        equal(1, rows.size());
        equal("c2", ((Map<?, ?>) rows.get(0)).get("id"));
        equal(Boolean.TRUE, ((Map<?, ?>) rows.get(0)).get("current"));
        check(!companies.setCurrent("c1") && !companies.shows("c1") && companies.shows("c2"), "no way to another company there");
        check(companies.setCurrent("c2"), "its own company is there already");
        companies.setCard("Second", null, null, null); // the page's card is the shown company's
        equal("Second", companies.nameOf("c2"));
        check(!"Second".equals(companies.nameOf("c1")), "the other one's card stays");
        equal("c1", companies.chosen());
        equal(chosen, store.get("current"));
        for (String unknown : new String[] { "", "0000000000000000" }) {
            companies.screen(unknown);
            check(companies.current() == null && companies.currentId() == null && "[]".equals(companies.listJson(null)) && !companies.shows("c1") && !companies.shows(null), "a screen of no company this phone knows shows none");
        }
        companies.screen(null);
        equal("c1", companies.currentId());
        equal(2, ((List<?>) Json.parse(companies.listJson(null))).size());
        equal("c1", new Companies(store, new MapStore()).currentId());
    }

    /** Which stored record a pairing is of: the company's key decides; only a record without one goes by the PC that answered. */
    private static void whichRecord() {
        byte[] phoneSeed = Crypto.random(32), oneSeed = Crypto.random(32), twoSeed = Crypto.random(32), threeSeed = Crypto.random(32);
        String seed = Crypto.b64url(phoneSeed), phone = Crypto.b64url(Crypto.ed25519Public(phoneSeed));
        Membership one = member(oneSeed, phone), two = member(twoSeed, phone), three = member(threeSeed, phone);
        PhoneConnection.Pc a = pc("PC A"), b = pc("PC B"), c = pc("PC C");

        // both companies name PC B: the key says which record it is, not the last record with that PC
        Companies companies = new Companies(new MapStore(), new MapStore());
        equal("c1", companies.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_one", Arrays.asList(a, b), one, a.fingerprint)));
        equal("c2", companies.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_two", Arrays.asList(b), two, b.fingerprint)));
        equal("c1", companies.add(new PhoneConnection.Paired("wss://relay.test", "seed one again", "dev_one2", Arrays.asList(b), one, b.fingerprint)));
        equal(2, companies.size());
        companies.setCurrent("c2");
        check("dev_two".equals(companies.current().deviceId) && two.companyPub.equals(companies.current().company.companyPub), "the other company's record is as it was");

        // a third company that names their PCs, and is answered by one of them, replaces neither
        equal("c3", companies.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_three", Arrays.asList(a, b), three, a.fingerprint)));
        equal(3, companies.size());
        companies.setCurrent("c1");
        check("dev_one2".equals(companies.current().deviceId) && one.companyPub.equals(companies.current().company.companyPub), "another company key never replaces a record");

        // a record from before the keys: a PC the grant only names does not make it that company
        Companies old = new Companies(new MapStore(), new MapStore());
        equal("c1", old.add(new PhoneConnection.Paired("wss://relay.test", "old seed", "dev_old", Arrays.asList(a))));
        equal("c2", old.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_two", Arrays.asList(b, a), two, b.fingerprint)));
        old.setCurrent("c1");
        check("old seed".equals(old.current().seed) && old.current().company == null, "the old record is as it was");
        // the PC of that record answered and proved its key: the same company, which has its key from now on
        equal("c1", old.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_one", Arrays.asList(c, a), one, a.fingerprint)));
        check(old.size() == 2 && one.companyPub.equals(old.current().company.companyPub), "the PC that answered stands in it");
        equal("c3", old.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_three", Arrays.asList(a), three, a.fingerprint)));
        equal(3, old.size());

        // what comes along with another company stands beside no record that may be the same company
        Companies beside = new Companies(new MapStore(), new MapStore());
        beside.add(new PhoneConnection.Paired("wss://relay.test", "old seed", "dev_old", Arrays.asList(a)));
        check(beside.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_one", Arrays.asList(a), one), true) == null && beside.size() == 1, "not beside a record without a key that names its PC");
        equal("c2", beside.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_two", Arrays.asList(b), two), true));
    }

    private static Membership member(byte[] companySeed, String phone) {
        return Membership.of(grant(companySeed, Crypto.b64url(Crypto.ed25519Public(companySeed)), phone), phone);
    }

    /** A company the account got later: it comes in behind the one on screen, once; a forgotten one comes back by a pairing only. */
    private static void later(String seed, String phone, String company, Membership member) {
        byte[] secondSeed = Crypto.random(32);
        String second = Crypto.b64url(Crypto.ed25519Public(secondSeed));
        PhoneConnection.Pc a = pc("PC A"), b = pc("PC B");
        PhoneConnection.Paired extra = new PhoneConnection.Paired("wss://relay.test", seed, "dev_later", Arrays.asList(b), Membership.of(grant(secondSeed, second, phone), phone));
        // an update from old data: a list stored without any of this keeps its record as it is, and asks once its company is known
        MapStore store = new MapStore();
        Companies before = new Companies(store, new MapStore());
        before.add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_p", Arrays.asList(a)));
        check(store.get("forgotten") == null);
        Companies companies = new Companies(store, new MapStore());
        check(companies.known() == null, "a record that does not know its company yet: no question");
        companies.setCompany("c1", new PhoneConnection.Paired("wss://relay.test", seed, "dev_p", Arrays.asList(a), member));
        equal(Arrays.asList(company), companies.known());
        check(companies.addLater(extra) && !companies.addLater(extra), "once");
        equal("c1", companies.currentId());
        companies = new Companies(store, new MapStore());
        equal(2, companies.size());
        equal("c1", companies.currentId());
        equal(47920, companies.port());
        equal(47921, companies.portOf("c2"));
        equal(Arrays.asList(company, second), companies.known());
        check(companies.removeNow("c2"));
        companies = new Companies(store, new MapStore());
        equal(Arrays.asList(company, second), companies.known());
        check(!companies.addLater(extra) && companies.size() == 1, "forgotten here: it does not come back by itself");
        equal("c3", companies.add(extra));
        check(store.get("forgotten") == null, "a pairing brings it back");
        // "This company only": while it is on screen nothing is asked
        Map<String, Object> only = grant(secondSeed, second, phone);
        only.put("alone", true);
        MapStore single = new MapStore();
        new Companies(single, new MapStore()).add(new PhoneConnection.Paired("wss://relay.test", seed, "dev_p", Arrays.asList(b), Membership.of(only, phone)));
        check(new Companies(single, new MapStore()).known() == null, "accepted alone: no question, also after a restart");
    }

    /** What a pairing says this phone holds (task 2.1.163): the companies whose extra grant it would drop, and no other. */
    private static void held(String seed, String phone, String company, Membership member) {
        byte[] secondSeed = Crypto.random(32);
        String second = Crypto.b64url(Crypto.ed25519Public(secondSeed));
        PhoneConnection.Paired first = new PhoneConnection.Paired("wss://relay.test", seed, "dev_p", Arrays.asList(pc("PC A")), member);
        PhoneConnection.Paired extra = new PhoneConnection.Paired("wss://relay.test", seed, "dev_x", Arrays.asList(pc("PC B")), Membership.of(grant(secondSeed, second, phone), phone));
        MapStore store = new MapStore();
        Companies companies = new Companies(store, new MapStore());
        LeaveWishes wishes = new LeaveWishes(store);
        check(HeldCompanies.keys(companies, wishes).isEmpty(), "a new phone holds none");
        MapStore saved = new MapStore();
        Companies users = new Companies(saved, new MapStore());
        equal("c1", users.add(first, false, 4));
        equal("c2", users.add(extra, false, 7));
        users = new Companies(saved, new MapStore());
        equal(4, users.owner("c1"));
        equal(7, users.owner("c2"));
        equal(1, users.countFor(4));
        equal(0, users.countFor(0));
        equal("c1", users.firstFor(4));
        equal("c2", users.firstFor(7));
        check(users.firstFor(0) == null && !users.onPage("c1") && users.onPage("c2"), "only the active user's companies reach the page");
        equal(1, ((List<?>) Json.parse(users.listJson(null))).size());
        check(!users.listJson(null).contains("\"c1\""), "the other user's card stays off this page");
        check(users.setCurrent(users.firstFor(4)) && users.onPage("c1") && !users.onPage("c2"), "native switch changes the visible user");
        check(users.setCurrent("c2"));
        equal(Arrays.asList(), users.users(0));
        equal(Arrays.asList("Ana"), users.users(4));
        check(users.add(first, false, 7) == null, "another user cannot replace a held company");
        equal("c2", users.currentId());
        equal(2, users.size());
        PhoneConnection.Paired third = new PhoneConnection.Paired("wss://relay.test", seed, "dev_y", Arrays.asList(pc("PC C")));
        equal("c3", users.add(third, false, 7));
        equal("c2", users.remove("c3"));
        equal("c2", new Companies(saved, new MapStore()).currentId());
        check(users.removeNow("c2"));
        users = new Companies(saved, new MapStore());
        check(users.currentId() == null && users.current() == null && "[]".equals(users.listJson(null)), "restart waits for a user instead of opening another user's company");
        check(users.firstFor(7) == null && "c1".equals(users.firstFor(4)) && !users.onPage("c1"), "the other user can still choose their company");
        check(users.setCurrent("c1") && users.onPage("c1"));
        check(users.removeNow("c1") && users.current() == null);
        companies.add(first);
        equal("c2", companies.add(extra, true));
        companies.setCurrent("c1");
        equal(Arrays.asList(company, second), HeldCompanies.keys(companies, wishes));
        check(companies.add(extra, true) == null, "a held one's extra grant is dropped");
        // forgotten on this phone: known() still names it, a pairing does not, and its grant brings it back
        check(companies.removeNow("c2"));
        equal(Arrays.asList(company, second), companies.known());
        equal(Arrays.asList(company), HeldCompanies.keys(companies, wishes));
        String back = companies.add(extra, true);
        equal("c3", back);
        equal(Arrays.asList(second, company), HeldCompanies.keys(companies, wishes));
        // the person is leaving it with all devices: off the list, yet its grant would be dropped, so it counts as held
        check(wishes.keep(back, extra, 1000L) && companies.removeNow(back));
        companies.setCurrent("c1");
        equal(Arrays.asList(company, second), HeldCompanies.keys(companies, wishes));
        check(companies.add(extra, true) == null, "a company being left does not come back as an extra");
        // a pairing from before companies had keys cannot be named; the others still are
        companies.add(new PhoneConnection.Paired("wss://relay.test", "old seed", "dev_old", Arrays.asList(pc("PC C"))));
        equal(Arrays.asList(company, second), HeldCompanies.keys(companies, wishes));
    }

    private static Map<String, Object> grant(byte[] companySeed, String company, String phone) {
        String text = com.teydralab.autark.android.relay.Proofs.certText(company, 3, 2, phone);
        Map<String, Object> cert = Json.map("company", company, "device", 3, "user", 2, "key", phone, "sig", Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(text))));
        Map<String, Object> row = Json.map("user", Json.map("name", "Ana"), "device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel", "key", phone, "ref", "dev_p", "addedAt", 1), "by", "x", "sig", "y");
        return Json.object(Json.write(Json.map("company", Json.map("key", Json.map("pub", company, "pkcs8", "pkcs8-secret"), "name", "Teydra Lab"),
                "cert", cert, "row", row, "me", Json.map("user", 2, "device", 3)))); // as it arrives: through JSON
    }

    private static PhoneConnection.Pc pc(String name) {
        byte[] key = Crypto.random(32);
        return new PhoneConnection.Pc(Crypto.fingerprint(key), Crypto.b64url(key), name, "dev_" + name.replace(" ", ""));
    }

    private static String repeat(char c, int n) { char[] out = new char[n]; Arrays.fill(out, c); return new String(out); }

    private static void equal(Object expected, Object actual) {
        assertions++;
        if (expected == null ? actual != null : !expected.equals(actual)) throw new AssertionError("expected " + expected + " but got " + actual);
    }

    private static void check(boolean condition) {
        assertions++;
        if (!condition) throw new AssertionError("check failed");
    }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
