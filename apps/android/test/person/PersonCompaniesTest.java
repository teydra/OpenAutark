// Owns: executable checks that what LocalUsers says of a new pairing is what the saved list (Companies) then does with it, for every mix of
// two saved companies, whole or not, and one more. It stands in the app's package, as only that one sees the saved list, and so uses what the
// app will use.
package com.teydralab.autark.android;

import com.teydralab.autark.android.person.Disk;
import com.teydralab.autark.android.person.HeldLink;
import com.teydralab.autark.android.person.HeldLinks;
import com.teydralab.autark.android.person.LocalUser;
import com.teydralab.autark.android.person.LocalUsers;
import com.teydralab.autark.android.person.Rows;
import com.teydralab.autark.android.person.UsersNow;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Membership;
import com.teydralab.autark.android.relay.PhoneConnection;
import com.teydralab.autark.android.relay.Proofs;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

public final class PersonCompaniesTest {
    private static int assertions;

    /** One pairing of a kind: which PCs it has and which company, null when it knows none. */
    private static final class Kind {
        final PhoneConnection.Paired paired;
        final String phone;
        final String company;
        final PhoneConnection.Paired extra;
        Kind(int n, byte[] seed, byte[] companySeed, List<PhoneConnection.Pc> pcs) {
            phone = Crypto.b64url(Crypto.ed25519Public(seed));
            Membership member = companySeed == null ? null : Membership.of(grant(companySeed, phone), phone);
            check((member == null) == (companySeed == null), "the test company holds");
            extra = new PhoneConnection.Paired("wss://relay.test", Crypto.b64url(seed), "dev_" + n, pcs, member);
            paired = new PhoneConnection.Paired(extra.relay, extra.seed, extra.deviceId, pcs, member, pcs.get(0).fingerprint);
            company = member == null ? null : member.companyPub;
        }
    }

    /** How a saved row can be: whole, without its key, without its company, or from before PCs had keys. */
    private enum State { WHOLE, NO_KEY, NO_COMPANY, OLD }

    private static final State[][] WORN = {
        {State.NO_KEY, State.WHOLE}, {State.WHOLE, State.NO_KEY}, {State.NO_COMPANY, State.WHOLE}, {State.WHOLE, State.NO_COMPANY}, {State.OLD, State.NO_KEY}};

    public static void main(String[] args) {
        PhoneConnection.Pc a = pc("PC A"), b = pc("PC B"), c = pc("PC C");
        List<List<PhoneConnection.Pc>> pcs = Arrays.asList(Arrays.asList(a), Arrays.asList(b), Arrays.asList(a, b), Arrays.asList(c));
        List<byte[]> companies = Arrays.asList(null, Crypto.random(32), Crypto.random(32));
        List<List<Kind>> kinds = new ArrayList<>(); // three of each, as every pairing has a key of its own
        for (int turn = 0; turn < 3; turn++) {
            List<Kind> each = new ArrayList<>();
            for (List<PhoneConnection.Pc> some : pcs) for (byte[] company : companies) each.add(new Kind(100 * turn + each.size(), Crypto.random(32), company, some));
            kinds.add(each);
        }
        Map<String, Integer> met = new TreeMap<>();
        int worn = 0;
        for (Kind first : kinds.get(0)) for (Kind second : kinds.get(1)) for (Kind next : kinds.get(2)) {
            mix(first, second, next, new State[] {State.WHOLE, State.WHOLE}, met);
            mix(first, second, next, WORN[worn++ % WORN.length], met);
        }
        for (String wanted : Arrays.asList("AGAIN c1", "AGAIN c2", "BLOCKED", "NEW")) check(met.getOrDefault(wanted, 0) > 20, wanted + " is among them: " + met);
        oneCompanyTwice(a, b, c, met);
        for (int end = 0; end < 4; end++) severalOfOnePairing(a, b, c, end);
        System.out.println("person beside the saved companies: " + assertions + " checks " + met);
    }

