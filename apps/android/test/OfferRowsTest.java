// Owns: executable checks of the page's folded field "Companies" on this phone (OfferRows) over the real company list and the
// real kept wishes: which companies it lists, that no row holds a key's seed, a code or a goodbye, that a tap's pairing joins
// behind the company on screen and only as the company asked for, and what a delete keeps for the way back.
// Never: a connection (relay/OffersTest), Android, or how the page draws a row.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Membership;
import com.teydralab.autark.android.relay.Offers;
import com.teydralab.autark.android.relay.PhoneConnection;
import com.teydralab.autark.android.relay.Proofs;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class OfferRowsTest {
    private static final String PICTURE = "data:image/png;base64,AA";
    private static int checks;

    public static void main(String[] args) {
        rows();
        add();
        owners();
        whoJoins();
        System.out.println("OfferRowsTest: " + checks + " checks passed");
    }

    private static void rows() {
        Companies companies = companies();
        LeaveWishes wishes = new LeaveWishes(store());
        PhoneConnection.Paired here = paired("Here", "Ana"), left = paired("Left", "Ana"), gone = paired("Gone", "Ana");
        String goneId = companies.add(gone);
        companies.setCard("Gone Lab", null, "Anna", PICTURE);
        check(OfferRows.keep(companies, wishes, goneId, 7), "the goodbye is kept");
        check(OfferRows.rows(Collections.emptyList(), companies, wishes, 0).isEmpty(), "a company that is here is not offered");
        companies.remove(goneId);
        companies.add(here);
        wishes.keep("left", left, 8);

        List<Offers.Offer> offers = new ArrayList<>();
        for (PhoneConnection.Paired one : Arrays.asList(here, left)) offers.add(offer(one, "x"));
        offers.add(new Offers.Offer(key(paired("Other", "Ana")), "Other", PICTURE, "Laptop", true, false));
        List<Object> rows = OfferRows.rows(offers, companies, wishes, 0);
        check(rows.size() == 2, "neither one that is here nor one being left on all devices: " + rows);
        check(row(rows, 0).get("name").equals("Other") && row(rows, 0).get("off").equals(true) && row(rows, 0).get("on").equals("Laptop"), "an offline device is named");
        Map<String, Object> again = row(rows, 1);
        check(again.get("key").equals(key(gone)) && again.get("name").equals("Gone Lab") && again.get("icon").equals(PICTURE) && again.get("again").equals(true), "the deleted one, as it looked");
        String all = Json.write(rows);
        check(!all.contains(gone.seed) && !all.contains("sig") && !all.contains("code") && !all.contains("gone\"") && !all.contains(gone.deviceId), "no seed, goodbye, code or entry reaches the page: " + all);
        check(wishes.again(0).get(0).person.equals("Anna"), "the person's name of its page is kept for the way back");

        offers.add(offer(gone, "Gone on a PC"));
        rows = OfferRows.rows(offers, companies, wishes, 0);
        check(rows.size() == 2 && row(rows, 1).get("name").equals("Gone on a PC") && row(rows, 1).get("again") == null, "a PC's offer of the same company wins");
        companies.add(gone);
        check(OfferRows.rows(offers, companies, wishes, 0).size() == 1, "back: not offered");
    }

    private static void add() {
        Companies companies = companies();
        PhoneConnection.Paired shown = paired("Shown", "Ana"), wanted = paired("Wanted", "Ana");
        String front = companies.add(shown);
        check(OfferRows.add(companies, key(shown), Collections.emptyList(), wanted, 0) == null && companies.size() == 1, "another company than the one tapped is not taken");
        PhoneConnection.Paired mixed = new PhoneConnection.Paired(wanted.relay, wanted.seed, wanted.deviceId, shown.pcs, wanted.company);
        check(OfferRows.add(companies, key(wanted), Collections.emptyList(), mixed, 0) == null && companies.current().seed.equals(shown.seed), "one that names a PC of another company cannot take that company's row over");
        String id = OfferRows.add(companies, key(wanted), Collections.emptyList(), wanted, 0);
        check(id != null && companies.size() == 2 && front.equals(companies.currentId()), "added; the company on screen stays");
        check(id.equals(OfferRows.add(companies, key(wanted), Collections.emptyList(), wanted, 0)) && companies.size() == 2, "a second grant changes no list");
        Companies empty = companies();
        check(OfferRows.add(empty, key(wanted), Collections.emptyList(), wanted, 0).equals(empty.currentId()), "on a phone without a company it opens");
    }

    private static void owners() {
        Companies.Store disk = store();
        Companies companies = new Companies(disk, store());
        LeaveWishes wishes = new LeaveWishes(disk);
        PhoneConnection.Paired old = paired("Original", "First"), gone = paired("Private", "Ana");
        String original = companies.add(old);
        check(OfferRows.keep(companies, wishes, original, 1) && !disk.get(LeaveWishes.KEY).contains("owner"), "legacy wish with no owner");
        companies.remove(original);
        String id = companies.add(gone, false, 4);
        companies.setCard("Private Lab", null, "Anna", PICTURE);
        check(OfferRows.keep(companies, wishes, id, 2), "kept for the local owner");
        companies.remove(id);

        companies = new Companies(disk, store());
        wishes = new LeaveWishes(disk);
        check(wishes.again(0).size() == 1 && wishes.again(0).get(0).id.equals(original), "legacy wish belongs only to slot zero");
        check(wishes.again(4).size() == 1 && "Anna".equals(wishes.again(4).get(0).person), "after restart the way back keeps its own person's name");
        check(wishes.again(7).isEmpty() && wishes.due().size() == 2, "another user cannot return; both goodbyes still go out");
        List<Object> rows = OfferRows.rows(Collections.emptyList(), companies, wishes, 4);
        check(rows.size() == 1 && key(gone).equals(row(rows, 0).get("key")), "the page shows only this user's way back");

        String a = companies.add(paired("A", "Ana"), false, 4);
        int origin = companies.owner(a);
        PhoneConnection.Paired b = paired("B", "Ben"), grant = paired("Late", "Ana");
        String front = companies.add(b, false, 7);
        String late = OfferRows.add(companies, key(grant), Collections.emptyList(), grant, origin);
        check(late != null && companies.owner(late) == 4 && front.equals(companies.currentId()), "a late grant for A leaves B on screen");
        check(OfferRows.add(companies, key(b), Collections.emptyList(), b, origin) == null, "a late grant cannot take B's company");
        check(OfferRows.rows(Arrays.asList(offer(grant, "Late")), companies, wishes, 7).isEmpty(), "a company held by another user still blocks that key");
        check("Ana".equals(OfferRows.joins(companies, origin, null)), "a fallback name never comes from the current user instead");
    }

    private static void whoJoins() {
        Companies companies = companies();
        check(OfferRows.joins(companies, 0, null) == null && "Ana".equals(OfferRows.joins(companies, 0, "Ana")), "the name that is known, or none");
        companies.add(paired("One", "Ben"));
        check("Ben".equals(OfferRows.joins(companies, 0, null)) && "Ben".equals(OfferRows.joins(companies, 0, "")) && "Ana".equals(OfferRows.joins(companies, 0, "Ana")), "else the person's name in a company of this phone: a PC accepts nobody without one");
    }

    private static Offers.Offer offer(PhoneConnection.Paired of, String name) { return new Offers.Offer(key(of), name, null, "", false, false); }
    private static String key(PhoneConnection.Paired of) { return of.company.companyPub; }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> row(List<Object> rows, int at) { return (Map<String, Object>) rows.get(at); }

    private static Companies companies() { return new Companies(store(), store()); }

    private static Companies.Store store() {
        Map<String, String> values = new HashMap<>();
        return new Companies.Store() {
            @Override public String get(String key) { return values.get(key); }
            @Override public void put(String key, String value) { if (value == null) values.remove(key); else values.put(key, value); }
            @Override public boolean putNow(Map<String, String> changes) { changes.forEach(this::put); return true; }
        };
    }

    private static PhoneConnection.Paired paired(String name, String person) {
        byte[] seed = Crypto.newSeed(), companySeed = Crypto.newSeed(), pc = Crypto.random(32);
        String phone = Crypto.b64url(Crypto.ed25519Public(seed)), company = Crypto.b64url(Crypto.ed25519Public(companySeed)), device = "dev_" + name;
        Map<String, Object> cert = Json.map("company", company, "device", 3, "user", 2, "key", phone, "sig", Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(Proofs.certText(company, 3, 2, phone)))));
        Map<String, Object> row = Json.map("user", Json.map("name", person), "device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel", "key", phone, "ref", device, "addedAt", 1), "by", "x", "sig", "y");
        Membership member = Membership.of(Json.object(Json.write(Json.map("company", Json.map("key", Json.map("pub", company, "pkcs8", "pkcs8-secret"), "name", name),
                "cert", cert, "row", row, "me", Json.map("user", 2, "device", 3)))), phone);
        return new PhoneConnection.Paired("wss://relay.test", Crypto.b64url(seed), device, Arrays.asList(new PhoneConnection.Pc(Crypto.fingerprint(pc), Crypto.b64url(pc), "PC", "dev_pc")), member);
    }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError("check " + checks + " failed: " + what);
    }
}
