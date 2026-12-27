// Owns: executable checks of whose each saved company on this phone is (LocalUsers, UsersNow, HeldLinks), one rule in each case. The iPhone's
// PersonLocalUsersTests.swift asks the same. The file itself: PersonUsersFileTest; beside the real saved list: PersonCompaniesTest.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.People.pub;
import static com.teydralab.autark.android.person.Rows.device;
import static com.teydralab.autark.android.person.Rows.held;
import static com.teydralab.autark.android.person.Rows.ids;
import static com.teydralab.autark.android.person.Rows.prints;
import static com.teydralab.autark.android.person.Rows.row;
import static com.teydralab.autark.android.person.Rows.why;

import com.teydralab.autark.android.person.UsersError.Why;
import com.teydralab.autark.android.person.UsersNow.Fit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;

public final class PersonLocalUsersTest {
    private static final List<HeldLink> NONE = Collections.emptyList();
    /** Has the name of somebody who is on the phone, and is not. */
    private static final LocalUser STRANGER = new LocalUser("0b6f7a1e-7c1b-4f0e-9a51-0c2f3f0f7f11", "Ana", null);

    private final Phone.TestDisk disk = new Phone.TestDisk();
    private final LocalUsers users = new LocalUsers(disk);

    public static void main(String[] args) {
        new PersonLocalUsersTest().nobodyYet();
        new PersonLocalUsersTest().theFirstUser();
        new PersonLocalUsersTest().aSecondUserIsEmpty();
        new PersonLocalUsersTest().twoWithOneName();
        new PersonLocalUsersTest().aPhoneWithoutCompanies();
        new PersonLocalUsersTest().whatNobodySaidIsNobodys();
        new PersonLocalUsersTest().withSeveralUsers();
        new PersonLocalUsersTest().onlyWhatWasShown();
        new PersonLocalUsersTest().confirmedAgainOnceItsCompanyIsKnown();
        new PersonLocalUsersTest().oneCompanyTwice();
        whatCannotBeToldApart();
        new PersonLocalUsersTest().unclearIsNeverGiven();
        severalCompaniesOfOnePairing();
        aCompanyThatChanged();
        aNewPairing();
        new PersonLocalUsersTest().aNewPairingWhenItCannotBeTold();
        new PersonLocalUsersTest().aPairingOfTheSecondUser();
        new PersonLocalUsersTest().pairedAnewInItsPlace();
        new PersonLocalUsersTest().aPairingThatIsStopped();
        new PersonLocalUsersTest().aPairingThatNeverCame();
        new PersonLocalUsersTest().aPairingWithSeveralCompanies();
        new PersonLocalUsersTest().theirWordComesFirst();
        new PersonLocalUsersTest().aKeyThatIsAnothers();
        new PersonLocalUsersTest().aKeyThatIsTheirs();
        new PersonLocalUsersTest().aKeyThatIsNone();
        new PersonLocalUsersTest().aCompanyIsRemoved();
        new PersonLocalUsersTest().aListThatDoesNotOpen();
        new PersonLocalUsersTest().theLastOneInFront();
        new PersonLocalUsersTest().names();
        new PersonLocalUsersTest().pictures();
        new PersonLocalUsersTest().nothingIsToldInALog();
        System.out.println("person local users: " + People.assertions + " checks");
    }

    // ------------------------------------------------------------------ users