    private static void mix(Kind first, Kind second, Kind next, State[] states, Map<String, Integer> met) {
        CompaniesTest.MapStore store = new CompaniesTest.MapStore();
        Companies saved = open(store);
        saved.add(first.paired);
        saved.add(second.paired);
        wear(store, states);
        HeldLinks held = held(store);
        int count = open(store).size();
        equal(count, held.links.size() + held.unclear.size(), "every saved row is told of");
        check(states[0] == State.NO_KEY || states[1] == State.NO_KEY || held.unclear.isEmpty(), "each with a key can be told from the other");

        // What the saved list does with it.
        CompaniesTest.MapStore later = copy(store);
        Companies after = open(later);
        String place = after.add(next.paired);
        boolean isNew = after.size() == count + 1;
        // An extra has no answering PC. Even a new company cannot come along if a legacy row names any of its PCs.
        boolean canComeAlong = isNew;
        for (Map<String, Object> row : list(store)) if (row.get("company") == null)
            for (Map<String, Object> pc : maps(row.get("pcs"))) for (PhoneConnection.Pc named : next.extra.pcs)
                if (named.fingerprint.equals(Json.str(pc, "fingerprint"))) canComeAlong = false;
        equal(canComeAlong, open(copy(store)).add(next.extra, true) != null, "an extra must be new and distinct from legacy rows");
        HeldLinks now = held(later);

        // All that can be told apart is hers: it is the same answer, but for a place that cannot.
        LocalUsers users = Rows.users(new MapDisk());
        LocalUser ana = users.begin("Ana", null, held.links, held);
        boolean blocked = held.unclear.contains(place);
        said(blocked ? "BLOCKED" : isNew ? "NEW" : "AGAIN " + place, users.look().fit(next.company, next.paired.answered, ana, held), "all are hers", met);

        // Saved without a word it is nobody's, and the other one is still hers. Expected before, it is hers as well.
        equal(Collections.singletonList(place), rows(users.look().unassigned(now)), "only the new one is not assigned");
        equal(now.links.size() - 1, users.look().links(ana, now).size(), "all others stay hers");
        users.expect(next.phone, next.company, next.paired.answered, ana, held);
        users.settle(now);
        equal(blocked ? Collections.singletonList(place) : Collections.emptyList(), rows(users.look().unassigned(now)), "expected before, nobody has to be asked");

        // Only the first is hers: no pairing for her takes the place of the other, whether it is nobody's or his.
        users = Rows.users(new MapDisk());
        List<HeldLink> hers = new ArrayList<>(), his = new ArrayList<>();
        for (HeldLink link : held.links) (link.row.equals("c1") ? hers : his).add(link);
        ana = users.begin("Ana", null, hers, held);
        String own = isNew ? "NEW" : place.equals("c1") && !blocked ? "AGAIN c1" : "BLOCKED";
        said(own, users.look().fit(next.company, next.paired.answered, ana, held), "the first is hers, the other nobody's", met);
        LocalUser ben = users.create("Ben", null);
        users.confirm(his, ben, held);
        said(isCompany(store, his, next.company) ? "BLOCKED" : own, users.look().fit(next.company, next.paired.answered, ana, held), "the other is his", met);
        String other = isNew ? "NEW" : place.equals("c1") || blocked ? "BLOCKED" : "AGAIN " + place;
        said(isCompany(store, hers, next.company) ? "BLOCKED" : other, users.look().fit(next.company, next.paired.answered, ben, held), "and so for him", met);
    }

    /** The second was saved before its company was known; on re-enrolment it turns out to be the first one's company, so that has two rows. */
    private static void oneCompanyTwice(PhoneConnection.Pc a, PhoneConnection.Pc b, PhoneConnection.Pc c, Map<String, Integer> met) {
        CompaniesTest.MapStore store = new CompaniesTest.MapStore();
        byte[] company = Crypto.random(32);
        Companies saved = open(store);
        saved.add(new Kind(1, Crypto.random(32), company, Arrays.asList(a)).paired);
        byte[] second = Crypto.random(32);
        saved.add(new Kind(2, second, null, Arrays.asList(b)).paired);
        saved.setCompany("c2", new Kind(2, second, company, Arrays.asList(b)).paired);
        HeldLinks held = held(store);
        equal(Arrays.asList("c1", "c2"), rows(held.links), "one company in two rows, and both can be told apart");
        LocalUsers users = Rows.users(new MapDisk());
        LocalUser ana = users.begin("Ana", null, held.links, held);
        Kind next = new Kind(4, Crypto.random(32), company, Arrays.asList(c));
        said("AGAIN " + open(store).add(next.paired), users.look().fit(next.company, next.paired.answered, ana, held), "on another PC it takes the place the saved list gives it", met);
        equal(2, open(store).size(), "and none comes beside them");
    }

