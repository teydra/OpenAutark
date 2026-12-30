// Owns: executable checks of the kept wishes "All my devices" (LeaveWishes, 2.1.118) beside the real company list (Companies)
// and the real Forget (ForgetJournal), on stores that can fail and be opened anew as after a killed process: the wish is on
// the disk before the company goes, the company's row, name and key are gone from everything the app shows, the wish waits
// for weeks with its own time, a process that ends in between finishes the deletion at the next start, a pairing with the
// same company withdraws it, the company never comes along with another, and what ends a wish wipes its keys. And which
// company of the list a leave named on the link on screen means (Companies.leftBy), and which companies stand behind. And the
// second kind, "Delete from this phone" (23.12.2026): told later with its old key, never in the way of the company's return.
// Never: a phone, a connection (LeaveTellerTest) or the activity's wiring (LeaveTest).
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Membership;
import com.teydralab.autark.android.relay.PhoneConnection;
import com.teydralab.autark.android.relay.Proofs;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class LeaveWishesTest {
    private static final long DAY = 24 * 3_600_000L, THEN = 1_790_000_000_000L;
    private static int checks;

    public static void main(String[] args) {
        kept();
        killedBetween();
        diskFull();
        joinedAgain();
        neverBackByItself();
        ends();
        thisPhoneAlone();
        oneKey();
        named();
        System.out.println("LeaveWishesTest: " + checks + " checks passed");
    }

    /** No PC answers: the wish is kept, the company is gone from the list and everything that reads it, and three weeks later it is as it was. */
    private static void kept() {
        Phone phone = new Phone();
        String a = phone.rows().add(phone.a);
        check(wishes(phone).due().isEmpty() && wishes(phone).unfinished().isEmpty(), "nothing waits without a wish");
        check(wishes(phone).keep(a, phone.rows().current(), THEN), "the wish is on the disk");
        String saved = phone.disk.get(LeaveWishes.KEY);
        check(saved.contains(phone.a.seed) && !saved.contains("pkcs8-secret"), "with the key that reaches a PC, without the company's private key");
        check(wishes(phone).due().isEmpty() && wishes(phone).unfinished().size() == 1, "while the company still stands on the list no try starts beside its own connection");
        check(forget(phone, a), "the Forget of this phone runs to its end");
        Companies rows = phone.rows();
        check(rows.size() == 0 && rows.current() == null && rows.currentId() == null && rows.ports().isEmpty() && rows.users().isEmpty() && rows.nameOf(a) == null, "the only company: the phone has none, so the app shows its start");
        check(rows.listJson(null).equals("[]") && rows.deviceIdsExcept("x").isEmpty() && !phone.disk.get("list").contains(phone.a.seed), "no list, notice, share or call can name it");
        List<LeaveWishes.Wish> due = wishes(phone).due();
        check(due.size() == 1 && wishes(phone).unfinished().isEmpty(), "the wish waits for a PC");
        LeaveWishes.Wish wish = due.get(0);
        wishes(phone).tidy(THEN + 21 * DAY);
        check(wishes(phone).open(a, THEN) && wish.at == THEN && wish.paired.seed.equals(phone.a.seed) && wish.paired.deviceId.equals("dev_a") && wish.paired.relay.equals(phone.a.relay)
                && wish.paired.pcs.get(0).fingerprint.equals(phone.a.pcs.get(0).fingerprint) && wish.paired.company.companyPub.equals(phone.a.company.companyPub)
                && Json.write(wish.paired.company.cert).equals(Json.write(phone.a.company.cert)), "three weeks later: the same pairing, the time of the wish");
        wishes(phone).drop(a);
        check(phone.disk.get(LeaveWishes.KEY) == null && !wishes(phone).open(a, THEN), "a PC took it: the pairing is wiped");
    }

    /** The process ends at each point between the person's yes and the end of the deletion: the next start still deletes. */
    private static void killedBetween() {
        Phone phone = new Phone();
        String a = phone.rows().add(phone.a), b = phone.rows().add(phone.b);
        check(wishes(phone).keep(a, phone.a, THEN), "kept");
        // killed while a PC was looked for: the company still stands here, nothing is owed by the journal
        check(phone.owed().leftover() == null && phone.rows().size() == 2, "nothing went yet");
        List<LeaveWishes.Wish> unfinished = wishes(phone).unfinished();
        check(unfinished.size() == 1 && unfinished.get(0).id.equals(a) && !unfinished.get(0).told, "the next start finds it and deletes it, as no PC took it");
        // killed after a PC's yes: no PC is asked again
        wishes(phone).told(a);
        check(wishes(phone).isTold(a) && wishes(phone).unfinished().get(0).told && wishes(phone).due().isEmpty(), "with a PC's yes only the deletion is owed");
        check(!wishes(phone).open(a, THEN), "and no try goes on");
        // killed after the journal, before the row went
        ForgetJournal owed = phone.owed();
        check(owed.begin(a, "http://127.0.0.1:47920", "dev_a") && a.equals(phone.owed().leftover()), "the journal owes the rest");
        check(phone.rows().removeNow(a), "the row goes");
        wishes(phone).tidy(THEN + 1_000);
        check(wishes(phone).all().isEmpty() && phone.disk.get(LeaveWishes.KEY) == null, "told and gone: nothing is left of it");
        check(b.equals(phone.rows().currentId()) && phone.rows().size() == 1, "the other company stays");
    }

    private static void diskFull() {
        Phone phone = new Phone();
        String a = phone.rows().add(phone.a);
        phone.fails = true;
        check(!wishes(phone).keep(a, phone.a, THEN), "a wish the disk did not take is no promise: the caller deletes nothing");
        phone.fails = false;
        check(phone.disk.get(LeaveWishes.KEY) == null && phone.rows().size() == 1, "and nothing of it stays");
        check(wishes(phone).keep(a, null, THEN) && phone.disk.get(LeaveWishes.KEY) == null, "a record without keys has nobody to tell: it only goes from this phone");
    }

    /** The person pairs this phone with the same company again: they changed their mind. */
    private static void joinedAgain() {
        for (boolean known : new boolean[] { true, false }) {
            Phone phone = new Phone();
            PhoneConnection.Paired first = known ? phone.a : bare(phone.a), again = new PhoneConnection.Paired(phone.a.relay, Crypto.b64url(Crypto.newSeed()), "dev_new", phone.a.pcs, known ? phone.a.company : null, known ? null : phone.a.pcs.get(0).fingerprint);
            String a = phone.rows().add(first), b = phone.rows().add(phone.b);
            wishes(phone).keep(a, first, THEN);
            wishes(phone).keep(b, phone.b, THEN);
            phone.rows().removeNow(a);
            phone.rows().removeNow(b);
            check(wishes(phone).due().size() == 2, "two wishes wait");
            String back = phone.rows().add(again);
            check(!back.equals(a), "the company comes back under a new id");
            List<LeaveWishes.Wish> due = wishes(phone).due();
            check(due.size() == 1 && due.get(0).id.equals(b) && wishes(phone).unfinished().isEmpty(), "its wish is withdrawn and its old key gone; the other company's stays (" + (known ? "by the company's key" : "by the PC that answered") + ")");
            check(phone.rows().size() == 1 && phone.rows().current().seed.equals(again.seed), "it stays, with its new key");

            // a pairing with the other company that only names this one's PC: the wish stays
            Phone two = new Phone();
            PhoneConnection.Paired gone = known ? two.a : bare(two.a);
            String left = two.rows().add(gone);
            wishes(two).keep(left, gone, THEN);
            two.rows().removeNow(left);
            two.rows().add(new PhoneConnection.Paired(two.b.relay, two.b.seed, "dev_b", Arrays.asList(two.b.pcs.get(0), two.a.pcs.get(0)), two.b.company, two.b.pcs.get(0).fingerprint));
            check(wishes(two).due().size() == 1 && two.rows().size() == 1, "a PC that is only named withdraws no wish");
        }
    }

    /** What a PC gives along with another company (a pairing's extras) never brings it back while the wish is kept. */
    private static void neverBackByItself() {
        Phone phone = new Phone();
        String a = phone.rows().add(phone.a);
        phone.rows().add(phone.b);
        wishes(phone).keep(a, phone.a, THEN);
        Companies rows = phone.rows();
        check(!rows.addLater(phone.a) && wishes(phone).all().size() == 1, "not while it is being deleted");
        rows.removeNow(a);
        phone.disk.remove("forgotten"); // even where the list forgot that it was forgotten
        rows = phone.rows();
        check(!rows.addLater(phone.a) && rows.add(phone.a, true) == null && rows.size() == 1, "not later either");
        check(wishes(phone).due().size() == 1, "the wish stays");
        check(phone.rows().known() != null && !phone.rows().known().contains("null"), "the question for more companies is asked as before");
    }

    /** What ends a wish without a PC's yes: three times turned away by a PC that is online, or a year without any. */
    private static void ends() {
        Phone phone = new Phone();
        String a = phone.rows().add(phone.a);
        wishes(phone).keep(a, phone.a, THEN);
        phone.rows().removeNow(a);
        long now = THEN;
        List<String> pc = Arrays.asList(phone.a.pcs.get(0).fingerprint);
        for (int i = 0; i < 10; i++) wishes(phone).turnedAway(a, pc, now + i * 60_000L);
        check(wishes(phone).due().size() == 1, "a PC that quits at that moment looks the same: ten times within an hour count as once");
        wishes(phone).turnedAway(a, pc, now += LeaveWishes.AWAY_GAP_MS);
        check(wishes(phone).due().size() == 1, "twice: it stays");
        wishes(phone).turnedAway(a, pc, now + LeaveWishes.AWAY_GAP_MS);
        check(phone.disk.get(LeaveWishes.KEY) == null, "three times, hours apart: the PCs removed this phone, the pairing is wiped");

        // two PCs: one that turns the phone away may just not know it yet, or be a PC that left; the other still takes the wish
        PhoneConnection.Pc one = phone.a.pcs.get(0), other = phone.b.pcs.get(0);
        wishes(phone).keep(a, phone.a.withPcs(Arrays.asList(one, other)), THEN);
        for (int i = 1; i <= 10; i++) wishes(phone).turnedAway(a, Arrays.asList(one.fingerprint), THEN + i * LeaveWishes.AWAY_GAP_MS);
        check(wishes(phone).due().size() == 1, "one PC's refusals never end a wish another PC can still take");
        for (int i = 11; i <= 13; i++) wishes(phone).turnedAway(a, Arrays.asList(other.fingerprint), THEN + i * LeaveWishes.AWAY_GAP_MS);
        check(phone.disk.get(LeaveWishes.KEY) == null, "every PC turned it away: over");
        wishes(phone).keep(a, phone.a, THEN);
        phone.disk.put(LeaveWishes.KEY, phone.disk.get(LeaveWishes.KEY).replaceFirst("\\{", "{\"away\":2,\"awayAt\":1,"));
        wishes(phone).turnedAway(a, pc, THEN);
        check(wishes(phone).due().size() == 1, "a count from before each PC had its own starts again");
        wishes(phone).keep(a, phone.a, THEN);
        wishes(phone).tidy(THEN + LeaveWishes.KEEP_MS);
        check(wishes(phone).due().size() == 1, "a year is waited");
        wishes(phone).tidy(THEN + LeaveWishes.KEEP_MS + 1);
        check(wishes(phone).all().isEmpty(), "then nobody will come any more");
        phone.disk.put(LeaveWishes.KEY, "not json");
        check(wishes(phone).all().isEmpty() && wishes(phone).keep(a, phone.a, THEN), "a broken entry harms nothing");
    }

    /** "Delete from this phone": the goodbye of this phone alone is kept and told later, and the company can come back at any time. */
    private static void thisPhoneAlone() {
        Phone phone = new Phone();
        String a = phone.rows().add(phone.a), b = phone.rows().add(phone.b);
        check(wishes(phone).keepAlone(a, phone.a, THEN, "Teydra", "data:image/png;base64,AA", "Stani", 0) && wishes(phone).alone(a), "kept");
        check(wishes(phone).unfinished().size() == 1 && wishes(phone).again(0).isEmpty(), "until its deletion ran, the next start finishes it and nothing is offered");
        check(forget(phone, a), "it goes from the phone, with no PC");
        LeaveWishes.Wish due = wishes(phone).due().get(0);
        check(due.id.equals(a) && due.alone && due.at == THEN && due.paired.seed.equals(phone.a.seed), "a PC hears it later");
        Map<String, Object> gone = wishes(phone).gone(a);
        check(Json.write(gone).equals(Json.write(Proofs.gone(phone.a, THEN))) && "dev_a".equals(gone.get("ref")), "it names this phone's entry, its key and the time, signed: " + gone.keySet());
        LeaveWishes.Wish offered = wishes(phone).again(0).get(0);
        check("Teydra".equals(offered.name) && "Stani".equals(offered.person) && offered.icon.endsWith("AA"), "what it is offered with again");
        check(!wishes(phone).leaves(phone.a), "nothing keeps it away: a tap or a pairing brings it back");

        // back before a PC heard the goodbye: it still goes out, for the old entry only
        PhoneConnection.Paired again = new PhoneConnection.Paired(phone.a.relay, Crypto.b64url(Crypto.newSeed()), "dev_new", phone.a.pcs, phone.a.company);
        String back = phone.rows().add(again);
        check(wishes(phone).again(0).isEmpty() && wishes(phone).due().size() == 1, "it is not offered while it is here, and the old entry's goodbye still waits");
        check(Json.write(wishes(phone).gone(a)).equals(Json.write(gone)) && wishes(phone).unfinished().isEmpty() && wishes(phone).gone(back) == null, "a late goodbye names the old entry and key, never the new one");
        wishes(phone).told(a);
        wishes(phone).tidy(THEN + 1);
        check(phone.disk.get(LeaveWishes.KEY) == null && phone.rows().size() == 2 && phone.rows().current().seed.equals(again.seed), "told: it is over, the company stays");

        // told while it is away: only the way back stays, for a year
        wishes(phone).keepAlone(b, phone.b, THEN, null, null, null, 0);
        forget(phone, b);
        wishes(phone).told(b);
        wishes(phone).tidy(THEN + LeaveWishes.KEEP_MS);
        check(wishes(phone).due().isEmpty() && wishes(phone).again(0).size() == 1 && wishes(phone).guests(phone.b).isEmpty(), "no PC is told again; it can come back");
        phone.rows().add(phone.b);
        check(phone.disk.get(LeaveWishes.KEY) == null, "back: nothing of it is left");
        String c = phone.rows().currentId();
        wishes(phone).keepAlone(c, phone.b, THEN, null, null, null, 0);
        forget(phone, c);
        wishes(phone).told(c);
        wishes(phone).tidy(THEN + LeaveWishes.KEEP_MS + 1);
        check(wishes(phone).all().isEmpty(), "after a year it is no longer offered");

        // left on all devices later: that wins, and is not offered
        String d = phone.rows().add(phone.b);
        wishes(phone).keepAlone(d, phone.b, THEN, null, null, null, 0);
        forget(phone, d);
        String e = phone.rows().add(phone.b);
        wishes(phone).keep(e, phone.b, THEN + 5);
        check(wishes(phone).all().size() == 1 && !wishes(phone).alone(e) && wishes(phone).gone(e) == null, "one wish: the leave");
        forget(phone, e);
        check(wishes(phone).again(0).isEmpty() && wishes(phone).leaves(phone.b), "removed from the company: no way back by itself");

        // a wish an older app kept has none of the new fields
        Phone old = new Phone();
        wishes(old).keep("c1", old.a, THEN);
        check(!old.disk.get(LeaveWishes.KEY).contains("alone"), "its row is what it always was");
        check(wishes(old).due().size() == 1 && !wishes(old).due().get(0).alone, "read as a leave on all devices");
        wishes(old).keepAlone("c2", bare(old.b), THEN, null, null, null, 0);
        old.rows();
        check(wishes(old).gone("c2") == null && wishes(old).again(0).isEmpty(), "a pairing that knows no company key signs no goodbye and offers no way back");
    }

    /** A second company a PC let this phone into has the same device key: the connection on screen lets the wish through its link. */
    private static void oneKey() {
        Phone phone = new Phone();
        PhoneConnection.Paired twin = new PhoneConnection.Paired(phone.b.relay, phone.a.seed, "dev_b", phone.b.pcs, phone.b.company);
        String a = phone.rows().add(phone.a);
        phone.rows().addLater(twin);
        wishes(phone).keep(a, phone.a, THEN);
        phone.rows().removeNow(a);
        check(LeaveWishes.oneKey(phone.a, twin) && !LeaveWishes.oneKey(phone.a, phone.b), "the same key at the same meeting server");
        check(wishes(phone).guests(twin).size() == 1 && wishes(phone).guests(twin).get(0).fingerprint.equals(phone.a.pcs.get(0).fingerprint) && wishes(phone).guests(phone.b).isEmpty(), "its PCs are named to the connection on screen, to no other");
        check(wishes(phone).due().size() == 1, "the wish waits though its key still serves another company");
    }

    /** A PC of the company on screen names a leave of another one with the same device key: only its own proof deletes it. */
    private static void named() {
        Phone phone = new Phone();
        byte[] signer = Crypto.newSeed(), stranger = Crypto.newSeed();
        PhoneConnection.Pc pc = new PhoneConnection.Pc(Crypto.fingerprint(Crypto.ed25519Public(signer)), Crypto.b64url(Crypto.ed25519Public(signer)), "PC", "dev_pc");
        PhoneConnection.Paired twin = new PhoneConnection.Paired(phone.b.relay, phone.a.seed, "dev_b", Arrays.asList(pc), phone.b.company);
        String a = phone.rows().add(phone.a);
        check(phone.rows().behind().isEmpty(), "one company: none behind");
        phone.rows().addLater(twin);
        Map<String, PhoneConnection.Paired> behind = phone.rows().behind();
        check(a.equals(phone.rows().currentId()) && behind.size() == 1 && !behind.containsKey(a), "the one on screen is not behind");
        String b = behind.keySet().iterator().next(), key = Crypto.b64url(Crypto.ed25519Public(Crypto.fromB64url(twin.seed)));
        Map<String, Object> leave = leave(signer, twin.company.companyPub, key);
        check(b.equals(phone.rows().leftBy(leave)), "signed by a PC of that company for this phone's key: that company");
        check(phone.rows().leftBy(leave(stranger, twin.company.companyPub, key)) == null, "signed by any other: it stays, and nothing is said");
        check(phone.rows().leftBy(leave(signer, twin.company.companyPub, Crypto.b64url(Crypto.random(32)))) == null, "for another phone: the same");
        check(phone.rows().leftBy(leave(signer, phone.a.company.companyPub, key)) == null, "under the name of the company on screen, whose PC did not sign it: the same");
        check("".equals(phone.rows().leftBy(leave(signer, Crypto.b64url(Crypto.random(32)), key))), "a company that is not on this phone: the PC may forget the leave");
        wishes(phone).keep(b, twin, THEN);
        phone.rows().removeNow(b);
        check("".equals(phone.rows().leftBy(leave)) && wishes(phone).due().size() == 1, "gone already, its wish still waits");
        wishes(phone).carried(leave(stranger, twin.company.companyPub, key));
        check(wishes(phone).due().size() == 1, "a leave that does not prove itself ends no wish");
        wishes(phone).carried(leave);
        check(phone.disk.get(LeaveWishes.KEY) == null, "a PC carries the leave: the wish is over and its key gone");
        Phone old = new Phone(); // a pairing from before companies had names of their own
        String bare = old.rows().add(new PhoneConnection.Paired(twin.relay, twin.seed, "dev_b", Arrays.asList(pc), null));
        check(bare.equals(old.rows().leftBy(leave)) && old.rows().leftBy(leave(stranger, twin.company.companyPub, key)) == null, "an old pairing: its PC's signature counts, without it nothing is said");
    }

    private static Map<String, Object> leave(byte[] signer, String company, String key) {
        String by = Crypto.b64url(Crypto.ed25519Public(signer));
        return Json.map("company", company, "user", "per_ana0000000", "keys", Arrays.asList((Object) key), "at", THEN, "by", by,
                "sig", Crypto.b64url(Crypto.sign(signer, Crypto.utf8("wf-left-v1|per_ana0000000|" + key + "|" + THEN + "|" + by))));
    }

    // ------------------------------------------------------------------ helpers

    /** The Forget as forgetNative runs it on the disk: journal, row, end. */
    private static boolean forget(Phone phone, String id) {
        ForgetJournal owed = phone.owed();
        return owed.begin(id, "http://127.0.0.1:47920", "dev_a") && phone.rows().removeNow(id) && owed.endedWhen(true, true, id, "http://127.0.0.1:47920", true, true);
    }

    private static LeaveWishes wishes(Phone phone) { return new LeaveWishes(phone.store); }

    /** One phone's disk; every reader opens it anew, as after a killed process. */
    private static final class Phone {
        final Map<String, String> disk = new HashMap<>(), journal = new HashMap<>();
        boolean fails;
        final Companies.Store store = store(disk);
        final PhoneConnection.Paired a = pairedWith("dev_a"), b = pairedWith("dev_b");

        Companies rows() { return new Companies(store, store(new HashMap<>())); }

        ForgetJournal owed() { return new ForgetJournal(store(journal)); }

        private Companies.Store store(Map<String, String> values) {
            return new Companies.Store() {
                @Override public String get(String key) { return values.get(key); }
                @Override public void put(String key, String value) { if (value == null) values.remove(key); else values.put(key, value); }
                @Override public boolean putNow(Map<String, String> changes) {
                    changes.forEach(this::put); // Android changes the memory first, then says whether the disk took it
                    return !fails;
                }
            };
        }
    }

    private static PhoneConnection.Paired bare(PhoneConnection.Paired of) { return new PhoneConnection.Paired(of.relay, of.seed, of.deviceId, of.pcs, null); }

    private static PhoneConnection.Paired pairedWith(String device) {
        byte[] seed = Crypto.newSeed(), companySeed = Crypto.newSeed(), pc = Crypto.random(32);
        String phone = Crypto.b64url(Crypto.ed25519Public(seed)), company = Crypto.b64url(Crypto.ed25519Public(companySeed));
        Map<String, Object> cert = Json.map("company", company, "device", 3, "user", 2, "key", phone, "sig", Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(Proofs.certText(company, 3, 2, phone)))));
        Map<String, Object> row = Json.map("user", Json.map("name", "Ana"), "device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel", "key", phone, "ref", device, "addedAt", 1), "by", "x", "sig", "y");
        Membership member = Membership.of(Json.object(Json.write(Json.map("company", Json.map("key", Json.map("pub", company, "pkcs8", "pkcs8-secret"), "name", "Teydra Lab"),
                "cert", cert, "row", row, "me", Json.map("user", 2, "device", 3)))), phone);
        return new PhoneConnection.Paired("wss://relay.test", Crypto.b64url(seed), device, Arrays.asList(new PhoneConnection.Pc(Crypto.fingerprint(pc), Crypto.b64url(pc), "PC", "dev_pc")), member);
    }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError("check " + checks + " failed: " + what);
    }
}