    private void nobodyYet() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"));
        equal(null, users.look(), "nobody was set up");
        equal(Why.NO_USERS, why(() -> users.create("Ben", null)), "a second user before the first");
        equal(Why.NO_USERS, why(() -> users.confirm(held.links, STRANGER, held)), "companies for nobody");
        equal(Why.NO_USERS, why(() -> users.expect(pub("phone 2"), pub("Birch"), prints("PC B").get(0), STRANGER, held)), "a pairing for nobody");
        equal(Why.NO_USERS, why(() -> users.select(STRANGER)), "nobody to select");
        equal(Why.NO_USERS, why(() -> users.keepLast(held.links.get(0), STRANGER)), "nobody's last company");
        users.settle(held);
        users.release("c1", held, held());
        users.release("c7", held, held);
        check(disk.files.isEmpty(), "until the person sets it up nothing is written, whatever the app does with its companies");
    }

    private void theFirstUser() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"), row(3, "phone 3", null, "PC C"));
        LocalUser ana = users.begin("Ana", null, held.links, held);
        UsersNow now = users.look();
        equal(Arrays.asList(ana), now.users, "one user");
        equal(ana, now.selected, "and they use it");
        equal(held.links, now.links(ana, held), "with the companies they said are theirs");
        equal(NONE, now.unassigned(held), "none is left over");
        for (HeldLink link : held.links) equal(ana, now.owner(link), link.row + " is theirs");

        int written = disk.steps;
        equal(ana, users.begin(" Ana ", null, held.links, held), "a second tap makes no second user");
        equal(ana, users.begin("Ana", null, held.links.subList(0, 1), held), "nor does one with less");
        equal(written, disk.steps, "and writes nothing");
        equal(Why.HAS_USERS, why(() -> users.begin("Ben", null, held.links, held)), "another name");
        equal(Why.HAS_USERS, why(() -> users.begin("Ana", "p1", held.links, held)), "another picture");
        HeldLinks more = held(row(1, "phone 1", "Aster", "PC A"), row(4, "phone 4", "Cedar", "PC D"));
        equal(Why.HAS_USERS, why(() -> users.begin("Ana", null, more.links, more)), "a company they have not confirmed");
        users.create("Ben", null);
        equal(Why.HAS_USERS, why(() -> users.begin("Ana", null, held.links, held)), "there is a second one");
        equal(2, users.look().users.size(), "nobody came twice");
    }

    private void aSecondUserIsEmpty() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"));
        LocalUser ana = users.begin("Ana", null, held.links, held);
        LocalUser ben = users.create("Ben", null);
        UsersNow now = users.look();
        equal(Arrays.asList(ana, ben), now.users, "in the order they came");
        equal(ana, now.selected, "nobody is moved to the new user");
        equal(NONE, now.links(ben, held), "the new user has no company");
        equal(null, now.last(ben, held), "and none in front");
        equal(held.links, now.links(ana, held), "the first keeps all");

        users.select(ben);
        now = new LocalUsers(disk).look();
        equal(ben, now.selected, "who was selected is so after a restart");
        equal(NONE, now.links(ben, held), "selecting moves no company");
        equal(held.links, now.links(ana, held), "in neither direction");
        users.select(ana);
        equal(ana, users.look().selected, "and back");
        int written = disk.steps;
        users.select(ana);
        equal(written, disk.steps, "the same again writes nothing");
        equal(Why.NO_SUCH_USER, why(() -> users.select(STRANGER)), "somebody who is not here");
        equal(ana, users.look().selected, "changes nothing");
    }

    private void twoWithOneName() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"));
        LocalUser first = users.begin("Ana", null, held.links, held);
        LocalUser second = users.create("Ana", null);
        check(!first.id.equals(second.id) && !first.equals(second), "two users with one name are two");
        UsersNow now = users.look();
        equal(first, now.owner(held.links.get(0)), "the name gives the second one nothing");
        equal(NONE, now.links(second, held), "not a single company");
        users.select(second);
        equal(second, users.look().selected, "each can be selected");
    }

    private void aPhoneWithoutCompanies() {
        HeldLinks held = held();
        LocalUser ana = users.begin("Ana", null, NONE, held);
        equal(NONE, users.look().links(ana, held), "a user without a company");
        LocalUser ben = users.create("Ben", null);
        equal(Fit.Is.NEW, users.look().fit(pub("Aster"), prints("PC A").get(0), ben, held).is, "their first company would be a new one");
    }

    // ------------------------------------------------------------------ whose a company is

    private void whatNobodySaidIsNobodys() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"));
        HeldLink one = held.links.get(0), two = held.links.get(1);
        LocalUser ana = users.begin("Ana", null, Arrays.asList(one), held);
        equal(null, users.look().owner(two), "a company nobody spoke of has no owner");
        equal(Arrays.asList(two), users.look().unassigned(held), "and is shown as not assigned");
        equal(Arrays.asList(one), users.look().links(ana, held), "also while there is only one user");

        users.confirm(Arrays.asList(two), ana, held);
        equal(held.links, users.look().links(ana, held), "it is theirs once they say so");
        int written = disk.steps;
        users.confirm(held.links, ana, held);
        equal(written, disk.steps, "the same again writes nothing");
    }

    private void withSeveralUsers() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"), row(3, "phone 3", "Cedar", "PC C"));
        LocalUser ana = users.begin("Ana", null, held.links.subList(0, 1), held), ben = users.create("Ben", null), cid = users.create("Cid", null);
        users.confirm(held.links.subList(1, 2), ben, held);
        UsersNow now = new LocalUsers(disk).look();
        equal(Arrays.asList("c2"), ids(now.links(ben, held)), "it goes to the user the person names");
        equal(Arrays.asList("c1"), ids(now.links(ana, held)), "the first keeps theirs");
        equal(NONE, now.links(cid, held), "the third gets none");
        equal(Arrays.asList("c3"), ids(now.unassigned(held)), "and what nobody spoke of waits");

        for (LocalUser other : Arrays.asList(ana, cid)) equal(Why.ANOTHERS, why(() -> users.confirm(held.links.subList(1, 2), other, held)), "what is somebody's cannot be given to another");
        equal(Why.ANOTHERS, why(() -> users.confirm(Arrays.asList(held.links.get(2), held.links.get(1)), ana, held)), "nor together with one that is nobody's");
        equal(Why.NO_SUCH_USER, why(() -> users.confirm(held.links.subList(2, 3), STRANGER, held)), "and nobody else gets one");
        equal(now, new LocalUsers(disk).look(), "none of it moves anything");
    }

    private void onlyWhatWasShown() {
        HeldLinks shown = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"));
        HeldLinks since = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 9", "Birch", "PC B"));
        equal(Why.CHANGED, why(() -> users.begin("Ana", null, shown.links, since)), "one was paired anew while they looked");
        for (String company : Arrays.asList("Birch", null)) {
            HeldLinks other = held(row(1, "phone 1", company, "PC A"));
            equal(Why.CHANGED, why(() -> users.begin("Ana", null, shown.links.subList(0, 1), other)), "nor is it what they saw when only its company is " + company + " now");
        }
        equal(shown.links.subList(0, 1), theFirstAs("c1", 47920, device(1, "phone 1"), "phone 1").links, "the same one, with each part written out");
        notAsShown(shown, "row", theFirstAs("c9", 47920, device(1, "phone 1"), "phone 1"));
        notAsShown(shown, "port", theFirstAs("c1", 47929, device(1, "phone 1"), "phone 1"));
        notAsShown(shown, "device id", theFirstAs("c1", 47920, "dev_x", "phone 1"));
        notAsShown(shown, "key of this phone", theFirstAs("c1", 47920, device(1, "phone 1"), "phone 9"));
        check(disk.files.isEmpty() && users.look() == null, "and no user was made of it");
        LocalUser ana = users.begin("Ana", null, shown.links.subList(0, 1), since);
        equal(Why.CHANGED, why(() -> users.confirm(shown.links, ana, since)), "the same with later ones");
        equal(Arrays.asList("c2"), ids(users.look().unassigned(since)), "it stays not assigned");
        equal(Why.CHANGED, why(() -> users.confirm(shown.links.subList(0, 1), ana, held(row(2, "phone 9", "Birch", "PC B")))), "nor is theirs confirmed once it is gone from the phone");
    }

    private static HeldLinks theFirstAs(String row, int port, String device, String phone) {
        return held(new HeldLinks.Saved(row, port, device, pub(phone), prints("PC A")).in(pub("Aster"), pub(phone)));
    }

    private void notAsShown(HeldLinks shown, String what, HeldLinks now) {
        equal(Why.CHANGED, why(() -> users.begin("Ana", null, shown.links.subList(0, 1), now)), "nor is it what they saw when only its " + what + " is another now");
    }

    private void confirmedAgainOnceItsCompanyIsKnown() {
        HeldLinks before = held(row(1, "phone 1", null, "PC A")), since = held(row(1, "phone 1", "Aster", "PC A"));
        LocalUser ana = users.begin("Ana", null, before.links, before);
        int written = disk.steps;
        users.confirm(since.links, ana, since);
        equal(written, disk.steps, "what is theirs already is not written again");
        equal(since.links, new LocalUsers(disk).look().links(ana, since), "and stays theirs");
    }

    private static void whatCannotBeToldApart() {
        unclear("one id twice", "[c2]", "[c1]", row(1, "phone 1", "Aster"), new HeldLinks.Saved("c1", 47925, "dev_x", pub("phone 2"), prints()), row(2, "phone 3", "Birch"));
        unclear("one port twice", "[c3]", "[c1, c2]", row(1, "phone 1", "Aster"), new HeldLinks.Saved("c2", 47920, "dev_x", pub("phone 2"), prints()), row(3, "phone 3", "Birch"));
        unclear("one key, one company", "[c3]", "[c1, c2]", row(1, "phone 1", "Aster"), row(2, "phone 1", "Aster"), row(3, "phone 3", "Birch"));
        unclear("one key, one not known", "[c3]", "[c1, c2]", row(1, "phone 1", "Aster"), row(2, "phone 1", null), row(3, "phone 3", "Birch"));
        unclear("one key, none known", "[c3]", "[c1, c2]", row(1, "phone 1", null), row(2, "phone 1", null), row(3, "phone 3", "Birch"));
        unclear("no key", "[c2]", "[c1]", new HeldLinks.Saved("c1", 47920, "dev_x", null, prints()), row(2, "phone 2", "Birch"));
        unclear("two without a key", "[]", "[c1, c2]", new HeldLinks.Saved("c1", 47920, "dev_x", null, prints()), new HeldLinks.Saved("c2", 47921, "dev_y", null, prints()));
        unclear("a key that is none", "[c2]", "[c1]", new HeldLinks.Saved("c1", 47920, "dev_x", "AAAA", prints()), row(2, "phone 2", "Birch"));
        unclear("a company that is no key", "[c2]", "[c1]", new HeldLinks.Saved("c1", 47920, "dev_x", pub("phone 1"), prints()).in("AAAA", pub("phone 1")), row(2, "phone 2", "Birch"));
        unclear("a certificate for another key", "[c2]", "[c1]", new HeldLinks.Saved("c1", 47920, "dev_x", pub("phone 1"), prints()).in(pub("Aster"), pub("phone 9")), row(2, "phone 2", "Birch"));
        unclear("no certificate", "[c2]", "[c1]", new HeldLinks.Saved("c1", 47920, "dev_x", pub("phone 1"), prints()).in(pub("Aster"), null), row(2, "phone 2", "Birch"));
        unclear("no id", "[c2]", "[]", new HeldLinks.Saved(null, 47920, "dev_x", pub("phone 1"), prints()), row(2, "phone 2", "Birch"));
        unclear("no port", "[c2]", "[c1]", new HeldLinks.Saved("c1", 0, "dev_x", pub("phone 1"), prints()), row(2, "phone 2", "Birch"));
        unclear("no device id", "[c2]", "[c1]", new HeldLinks.Saved("c1", 47920, null, pub("phone 1"), prints()), row(2, "phone 2", "Birch"));
        unclear("a device from before they had ids", "[c1, c2]", "[]", new HeldLinks.Saved("c1", 47920, "", pub("phone 1"), prints()), row(2, "phone 2", "Birch"));
    }

    /** `unclear` never hides a row: one without an id is in it as "". */
    private static void unclear(String what, String clear, String others, HeldLinks.Saved... rows) {
        HeldLinks held = held(rows);
        LinkedHashSet<String> named = new LinkedHashSet<>(held.unclear);
        equal(what.equals("no id"), named.remove(""), what + ": the row without an id");
        equal(clear, ids(held.links).toString(), what + ": those that can be told apart");
        equal(others, named.toString(), what + ": those that cannot");
    }

    private void unclearIsNeverGiven() {
        HeldLinks before = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"));
        HeldLinks mixed = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 1", "Aster", "PC B"));
        equal(Why.CHANGED, why(() -> users.begin("Ana", null, before.links, mixed)), "rows that cannot be told apart are nobody's");
        LocalUser ana = users.begin("Ana", null, NONE, mixed);
        equal(NONE, users.look().links(ana, mixed), "not even the only user's");
        equal(Why.CHANGED, why(() -> users.confirm(before.links, ana, mixed)), "nor on their word");
        users.confirm(before.links, ana, before);
        equal(NONE, users.look().links(ana, mixed), "nor once they were theirs, while it cannot be told");
        equal(before.links, users.look().links(ana, before), "and they are again when it can");
    }

    private static void severalCompaniesOfOnePairing() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 1", "Birch", "PC B"));
        check(held.unclear.isEmpty(), "one pairing brings several companies with one key: they are told apart by their company");
        PersonLocalUsersTest one = new PersonLocalUsersTest();
        LocalUser ana = one.users.begin("Ana", null, held.links.subList(0, 1), held);
        equal(Arrays.asList("c1"), ids(one.users.look().links(ana, held)), "one of them is theirs");
        equal(Arrays.asList("c2"), ids(one.users.look().unassigned(held)), "the other is not because of it");
        one.users.confirm(held.links, ana, held);
        equal(held.links, new LocalUsers(one.disk).look().links(ana, held), "both, after a restart too");

        PersonLocalUsersTest grown = new PersonLocalUsersTest(); // the first was saved before its company was known
        HeldLinks alone = held(row(1, "phone 1", null, "PC A"));
        LocalUser cid = grown.users.begin("Cid", null, alone.links, alone), ben = grown.users.create("Ben", null);
        grown.users.confirm(held.links.subList(1, 2), ben, held);
        UsersNow now = new LocalUsers(grown.disk).look();
        equal(cid, now.owner(held.links.get(0)), "one that learned its company stays whose it was");
        equal(ben, now.owner(held.links.get(1)), "also beside one that came with the same key and is another user's");
    }

    private static void aCompanyThatChanged() {
        String key = pub("phone 1"), company = pub("Aster"), device = Rows.device(1, "phone 1");
        HeldLinks.Saved unknown = row(1, "phone 1", null, "PC A"), known = row(1, "phone 1", "Aster", "PC A");
        still(true, "nothing changed", known, row(1, "phone 1", "Aster", "PC A"));
        still(true, "its PCs changed", known, row(1, "phone 1", "Aster", "PC B", "PC C"));
        still(true, "its company became known", unknown, known);
        still(true, "its company does not read now", known, unknown);
        still(false, "paired anew in the same row", known, row(1, "phone 2", "Aster", "PC A"));
        still(false, "another key alone", known, new HeldLinks.Saved("c1", 47920, device, pub("phone 2"), prints("PC A")).in(company, pub("phone 2")));
        still(false, "another device id alone", known, new HeldLinks.Saved("c1", 47920, "dev_other", key, prints("PC A")).in(company, key));
        still(false, "another port alone", known, new HeldLinks.Saved("c1", 47921, device, key, prints("PC A")).in(company, key));
        still(false, "another row alone", known, new HeldLinks.Saved("c2", 47920, device, key, prints("PC A")).in(company, key));
        still(false, "another company alone", known, row(1, "phone 1", "Birch", "PC A"));
    }

    private static void still(boolean theirs, String what, HeldLinks.Saved before, HeldLinks.Saved after) {
        PersonLocalUsersTest one = new PersonLocalUsersTest();
        HeldLinks was = held(before), is = held(after);
        LocalUser ana = one.users.begin("Ana", null, was.links, was);
        UsersNow now = new LocalUsers(one.disk).look();
        equal(theirs ? ana : null, now.owner(is.links.get(0)), what + ": its owner");
        equal(theirs ? NONE : is.links, now.unassigned(is), what + ": not assigned");
    }

    // ------------------------------------------------------------------ what the saved list would do with a new pairing

    /** c1 and c2 are Ana's, c3 is Ben's, c4 is nobody's. */
    private static void aNewPairing() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", null, "PC B", "PC C"), row(3, "phone 3", "Cedar", "PC D"), row(4, "phone 4", "Daisy", "PC E"));
        LocalUser ana = STRANGER, ben = new LocalUser("1b6f7a1e-7c1b-4f0e-9a51-0c2f3f0f7f11", "Ben", null);
        UsersNow now = UsersNow.begun(ana).and(ben).give(held.links.subList(0, 2), ana, held).give(held.links.subList(2, 3), ben, held);
        now = UsersNow.read(now.text());
        fit("NEW", "NEW", "another company of another PC", now, ana, ben, held, "Elder", "PC F");
        fit("NEW", "NEW", "nothing known of it but another PC", now, ana, ben, held, null, "PC F");
        fit("AGAIN c1", "BLOCKED", "the same company by its key, on another PC", now, ana, ben, held, "Aster", "PC F");
        fit("NEW", "NEW", "the PC alone does not identify a company with a key", now, ana, ben, held, null, "PC A");
        fit("AGAIN c2", "BLOCKED", "the answering PC identifies a legacy row", now, ana, ben, held, "Elder", "PC C");
        fit("NEW", "NEW", "the same PC and another company", now, ana, ben, held, "Elder", "PC A");
        fit("AGAIN c1", "BLOCKED", "the company takes precedence over a legacy PC", now, ana, ben, held, "Aster", "PC B");
        fit("NEW", "NEW", "no answering PC and no matching company", now, ana, ben, held, "Elder", null);
        fit("BLOCKED", "AGAIN c3", "the other's company by its key", now, ana, ben, held, "Cedar", "PC F");
        fit("NEW", "NEW", "a PC of the other's but no company key", now, ana, ben, held, null, "PC D");
        fit("BLOCKED", "AGAIN c3", "the other's company on a PC of hers", now, ana, ben, held, "Cedar", "PC A");
        fit("AGAIN c1", "BLOCKED", "her company on a PC of the other's", now, ana, ben, held, "Aster", "PC D");
        fit("BLOCKED", "AGAIN c3", "the other's company even without an answering PC", now, ana, ben, held, "Cedar", null);
        fit("AGAIN c2", "BLOCKED", "a legacy row by its answering PC alone", now, ana, ben, held, null, "PC B");
        fit("BLOCKED", "BLOCKED", "nobody's company by its key", now, ana, ben, held, "Daisy", "PC F");
        fit("NEW", "NEW", "nobody's keyed company by its PC alone", now, ana, ben, held, null, "PC E");
        equal(Fit.Is.BLOCKED, now.fit(pub("Elder"), prints("PC F").get(0), new LocalUser("2b6f7a1e-7c1b-4f0e-9a51-0c2f3f0f7f11", "Ana", null), held).is, "for somebody who is not on this phone");
    }

    private static void fit(String forAna, String forBen, String what, UsersNow now, LocalUser ana, LocalUser ben, HeldLinks held, String company, String pc) {
        String key = company == null ? null : pub(company);
        String answered = pc == null ? null : prints(pc).get(0);
        equal(forAna, said(now.fit(key, answered, ana, held)), what + ", for Ana");
        equal(forBen, said(now.fit(key, answered, ben, held)), what + ", for Ben");
    }

    private static String said(Fit fit) { return fit.place == null ? fit.is.name() : fit.is + " " + fit.place.row; }

    /** Two saved ones of one company, each with a key of its own: the first matching row decides. */
    private void oneCompanyTwice() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Aster", "PC B"));
        LocalUser ana = users.begin("Ana", null, held.links.subList(1, 2), held);
        equal("BLOCKED", said(users.look().fit(pub("Aster"), prints("PC F").get(0), ana, held)), "the first of them is nobody's");
        equal("BLOCKED", said(users.look().fit(pub("Aster"), prints("PC B").get(0), ana, held)), "her PC does not change the row");
        users.confirm(held.links, ana, held);
        equal("AGAIN c1", said(users.look().fit(pub("Aster"), prints("PC F").get(0), ana, held)), "both are hers, and it takes the first one's place");
        HeldLinks legacy = held(row(1, "phone 1", null, "PC A"), row(2, "phone 2", null, "PC A"));
        equal("AGAIN c1", said(users.look().fit(pub("Aster"), prints("PC A").get(0), ana, legacy)), "the first legacy row with the answering PC also wins");
        equal("NEW", said(users.look().fit(pub("Aster"), null, ana, legacy)), "without an answer no legacy row matches");
    }

    /** A row that cannot be told apart stops only the pairing that would take its place. */
    private void aNewPairingWhenItCannotBeTold() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"));
        LocalUser ana = users.begin("Ana", null, held.links, held);
        HeldLinks mixed = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"), new HeldLinks.Saved("c3", 47922, "dev_x", null, prints("PC C")));
        UsersNow now = users.look();
        equal("NEW", said(now.fit(pub("Elder"), prints("PC F").get(0), ana, mixed)), "a row that does not read stands beside a new company");
        equal("AGAIN c1", said(now.fit(pub("Aster"), prints("PC A").get(0), ana, mixed)), "and beside hers, paired again");
        equal("BLOCKED", said(now.fit(pub("Elder"), prints("PC C").get(0), ana, mixed)), "its own place is not given away, by its PC");
        HeldLinks twins = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 1", "Aster", "PC B"));
        equal("BLOCKED", said(now.fit(pub("Aster"), prints("PC F").get(0), ana, twins)), "nor by its company");
        equal("NEW", said(now.fit(pub("Elder"), prints("PC F").get(0), ana, twins)), "while another company comes beside them");
        equal("NEW", said(now.fit(pub("Aster"), prints("PC A").get(0), ana, held())), "with no company saved, every one is new");
    }

    // ------------------------------------------------------------------ a pairing that is expected, until it is among the saved ones

    private void aPairingOfTheSecondUser() {
        HeldLinks before = held(row(1, "phone 1", "Aster", "PC A")), after = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"));
        LocalUser ana = users.begin("Ana", null, before.links, before), ben = users.create("Ben", null);
        equal("NEW", said(users.expect(pub("phone 2"), pub("Birch"), prints("PC B").get(0), ben, before)), "a new company for the second user");
        int written = disk.steps;
        users.expect(pub("phone 2"), pub("Birch"), prints("PC B").get(0), ben, before);
        users.settle(before);
        equal(written, disk.steps, "said twice it is one, and until it is saved nobody gets anything");
        equal(Arrays.asList("c2"), ids(users.look().unassigned(after)), "saved it is nobody's for a moment");

        new LocalUsers(disk).settle(after); // the app ended in between: the next start does it
        UsersNow now = new LocalUsers(disk).look();
        equal(Arrays.asList("c2"), ids(now.links(ben, after)), "then it is theirs");
        equal(before.links, now.links(ana, after), "the first user keeps what they have, and no more");
        equal(NONE, now.unassigned(after), "nothing is left to ask");
        written = disk.steps;
        users.settle(after);
        equal(written, disk.steps, "a second time changes nothing");
        users.release("c2", after, before);
        users.settle(after);
        equal(Arrays.asList("c2"), ids(users.look().unassigned(after)), "a pairing counts once: it gives nobody anything later");
    }

    private void pairedAnewInItsPlace() {
        HeldLinks before = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"));
        LocalUser ana = users.begin("Ana", null, before.links, before), ben = users.create("Ben", null);
        users.keepLast(before.links.get(0), ana);
        equal("AGAIN c1", said(users.expect(pub("phone 7"), pub("Aster"), prints("PC A").get(0), ana, before)), "before it is saved it is known as one of theirs, again");
        HeldLinks after = held(row(1, "phone 7", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"));
        equal(Arrays.asList("c1"), ids(users.look().unassigned(after)), "saved in its row it is another one, and nobody's for a moment");
        equal(null, users.look().last(ana, after), "and in front of nobody");
        users.settle(after);
        UsersNow now = new LocalUsers(disk).look();
        equal(after.links, now.links(ana, after), "then it is theirs again");
        equal(after.links.get(0), now.last(ana, after), "in front as before");
        equal(null, now.owner(before.links.get(0)), "the pairing before it counts for nothing");
        equal(NONE, now.links(ben, after), "and the other user sees none of it");

        HeldLinks unsaid = held(row(1, "phone 8", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B")); // paired without a word to this list
        users.settle(unsaid);
        equal(Arrays.asList("c1"), ids(users.look().unassigned(unsaid)), "without a word it could be anybody's");
        equal(Fit.Is.BLOCKED, users.look().fit(pub("Aster"), prints("PC A").get(0), ana, unsaid).is, "and no pairing takes its place");
        users.confirm(unsaid.links, ana, unsaid);
        equal(unsaid.links, users.look().links(ana, unsaid), "until the person says whose it is");
    }

    private void aPairingThatIsStopped() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"));
        users.begin("Ana", null, held.links, held);
        LocalUser ben = users.create("Ben", null);
        int written = disk.steps;
        equal("BLOCKED", said(users.expect(pub("phone 2"), pub("Aster"), prints("PC A").get(0), ben, held)), "the second user tries the first one's company");
        equal(written, disk.steps, "nothing is noted");
        HeldLinks anyway = held(row(1, "phone 2", "Aster", "PC A"));
        users.settle(anyway);
        equal(NONE, users.look().links(ben, anyway), "and were it saved all the same, it would not be theirs");
        equal(Why.NO_SUCH_USER, why(() -> users.expect(pub("phone 2"), pub("Birch"), prints("PC B").get(0), STRANGER, held)), "nobody expects one for somebody who is not here");
    }

    private void aPairingThatNeverCame() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"));
        LocalUser ana = users.begin("Ana", null, held.links, held), ben = users.create("Ben", null);
        for (int i = 0; i < UsersNow.MOST_NOTES; i++) users.expect(pub("never " + i), null, prints("PC F").get(0), ben, held);
        HeldLinks other = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"));
        users.settle(other);
        equal(Arrays.asList("c2"), ids(users.look().unassigned(other)), "it gives its user no other company");

        users.expect(pub("never 8"), null, prints("PC F").get(0), ana, held);
        HeldLinks late = held(row(1, "phone 1", "Aster", "PC A"), row(3, "never 0", "Cedar", "PC C"), row(4, "never 1", "Daisy", "PC D"), row(5, "never 8", "Elder", "PC E"));
        users.settle(late);
        UsersNow now = new LocalUsers(disk).look();
        equal(Arrays.asList("c3"), ids(now.unassigned(late)), "one more than are kept, and the oldest is forgotten: that company is asked about");
        equal(ben, now.owner(late.links.get(2)), "all others still count");
        equal(ana, now.owner(late.links.get(3)), "each for its own user");
    }

    private void aPairingWithSeveralCompanies() {
        HeldLinks before = held(row(1, "phone 1", "Aster", "PC A"));
        LocalUser ana = users.begin("Ana", null, before.links, before), ben = users.create("Ben", null);
        users.expect(pub("phone 2"), pub("Birch"), prints("PC B").get(0), ben, before);
        HeldLinks mixed = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"), row(3, "phone 2", null, "PC C"));
        users.settle(mixed);
        equal(NONE, users.look().links(ben, mixed), "while they cannot be told apart nobody gets them");
        HeldLinks after = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"), row(3, "phone 2", "Cedar", "PC C"));
        users.settle(after);
        UsersNow now = new LocalUsers(disk).look();
        equal(Arrays.asList("c2", "c3"), ids(now.links(ben, after)), "all that came with it are theirs");
        equal(before.links, now.links(ana, after), "and none of them the other's");
    }

    private void theirWordComesFirst() {
        HeldLinks before = held(row(1, "phone 1", "Aster", "PC A"));
        LocalUser ana = users.begin("Ana", null, before.links, before), ben = users.create("Ben", null);
        users.expect(pub("phone 2"), pub("Birch"), prints("PC B").get(0), ben, before);
        HeldLinks after = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"), row(3, "phone 2", "Cedar", "PC C"));
        users.confirm(after.links.subList(1, 2), ana, after);
        users.settle(after);
        UsersNow now = new LocalUsers(disk).look();
        equal(Arrays.asList("c1", "c2"), ids(now.links(ana, after)), "what the person said meanwhile stays so");
        equal(Arrays.asList("c3"), ids(now.links(ben, after)), "the rest goes where it was expected");
    }

    private void aKeyThatIsAnothers() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"));
        LocalUser ana = users.begin("Ana", null, held.links, held), ben = users.create("Ben", null);
        users.expect(pub("phone 2"), pub("Birch"), prints("PC B").get(0), ben, held);
        UsersNow now = users.look();
        equal(Why.ANOTHERS, why(() -> users.expect(pub("phone 1"), pub("Elder"), prints("PC F").get(0), ben, held)), "a key that is in a company of the first user");
        equal(Why.ANOTHERS, why(() -> users.expect(pub("phone 2"), pub("Birch"), prints("PC B").get(0), ana, held)), "a key that is expected for the second");
        equal(now, new LocalUsers(disk).look(), "neither changes whose it is");
        HeldLinks after = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"));
        users.settle(after);
        equal(ben, users.look().owner(after.links.get(1)), "it comes to the one it was expected for");
    }

    private void aKeyThatIsTheirs() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"));
        LocalUser ana = users.begin("Ana", null, held.links, held);
        users.create("Ben", null);
        equal(Fit.Is.NEW, users.expect(pub("phone 1"), pub("Birch"), prints("PC B").get(0), ana, held).is, "one more company with the key of theirs");
        HeldLinks after = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 1", "Birch", "PC B"));
        users.settle(after);
        equal(after.links, users.look().links(ana, after), "both are theirs");
    }

    private void aKeyThatIsNone() {
        HeldLinks held = held();
        LocalUser ana = users.begin("Ana", null, NONE, held);
        int written = disk.steps;
        for (String bad : Arrays.asList(null, "", "AAAA")) {
            boolean refused = false;
            try { users.expect(bad, pub("Aster"), prints("PC A").get(0), ana, held); } catch (IllegalArgumentException expected) { refused = true; }
            check(refused, "a pairing without a key of this phone is none");
        }
        equal(written, disk.steps, "and nothing is noted");
    }

    // ------------------------------------------------------------------ removing, and the one in front

    private void aCompanyIsRemoved() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"));
        LocalUser ana = users.begin("Ana", null, held.links, held);
        users.keepLast(held.links.get(0), ana);
        equal(Why.STILL_THERE, why(() -> users.release("c1", held, held)), "it is still saved here");
        HeldLinks mixed = held(new HeldLinks.Saved("c1", 47920, "dev_x", null, prints()));
        equal(Why.STILL_THERE, why(() -> users.release("c1", held, mixed)), "also when it does not read");
        equal(held.links, users.look().links(ana, held), "it stays theirs");

        users.release("c1", held, held());
        UsersNow now = new LocalUsers(disk).look();
        equal(Arrays.asList(ana), now.users, "the last one is removed, and the user stays");
        equal(ana, now.selected, "and is still the one who uses the phone");
        equal(null, now.owner(held.links.get(0)), "the company is nobody's any more");
        int written = disk.steps;
        users.release("c1", held, held());
        equal(written, disk.steps, "a second time changes nothing");

        users.confirm(held.links, ana, held);
        users.release("c1", mixed, held());
        equal(null, users.look().owner(held.links.get(0)), "one that did not read any more can be removed too");
    }

    /** A saved list that does not open looks empty. Nobody loses a company by that. */
    private void aListThatDoesNotOpen() {
        HeldLinks one = held(row(1, "phone 1", "Aster", "PC A")), two = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"));
        LocalUser ana = users.begin("Ana", null, two.links, two);
        int written = disk.steps;
        users.release("c1", held(), held());
        users.release("c1", two, held());
        users.release("c2", two, held());
        users.release("c2", one, one);
        users.release("c2", one, held());
        equal(written, disk.steps, "only one that was there and is gone alone was removed");
        equal(two.links, new LocalUsers(disk).look().links(ana, two), "all stay theirs");
        users.release("c2", two, one);
        equal(one.links, users.look().links(ana, two), "this one was");
    }

    private void theLastOneInFront() {
        HeldLinks held = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", "Birch", "PC B"), row(3, "phone 3", "Cedar", "PC C"));
        HeldLink one = held.links.get(0), two = held.links.get(1), nobodys = held.links.get(2);
        LocalUser ana = users.begin("Ana", null, held.links.subList(0, 2), held);
        LocalUser ben = users.create("Ben", null);
        equal(null, users.look().last(ana, held), "none yet, and none is guessed");
        users.keepLast(two, ana);
        users.select(ben);
        equal(Why.NOT_THEIRS, why(() -> users.keepLast(one, ben)), "another user's company never opens for them");
        equal(Why.NOT_THEIRS, why(() -> users.keepLast(nobodys, ana)), "nor one that is not assigned");
        UsersNow now = new LocalUsers(disk).look();
        equal(two, now.last(ana, held), "each has their own, after a restart too");
        equal(null, now.last(ben, held), "Ben has none");
        HeldLinks less = held(row(1, "phone 1", "Aster", "PC A"), row(3, "phone 3", "Cedar", "PC C"));
        equal(null, now.last(ana, less), "one that is gone is not replaced by another");
        users.release("c2", held, less);
        HeldLinks anew = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 5", "Daisy", "PC D"));
        equal(null, users.look().last(ana, anew), "and does not come back with another company in its row");
    }

    // ------------------------------------------------------------------ names, pictures, words

    private void names() {
        HeldLinks held = held();
        for (String none : Arrays.asList(null, "", "   ", "\n\t")) {
            equal(Why.NO_NAME, why(() -> users.begin(none, null, NONE, held)), "no name");
            check(disk.files.isEmpty(), "and nothing is written");
        }
        equal("Ana Lind", users.begin("  Ana \n Lind ", null, NONE, held).name, "one short line of plain text");
        equal(Why.NO_NAME, why(() -> users.create(" ", null)), "a second one needs a name too");
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < 500; i++) text.append('n');
        equal(60, users.create(text.toString(), null).name.length(), "a long one is cut");
        equal(2, new LocalUsers(disk).look().users.size(), "and they read back");
    }

    private void pictures() {
        HeldLinks held = held();
        LocalUser ana = users.begin("Ana", "p-1_a", NONE, held);
        equal("p-1_a", new LocalUsers(disk).look().users.get(0).picture, "what the picture is kept under");
        equal(ana, users.begin("Ana", "p-1_a", NONE, held), "the same again");
        for (String bad : Arrays.asList("", "../p1", "https://example.test/p", "data:image/png;base64,AAAA", new String(new char[65]).replace('\0', 'p')))
            equal(Why.NO_PICTURE, why(() -> users.create("Ben", bad)), "a picture is a plain word: " + bad.length() + " letters");
        equal(1, users.look().users.size(), "and nobody was made");
        equal(null, users.create("Ben", null).picture, "a user needs none");
    }

    private void nothingIsToldInALog() {
        HeldLinks.Saved saved = row(1, "phone 1", "Aster", "PC A");
        HeldLinks held = held(saved);
        LocalUser ana = users.begin("Ana", "p1", held.links, held);
        UsersNow now = users.look();
        List<String> words = new ArrayList<>(Arrays.asList(saved.toString(), held.toString(), held.links.toString(), ana.toString(), now.toString()));
        words.add(now.fit(pub("Aster"), prints("PC A").get(0), ana, held).toString());
        words.add(String.valueOf(new UsersError(Why.CHANGED)));
        for (String word : words)
            for (String secret : Arrays.asList(ana.id, "Ana", "p1", "dev_", "c1", "4792", pub("phone 1"), pub("Aster"), prints("phone 1").get(0), prints("Aster").get(0), prints("PC A").get(0)))
                check(!word.contains(secret), "an object that lands in a log tells nothing of what it holds: " + word);
        for (Why why : Why.values()) check(new UsersError(why).getMessage().endsWith("."), "every refusal is a sentence a person can read");
    }
}