    private static void said(String wanted, UsersNow.Fit fit, String what, Map<String, Integer> met) {
        equal(wanted, fit.place == null ? fit.is.name() : fit.is + " " + fit.place.row, what);
        met.merge(wanted, 1, Integer::sum);
    }

    /** Whether one of `links` is of this company. */
    private static boolean isCompany(CompaniesTest.MapStore store, List<HeldLink> links, String company) {
        for (Map<String, Object> row : list(store)) {
            Membership is = Membership.read(row.get("company"), Json.str(row, "companyKey"));
            if (is != null && is.companyPub.equals(company) && rows(links).contains(Json.str(row, "id"))) return true;
        }
        return false;
    }

    /**
     * A second user's pairing that brings two companies with one key, saved the way the app does it: what comes along first, then the pairing
     * itself, and both on the disk at once. The app ends after step `end`: expected, one added, both saved, settled.
     */
    private static void severalOfOnePairing(PhoneConnection.Pc a, PhoneConnection.Pc b, PhoneConnection.Pc c, int end) {
        CompaniesTest.MapStore store = new CompaniesTest.MapStore();
        MapDisk disk = new MapDisk();
        byte[] hers = Crypto.random(32);
        open(store).add(new Kind(1, Crypto.random(32), hers, Arrays.asList(c)).paired);
        HeldLinks held = held(store);
        LocalUsers users = Rows.users(disk);
        LocalUser ana = users.begin("Ana", null, held.links, held), ben = users.create("Ben", null);
        pair(store, users, ben, a, b, c, hers, end);

        String at = "ended after step " + end;
        users = Rows.users(disk); // the next start
        HeldLinks now = held(store);
        users.settle(now);
        equal(end < 2 ? 1 : 3, now.links.size(), at + ": saved are none of them or both, and all can be told apart");
        equal(Arrays.asList("c1"), rows(users.look().links(ana, now)), at + ": she has what she had");
        equal(end < 2 ? Collections.emptyList() : Arrays.asList("c2", "c3"), rows(users.look().links(ben, now)), at + ": he has what was saved");
        equal(Collections.emptyList(), users.look().unassigned(now), at + ": nobody has to be asked");
        if (end >= 2) return;
        pair(store, users, ben, a, b, c, hers, 3);
        equal(Arrays.asList("c2", "c3"), rows(users.look().links(ben, held(store))), at + ": paired once more he has both");
    }

    private static void pair(CompaniesTest.MapStore store, LocalUsers users, LocalUser user, PhoneConnection.Pc a, PhoneConnection.Pc b, PhoneConnection.Pc c, byte[] hers, int end) {
        byte[] seed = Crypto.random(32);
        Kind itself = new Kind(2, seed, Crypto.random(32), Arrays.asList(a)), along = new Kind(3, seed, Crypto.random(32), Arrays.asList(b));
        Kind taken = new Kind(4, seed, hers, Arrays.asList(c));
        Companies saved = open(store);
        HeldLinks held = held(store);
        equal("NEW", users.expect(itself.phone, itself.company, itself.paired.answered, user, held).toString(), "it comes beside hers");
        equal("NEW", users.expect(along.phone, along.company, null, user, held).toString(), "another company may come along");
        equal("BLOCKED", users.expect(taken.phone, taken.company, null, user, held).toString(), "her company does not");
        equal(null, saved.add(taken.extra, true), "and the saved list does not take it along either");
        if (end >= 1) check(saved.add(along.extra, true) != null, "one comes along");
        if (end >= 2) saved.add(itself.paired);
        if (end >= 3) users.settle(held(store));
    }

    // ------------------------------------------------------------------ the saved list in plain values

    /** Every row of it, as the app hands it over: a company only where the saved list itself knows one. */
    private static HeldLinks held(CompaniesTest.MapStore store) {
        List<HeldLinks.Saved> all = new ArrayList<>();
        for (Map<String, Object> row : list(store)) {
            List<String> pcs = new ArrayList<>();
            for (Map<String, Object> pc : maps(row.get("pcs"))) pcs.add(Json.str(pc, "fingerprint"));
            String seed = Json.str(row, "seed");
            boolean reads = seed != null && !seed.isEmpty();
            String key = reads ? Crypto.b64url(Crypto.ed25519Public(Crypto.fromB64url(seed))) : null;
            HeldLinks.Saved one = new HeldLinks.Saved(Json.str(row, "id"), (int) Json.num(row, "port", 0), Json.str(row, "deviceId"), key, pcs);
            Membership company = Membership.read(row.get("company"), Json.str(row, "companyKey"));
            all.add(company == null ? one : one.in(company.companyPub, Json.str(company.cert, "key")));
        }
        return new HeldLinks(all);
    }

    private static void wear(CompaniesTest.MapStore store, State[] states) {
        List<Map<String, Object>> list = list(store);
        for (int i = 0; i < list.size(); i++) {
            Map<String, Object> row = list.get(i);
            if (states[i] == State.NO_KEY) row.put("seed", "");
            if (states[i] == State.NO_COMPANY) row.remove("company");
            if (states[i] == State.OLD) for (Map<String, Object> pc : maps(row.get("pcs"))) pc.put("publicKey", "");
        }
        store.put("list", Json.write(list));
    }

    private static List<Map<String, Object>> list(CompaniesTest.MapStore store) { return maps(Json.parse(store.get("list"))); }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> maps(Object value) {
        List<Map<String, Object>> maps = new ArrayList<>();
        for (Object one : (List<?>) value) maps.add((Map<String, Object>) one);
        return maps;
    }

    private static List<String> rows(List<HeldLink> links) {
        List<String> rows = new ArrayList<>();
        for (HeldLink link : links) rows.add(link.row);
        return rows;
    }

    private static Companies open(CompaniesTest.MapStore store) { return new Companies(store, new CompaniesTest.MapStore()); }

    private static CompaniesTest.MapStore copy(CompaniesTest.MapStore store) {
        CompaniesTest.MapStore other = new CompaniesTest.MapStore();
        other.values.putAll(store.values);
        return other;
    }

    /** A disk that always works. */
    private static final class MapDisk implements Disk {
        private final Map<String, byte[]> files = new HashMap<>();
        @Override public byte[] read(String name) { return files.get(name); }
        @Override public void write(String name, byte[] bytes) { files.put(name, bytes); }
        @Override public void move(String from, String to) { files.put(to, files.remove(from)); }
        @Override public void delete(String name) { files.remove(name); }
        @Override public void append(String name, byte[] bytes) { throw new UnsupportedOperationException(name); }
        @Override public Disk within(String name) { throw new UnsupportedOperationException(name); }
    }

    private static Map<String, Object> grant(byte[] companySeed, String phone) {
        String company = Crypto.b64url(Crypto.ed25519Public(companySeed));
        Map<String, Object> cert = Json.map("company", company, "device", 3, "user", 2, "key", phone, "sig", Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(Proofs.certText(company, 3, 2, phone)))));
        Map<String, Object> row = Json.map("user", Json.map("name", "Ana"), "device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel", "key", phone, "ref", "dev_p", "addedAt", 1), "by", "x", "sig", "y");
        return Json.object(Json.write(Json.map("company", Json.map("key", Json.map("pub", company, "pkcs8", "made up"), "name", "Aster"), "cert", cert, "row", row, "me", Json.map("user", 2, "device", 3))));
    }

    private static PhoneConnection.Pc pc(String name) {
        byte[] key = Crypto.random(32);
        return new PhoneConnection.Pc(Crypto.fingerprint(key), Crypto.b64url(key), name, "dev_" + name.replace(" ", ""));
    }

    private static void equal(Object wanted, Object got, String what) { check(wanted == null ? got == null : wanted.equals(got), what + ": wanted " + wanted + ", got " + got); }

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }
}
