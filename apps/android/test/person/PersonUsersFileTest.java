// Owns: executable checks of the one file that holds the users of this phone (LocalUsers, UsersNow.read): what is in it and what never is, an
// app that ends at any step of a write, a disk that is full or silent, two that write at the same moment, a file that is damaged, newer or gone,
// and the way back from the first and the last.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.People.pub;
import static com.teydralab.autark.android.person.Rows.held;
import static com.teydralab.autark.android.person.Rows.ids;
import static com.teydralab.autark.android.person.Rows.prints;
import static com.teydralab.autark.android.person.Rows.row;
import static com.teydralab.autark.android.person.Rows.why;

import com.teydralab.autark.android.person.UsersError.Why;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Consumer;

public final class PersonUsersFileTest {
    private static final HeldLinks HELD = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", null, "PC B"));
    /** HELD, and one pairing more. */
    private static final HeldLinks MORE = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", null, "PC B"), row(3, "phone 3", "Cedar", "PC C"));

    private final Phone.TestDisk disk = new Phone.TestDisk();
    private LocalUsers users = new LocalUsers(disk);

    public static void main(String[] args) throws Exception {
        new PersonUsersFileTest().whatIsInIt();
        onARealDisk();
        new PersonUsersFileTest().aDiskThatDoesNotWork();
        theAppEndsWhileTheFirstUserIsMade();
        theAppEndsWhileTheSecondUserIsMade();
        theAppEndsDuringAChange();
        theAppEndsDuringAPairing();
        new PersonUsersFileTest().whatAStoppedAppLeft();
        damaged();
        new PersonUsersFileTest().newer();
        gone();
        theMarkCannotBeWritten();
        new PersonUsersFileTest().renewed();
        theAppEndsWhileItIsRenewed();
        twoChangesAtOnce();
        twoOverOneFolder();
        aLookInBetween();
        renewedTwiceAtOnce();
        new PersonUsersFileTest().whatWouldNotReadIsNotWritten();
        System.out.println("person users file: " + People.assertions + " checks");
    }

    /** Ana with both companies and a picture, c1 in front, and Ben. */
    private LocalUser both() {
        LocalUser ana = users.begin("Ana", "p1", HELD.links, HELD);
        users.keepLast(HELD.links.get(0), ana);
        users.create("Ben", null);
        return ana;
    }

    private byte[] file() { return disk.files.get(LocalUsers.FILE); }
    private void restart() { disk.killAt = -1; users = new LocalUsers(disk); }
    private String names() { return disk.files.keySet().toString(); }

    // ------------------------------------------------------------------ what is in it

    private void whatIsInIt() {
        users.begin("Ana", null, HELD.links, HELD);
        equal("[users]", names(), "one user: one file");
        disk.files.clear();

        LocalUser ana = both(), ben = users.look().users.get(1);
        users.expect(pub("phone 3"), pub("Cedar"), prints("PC C").get(0), ben, HELD);
        UsersNow now = users.look();
        restart();
        equal(now, users.look(), "after a restart everything is as it was");
        equal("[several, users]", names(), "several users: that file, and the mark that there were several");
        equal(0, disk.files.get(LocalUsers.SEVERAL).length, "the mark says nothing else");
        Map<String, Object> all = Json.object(new String(file(), StandardCharsets.UTF_8));
        equal("[v, users, selected, links, notes]", all.keySet().toString(), "all there is in it");
        equal("[id, name, picture, last]", rowOf(all, "users", 0).keySet().toString(), "of a user");
        equal("[id, name]", rowOf(all, "users", 1).keySet().toString(), "of one without a picture and a company");
        equal("[row, port, device, own, user, company]", rowOf(all, "links", 0).keySet().toString(), "of a company");
        equal("[row, port, device, own, user]", rowOf(all, "links", 1).keySet().toString(), "of one that is not known yet");
        equal(ana.id, rowOf(all, "links", 0).get("user"), "whose it is, by id and not by name");
        equal(prints("phone 1").get(0), rowOf(all, "links", 0).get("own"), "of a key only its fingerprint");
        equal("[own, user]", rowOf(all, "notes", 0).keySet().toString(), "of a pairing that is expected");
        equal(ben.id, rowOf(all, "notes", 0).get("user"), "for whom");
        equal(prints("phone 3").get(0), rowOf(all, "notes", 0).get("own"), "of its key too only the fingerprint");
    }

    private interface OnDisk { void run(File own) throws Exception; }

    private static void folder(OnDisk test) throws Exception {
        File folder = Files.createTempDirectory("local-users-test").toFile(), own = new File(folder, LocalUsers.FOLDER);
        try { test.run(own); } finally {
            File[] left = own.listFiles();
            if (left != null) for (File one : left) Files.delete(one.toPath());
            Files.deleteIfExists(own.toPath());
            Files.delete(folder.toPath());
        }
    }

    private static void onARealDisk() throws Exception {
        folder(own -> {
            LocalUsers users = new LocalUsers(own);
            equal(null, users.look(), "a folder that is not there yet");
            check(!own.exists(), "and looking makes none");
            LocalUser ana = users.begin("Ana", null, HELD.links, HELD), ben = users.create("Ben", null);
            users.expect(pub("phone 3"), pub("Cedar"), prints("PC C").get(0), ben, HELD);
            equal(HELD.links, new LocalUsers(own).look().links(ana, HELD), "it reads back from real files");
            equal("[several, users]", new TreeSet<>(Arrays.asList(own.list())).toString(), "nothing else stands there");
            StringBuilder text = new StringBuilder();
            for (File one : own.listFiles()) text.append(new String(Files.readAllBytes(one.toPath()), StandardCharsets.UTF_8));
            List<String> secrets = new ArrayList<>(Arrays.asList("Aster", "Cedar", "PC A", "PC B", "PC C", prints("PC A").get(0), prints("PC B").get(0), prints("PC C").get(0)));
            for (String name : Arrays.asList("phone 1", "phone 2", "phone 3", "Aster", "Cedar")) secrets.addAll(Arrays.asList(pub(name), Crypto.b64url(People.seed(name)), Crypto.hex(People.seed(name))));
            for (String secret : secrets) check(!text.toString().contains(secret), "no key, no secret, no company's name and no PC in it");
        });
    }

    // ------------------------------------------------------------------ a write that does not end

    private void aDiskThatDoesNotWork() {
        disk.full = true;
        check(unreadable(() -> users.begin("Ana", null, HELD.links, HELD)), "a full disk makes no user");
        disk.full = false;
        equal(null, users.look(), "nobody was set up by it");
        LocalUser ana = both();
        byte[] before = file();
        disk.full = true;
        check(unreadable(() -> users.create("Cid", null)), "a full disk says so");
        check(unreadable(() -> users.expect(pub("phone 3"), null, prints("PC C").get(0), ana, HELD)), "also before a pairing is saved");
        check(Arrays.equals(before, file()) && users.look().users.size() == 2, "and the list before it stands");
        disk.full = false;
        disk.silent = true;
        check(unreadable(users::look), "a disk that does not answer is not a phone without users");
        check(unreadable(() -> users.begin("Eve", null, HELD.links, HELD)), "and nobody becomes the first user on it");
        check(unreadable(() -> users.renew("Eve", null, HELD.links, HELD)), "nor the first one again");
        disk.silent = false;
        equal(HELD.links, users.look().links(ana, HELD), "nothing was lost");
        check(Arrays.equals(before, file()), "or written");
    }

    private static boolean unreadable(Runnable step) {
        try { step.run(); return false; } catch (UncheckedIOException expected) { return true; }
    }

    private static void theAppEndsWhileTheFirstUserIsMade() {
        int made = 0, none = 0;
        for (int step = 0; step < 2; step++) for (Phone.When when : Phone.When.values()) {
            PersonUsersFileTest one = new PersonUsersFileTest();
            String at = "stopped at step " + step + " " + when;
            check(one.killed(step, when, () -> one.users.begin("Ana", null, HELD.links, HELD)), at);
            UsersNow now = one.users.look();
            if (now == null) none++; else made++;
            if (now != null) equal(HELD.links, now.links(now.selected, HELD), at + ": made whole");
            LocalUser ana = one.users.begin("Ana", null, HELD.links, HELD);
            check(now == null || now.selected.equals(ana), at + ": the same tap again makes no second one");
            equal(1, one.users.look().users.size(), at + ": one user");
            equal(HELD.links, one.users.look().links(ana, HELD), at + ": with their companies");
            equal("[users]", one.names(), at + ": nothing is left over");
        }
        equal("5 1", none + " " + made, "before the move nobody, after it the user");
    }

    /** The word that there are several stands before they do: a list that is lost then is never taken for a phone nobody set up. */
    private static void theAppEndsWhileTheSecondUserIsMade() {
        int old = 0, made = 0;
        for (int step = 0; step < 3; step++) for (Phone.When when : Phone.When.values()) {
            PersonUsersFileTest one = new PersonUsersFileTest();
            LocalUser ana = one.users.begin("Ana", null, HELD.links, HELD);
            UsersNow before = one.users.look();
            String at = "stopped at step " + step + " " + when;
            check(one.killed(step, when, () -> one.users.create("Ben", null)), at);
            UsersNow now = one.users.look();
            if (now.equals(before)) old++; else made++;
            check(now.equals(before) || now.users.size() == 2 && one.disk.files.containsKey(LocalUsers.SEVERAL), at + ": the old list, or both users and the mark");
            equal(HELD.links, now.links(ana, HELD), at + ": the first keeps every company");
            one.users.create("Cid", null);
            check(one.users.look().users.size() == now.users.size() + 1, at + ": and it goes on from there");
        }
        equal("8 1", old + " " + made, "only the move makes the second user");
    }

    private static void theAppEndsDuringAChange() {
        int old = 0, changed = 0;
        for (int step = 0; step < 2; step++) for (Phone.When when : Phone.When.values()) {
            PersonUsersFileTest one = new PersonUsersFileTest();
            LocalUser ana = one.both();
            UsersNow before = one.users.look();
            String at = "stopped at step " + step + " " + when;
            check(one.killed(step, when, () -> one.users.create("Cid", null)), at);
            UsersNow now = one.users.look();
            equal(HELD.links, now.links(ana, HELD), at + ": every company is still its user's");
            if (now.equals(before)) old++; else changed++;
            check(now.equals(before) || now.users.size() == 3, at + ": the old list or the new one, nothing between");
        }
        equal("5 1", old + " " + changed, "only the move makes it the new one");
    }

    /** Expected, saved, settled: wherever the app ends, a pairing that was saved is its user's after the next start. */
    private static void theAppEndsDuringAPairing() {
        int none = 0, theirs = 0;
        for (int step = 0; step < 4; step++) for (Phone.When when : Phone.When.values()) {
            PersonUsersFileTest one = new PersonUsersFileTest();
            LocalUser ana = one.both(), ben = one.users.look().users.get(1);
            HeldLinks[] saved = {HELD};
            String at = "stopped at step " + step + " " + when;
            check(one.killed(step, when, () -> {
                one.users.expect(pub("phone 3"), pub("Cedar"), prints("PC C").get(0), ben, HELD);
                saved[0] = MORE;
                one.users.settle(MORE);
            }), at);
            one.users.settle(saved[0]); // the next start
            UsersNow now = one.users.look();
            equal(HELD.links, now.links(ana, saved[0]), at + ": the other user has what they had");
            equal(Collections.emptyList(), now.unassigned(saved[0]), at + ": nobody has to be asked");
            if (saved[0] == MORE) { theirs++; equal(Arrays.asList("c3"), ids(now.links(ben, MORE)), at + ": saved, it is theirs"); } else none++;
        }
        equal("6 6", none + " " + theirs, "it is noted before it is saved");
    }

    /** Whether the app ended at that step of `work`; it is started again. */
    private boolean killed(int step, Phone.When when, Runnable work) {
        disk.killAt = disk.steps + step;
        disk.when = when;
        try { work.run(); return false; } catch (Phone.Killed end) { return true; } finally { restart(); }
    }

    private void whatAStoppedAppLeft() {
        disk.files.put(LocalUsers.NEXT, bytes("{\"v\":1,\"users\":[{"));
        equal(null, users.look(), "a list that never became one counts for nothing");
        both();
        byte[] whole = file();
        disk.files.put(LocalUsers.NEXT, bytes("{\"v\":1,\"users\":[{"));
        restart();
        equal(2, users.look().users.size(), "also beside a whole one");
        check(Arrays.equals(whole, file()), "which stays as it is");
        users.create("Cid", null);
        check(!disk.files.containsKey(LocalUsers.NEXT), "the next change takes its place");
    }

    // ------------------------------------------------------------------ a file that cannot be used

    private static void damaged() {
        broken("half of it", file -> Arrays.copyOf(file, file.length / 2));
        broken("nothing in it", file -> new byte[0]);
        broken("no object", file -> bytes("[]"));
        broken("letters that are none", file -> { file[new String(file, StandardCharsets.ISO_8859_1).indexOf("Ana")] = (byte) 0xff; return file; });
        changed("no version", all -> all.remove("v"));
        changed("version 0", all -> all.put("v", 0));
        changed("a version in words", all -> all.put("v", "1"));
        changed("no users", all -> all.remove("users"));
        changed("an empty list of users", all -> { all.put("users", new ArrayList<>()); all.put("links", new ArrayList<>()); });
        changed("a user that is none", all -> list(all, "users").set(1, "Ben"));
        changed("a user without an id", all -> rowOf(all, "users", 1).remove("id"));
        changed("an id nobody gives", all -> rowOf(all, "users", 1).put("id", "1-1-1-1-1"));
        changed("one id twice", all -> rowOf(all, "users", 1).put("id", rowOf(all, "users", 0).get("id")));
        changed("a user without a name", all -> rowOf(all, "users", 1).remove("name"));
        changed("an empty name", all -> rowOf(all, "users", 1).put("name", ""));
        changed("a picture elsewhere", all -> rowOf(all, "users", 0).put("picture", "../p1"));
        changed("a number in front", all -> rowOf(all, "users", 0).put("last", 1));
        changed("a row nobody has in front", all -> rowOf(all, "users", 0).put("last", "c9"));
        changed("another's company in front", all -> rowOf(all, "users", 1).put("last", "c1"));
        changed("nobody selected", all -> all.remove("selected"));
        changed("somebody else selected", all -> all.put("selected", "0b6f7a1e-7c1b-4f0e-9a51-0c2f3f0f7f11"));
        changed("no companies", all -> all.remove("links"));
        changed("a company that is none", all -> list(all, "links").set(1, "c2"));
        changed("a company without a row", all -> rowOf(all, "links", 1).put("row", ""));
        changed("a port that is none", all -> rowOf(all, "links", 1).put("port", 0));
        changed("half a port", all -> rowOf(all, "links", 1).put("port", 47921.5));
        changed("a port in words", all -> rowOf(all, "links", 1).put("port", "47921"));
        changed("no device id", all -> rowOf(all, "links", 1).remove("device"));
        changed("no fingerprint", all -> rowOf(all, "links", 1).remove("own"));
        changed("a short fingerprint", all -> rowOf(all, "links", 1).put("own", "ab12"));
        changed("a fingerprint in other letters", all -> rowOf(all, "links", 1).put("own", String.valueOf(rowOf(all, "links", 1).get("own")).replaceFirst(".", "X")));
        changed("a company's fingerprint that is none", all -> rowOf(all, "links", 0).put("company", "ab12"));
        changed("nobody's company", all -> rowOf(all, "links", 1).remove("user"));
        changed("a stranger's company", all -> rowOf(all, "links", 1).put("user", "0b6f7a1e-7c1b-4f0e-9a51-0c2f3f0f7f11"));
        changed("one row twice", all -> rowOf(all, "links", 1).put("row", "c1"));
        changed("one port twice", all -> rowOf(all, "links", 1).put("port", 47920));
        changed("one key and company twice", all -> { rowOf(all, "links", 1).put("own", rowOf(all, "links", 0).get("own")); rowOf(all, "links", 1).put("company", rowOf(all, "links", 0).get("company")); });
        changed("no list of pairings", all -> all.remove("notes"));
        changed("a pairing that is none", all -> list(all, "notes").add("phone 3"));
        changed("a pairing without a key", all -> list(all, "notes").add(Json.map("user", rowOf(all, "users", 0).get("id"))));
        changed("a pairing with half a fingerprint", all -> list(all, "notes").add(note(all, prints("phone 3").get(0).substring(32))));
        changed("a pairing for nobody", all -> list(all, "notes").add(Json.map("own", prints("phone 3").get(0))));
        changed("a pairing for a stranger", all -> list(all, "notes").add(Json.map("own", prints("phone 3").get(0), "user", "0b6f7a1e-7c1b-4f0e-9a51-0c2f3f0f7f11")));
        changed("one pairing twice", all -> { list(all, "notes").add(note(all, prints("phone 3").get(0))); list(all, "notes").add(note(all, prints("phone 3").get(0))); });
    }

    private interface Damage { byte[] to(byte[] file); }

    private static void changed(String what, Consumer<Map<String, Object>> change) {
        broken(what, file -> {
            Map<String, Object> all = Json.object(new String(file, StandardCharsets.UTF_8));
            change.accept(all);
            return bytes(Json.write(all));
        });
    }

    private static void broken(String what, Damage damage) {
        PersonUsersFileTest one = new PersonUsersFileTest();
        LocalUser ana = one.both();
        byte[] whole = one.file(), damaged = damage.to(whole.clone());
        check(!Arrays.equals(whole, damaged), what + " is a change");
        one.disk.files.put(LocalUsers.FILE, damaged);
        one.refusesAll(Why.DAMAGED, what, ana);
        one.disk.files.put(LocalUsers.FILE, whole);
        equal(2, one.users.look().users.size(), what + ": the whole one reads");
    }

    /** Everything says why, and nothing is written over it. */
    private void refusesAll(Why wanted, String what, LocalUser ana) {
        restart();
        Map<String, byte[]> before = new TreeMap<>(disk.files);
        equal(wanted, why(users::look), what + ": looking");
        equal(wanted, why(() -> users.begin("Ana", "p1", HELD.links, HELD)), what + ": nobody becomes the first user again");
        equal(wanted, why(() -> users.confirm(HELD.links, ana, HELD)), what + ": no company is given");
        equal(wanted, why(() -> users.expect(pub("phone 3"), pub("Cedar"), prints("PC C").get(0), ana, HELD)), what + ": no pairing is expected");
        equal(wanted, why(() -> users.settle(HELD)), what + ": and none is settled");
        equal(wanted, why(() -> users.create("Cid", null)), what + ": no user is added");
        equal(wanted, why(() -> users.select(ana)), what + ": nobody is selected");
        equal(wanted, why(() -> users.keepLast(HELD.links.get(0), ana)), what + ": no company comes in front");
        equal(wanted, why(() -> users.release("c3", MORE, HELD)), what + ": none is let go");
        untouched(before, what);
    }

    private void untouched(Map<String, byte[]> before, String what) {
        equal(before.keySet(), disk.files.keySet(), what + ": no file comes or goes");
        for (Map.Entry<String, byte[]> one : before.entrySet()) check(Arrays.equals(one.getValue(), disk.files.get(one.getKey())), what + ": and none changes");
    }

    private void newer() {
        LocalUser ana = both();
        for (String later : Arrays.asList("{\"v\":2,\"people\":{}}", "{\"v\":1.5}")) {
            disk.files.put(LocalUsers.FILE, bytes(later));
            refusesAll(Why.NEWER, "a later version's file", ana);
            Map<String, byte[]> before = new TreeMap<>(disk.files);
            equal(Why.NEWER, why(() -> users.renew("Ana", null, HELD.links, HELD)), "nobody starts over on it");
            untouched(before, "a later version's file, started over");
        }
    }

    private static void gone() {
        PersonUsersFileTest several = new PersonUsersFileTest();
        LocalUser ana = several.both();
        several.disk.files.remove(LocalUsers.FILE);
        several.refusesAll(Why.LOST, "a list that is gone, and there were several users", ana);

        PersonUsersFileTest alone = new PersonUsersFileTest();
        alone.users.begin("Ana", null, HELD.links, HELD);
        alone.disk.files.remove(LocalUsers.FILE);
        alone.restart();
        equal(null, alone.users.look(), "of one user alone: the app works as before, and they set themselves up again");
    }

    private static void theMarkCannotBeWritten() {
        Phone.TestDisk disk = new Phone.TestDisk();
        LocalUsers users = new LocalUsers(new Through(disk) {
            @Override public void write(String name, byte[] bytes) throws IOException {
                if (name.equals(LocalUsers.SEVERAL)) throw new IOException("no space left");
                super.write(name, bytes);
            }
        });
        LocalUser ana = users.begin("Ana", null, HELD.links, HELD);
        byte[] before = disk.files.get(LocalUsers.FILE);
        check(unreadable(() -> users.create("Ben", null)), "without the mark there is no second user");
        equal(Collections.singletonList(ana), new LocalUsers(disk).look().users, "the first one is there");
        check(disk.files.keySet().toString().equals("[users]") && Arrays.equals(before, disk.files.get(LocalUsers.FILE)), "and nothing was written");
    }

    // ------------------------------------------------------------------ the way back

    private void renewed() {
        equal(Why.NO_USERS, why(() -> users.renew("Ana", null, HELD.links, HELD)), "where nobody was, there is nothing to renew");
        check(disk.files.isEmpty(), "and nobody is made");
        LocalUser ana = both();
        equal(Why.HAS_USERS, why(() -> users.renew("Ana", "p1", HELD.links, HELD)), "a list that reads is not replaced");

        byte[] damaged = Arrays.copyOf(file(), file().length / 2);
        disk.files.put(LocalUsers.FILE, damaged);
        Map<String, byte[]> before = new TreeMap<>(disk.files);
        HeldLinks since = held(row(1, "phone 9", "Aster", "PC A"), row(2, "phone 2", null, "PC B"));
        equal(Why.CHANGED, why(() -> users.renew("Ana", "p1", HELD.links, since)), "only with what was shown to them");
        equal(Why.NO_NAME, why(() -> users.renew(" ", "p1", HELD.links, HELD)), "and with a name");
        untouched(before, "a way back that was refused");

        LocalUser again = users.renew("Ana", "p1", HELD.links.subList(0, 1), HELD);
        UsersNow now = new LocalUsers(disk).look();
        check(!again.id.equals(ana.id), "it is a user made anew");
        equal(Collections.singletonList(again), now.users, "alone");
        equal(Arrays.asList("c1"), ids(now.links(again, HELD)), "with what they said is theirs");
        equal(Arrays.asList("c2"), ids(now.unassigned(HELD)), "and all others nobody's");
        check(Arrays.equals(damaged, disk.files.get(LocalUsers.KEPT)), "the damaged list is kept aside as it was");

        int written = disk.steps;
        equal(again, users.renew("Ana", "p1", HELD.links.subList(0, 1), HELD), "a second tap makes no second user");
        equal(written, disk.steps, "and writes nothing");
        equal(Why.HAS_USERS, why(() -> users.renew("Ben", null, HELD.links, HELD)), "nobody else takes their place");

        disk.files.remove(LocalUsers.FILE);
        equal(Why.LOST, why(users::look), "there were several once, so a list that is gone is lost");
        LocalUser third = users.renew("Ana", null, HELD.links, HELD);
        equal(HELD.links, new LocalUsers(disk).look().links(third, HELD), "from there it leads back too");
        check(Arrays.equals(damaged, disk.files.get(LocalUsers.KEPT)), "with nothing to keep aside, what was kept stays");
        users.create("Ben", null);
        equal(2, new LocalUsers(disk).look().users.size(), "and it goes on as on any phone");
    }

    private static void theAppEndsWhileItIsRenewed() {
        int old = 0, made = 0;
        for (boolean lost : new boolean[] {false, true}) for (int step = 0; step < (lost ? 2 : 3); step++) for (Phone.When when : Phone.When.values()) {
            PersonUsersFileTest one = new PersonUsersFileTest();
            one.both();
            byte[] damaged = lost ? null : Arrays.copyOf(one.file(), one.file().length / 2);
            if (lost) one.disk.files.remove(LocalUsers.FILE); else one.disk.files.put(LocalUsers.FILE, damaged);
            String at = (lost ? "a lost list" : "a damaged list") + ", stopped at step " + step + " " + when;
            check(one.killed(step, when, () -> one.users.renew("Ana", null, HELD.links, HELD)), at);
            LocalUser made1 = null;
            Why still = why(one.users::look);
            if (still == null) { made++; made1 = one.users.look().selected; } else { old++; equal(lost ? Why.LOST : Why.DAMAGED, still, at + ": as before"); }
            LocalUser ana = one.users.renew("Ana", null, HELD.links, HELD);
            check(made1 == null || made1.equals(ana), at + ": the same tap again makes no second one");
            equal(1, one.users.look().users.size(), at + ": one user");
            equal(HELD.links, one.users.look().links(ana, HELD), at + ": with their companies");
            check(Arrays.equals(damaged, one.disk.files.get(LocalUsers.KEPT)), at + ": what was damaged is kept aside, whole");
        }
        equal("13 2", old + " " + made, "only the move makes the new list");
    }

    // ------------------------------------------------------------------ two at the same moment

    /** The page and a pairing can change it in the same moment, each on a thread of its own. */
    private static void twoChangesAtOnce() throws Exception {
        Phone.TestDisk disk = new Phone.TestDisk();
        LocalUsers users = new LocalUsers(new Through(disk) {
            @Override public void write(String name, byte[] bytes) throws IOException {
                try { Thread.sleep(2); } catch (InterruptedException end) { throw new IOException(end); }
                super.write(name, bytes);
            }
        });
        users.begin("Ana", null, HELD.links, HELD);
        equal("[]", together(20, users, users), "neither stops the other");
        equal(41, new LocalUsers(disk).look().users.size(), "and none is lost");
    }

    /** Two objects over one folder, as two pages of the app would have them, and one of them names the folder in another way. */
    private static void twoOverOneFolder() throws Exception {
        folder(own -> {
            LocalUsers one = new LocalUsers(own), other = new LocalUsers(new File(own.getParentFile(), "./" + LocalUsers.FOLDER));
            one.begin("Ana", null, HELD.links, HELD);
            equal("[]", together(60, one, other), "neither stops the other");
            equal(121, one.look().users.size(), "and none is lost");
        });
    }

    /** `rounds` new users by each on a thread of its own; what went wrong. */
    private static String together(int rounds, LocalUsers... each) throws InterruptedException {
        List<Throwable> wrong = Collections.synchronizedList(new ArrayList<>());
        List<Thread> all = new ArrayList<>();
        for (LocalUsers users : each) {
            Thread one = new Thread(() -> { for (int i = 0; i < rounds; i++) users.create("Ben", null); });
            one.setUncaughtExceptionHandler((thread, why) -> wrong.add(why));
            all.add(one);
        }
        for (Thread one : all) one.start();
        for (Thread one : all) one.join();
        return wrong.toString();
    }

    /** Whoever looks while the first two users are being made sees nobody yet or them, never a list that is gone. */
    private static void aLookInBetween() throws Exception {
        LocalUsers[] users = new LocalUsers[1];
        Meanwhile disk = new Meanwhile(new Phone.TestDisk(), () -> { users[0].begin("Ana", null, HELD.links, HELD); users[0].create("Ben", null); });
        users[0] = new LocalUsers(disk);
        equal(null, users[0].look(), "nobody yet");
        disk.other.join();
        equal(2, users[0].look().users.size(), "then both");
    }

    /** The way back, tapped twice at once, makes one user, and what was damaged is what is kept aside. */
    private static void renewedTwiceAtOnce() throws Exception {
        byte[] damaged = bytes("{\"v\":1,");
        Phone.TestDisk files = new Phone.TestDisk();
        files.files.put(LocalUsers.FILE, damaged);
        LocalUsers[] users = new LocalUsers[1];
        LocalUser[] second = new LocalUser[1];
        Meanwhile disk = new Meanwhile(files, () -> second[0] = users[0].renew("Ana", null, HELD.links, HELD));
        users[0] = new LocalUsers(disk);
        LocalUser first = users[0].renew("Ana", null, HELD.links, HELD);
        disk.other.join();
        equal(first, second[0], "both taps lead to the same user");
        equal(Collections.singletonList(first), new LocalUsers(files).look().users, "who is alone");
        check(Arrays.equals(damaged, files.files.get(LocalUsers.KEPT)), "the damaged list is kept aside, not the new one");
    }

    /** The first look at the list starts `work` on a thread of its own and leaves it the time to get ahead. */
    private static final class Meanwhile extends Through {
        private final Runnable work;
        private Thread other;
        Meanwhile(Disk disk, Runnable work) { super(disk); this.work = work; }
        @Override public byte[] read(String name) throws IOException {
            byte[] found = super.read(name);
            if (!name.equals(LocalUsers.FILE) || other != null) return found;
            other = new Thread(work);
            other.start();
            try { other.join(300); } catch (InterruptedException end) { throw new IOException(end); }
            return found;
        }
    }

    /** A disk behind another one. */
    private static class Through implements Disk {
        private final Disk disk;
        Through(Disk disk) { this.disk = disk; }
        @Override public byte[] read(String name) throws IOException { return disk.read(name); }
        @Override public void write(String name, byte[] bytes) throws IOException { disk.write(name, bytes); }
        @Override public void move(String from, String to) throws IOException { disk.move(from, to); }
        @Override public void delete(String name) throws IOException { disk.delete(name); }
        @Override public void append(String name, byte[] bytes) throws IOException { disk.append(name, bytes); }
        @Override public Disk within(String name) { return disk.within(name); }
    }

    private void whatWouldNotReadIsNotWritten() {
        LocalUser ana = both();
        byte[] before = file();
        HeldLinks odd = held(row(1, "phone 1", "Aster", "PC A"), row(2, "phone 2", null, "PC B"), new HeldLinks.Saved("c3", 47922, "dev_\ud800", pub("phone 3"), prints("PC C")));
        check(unwritten(() -> users.confirm(odd.links, ana, odd)), "half a letter in a device id does not survive the file");
        check(Arrays.equals(before, file()) && users.look().users.contains(ana), "so the list before it stands");
        PersonUsersFileTest alone = new PersonUsersFileTest();
        check(unwritten(() -> alone.users.begin("Ana", null, odd.links, odd)), "nor does a first list have it");
        check(alone.disk.files.isEmpty(), "and nothing is written");
    }

    private static boolean unwritten(Runnable step) {
        try { step.run(); return false; } catch (IllegalStateException expected) { return true; }
    }

    // ------------------------------------------------------------------ the file's parts

    private static byte[] bytes(String text) { return text.getBytes(StandardCharsets.UTF_8); }
    @SuppressWarnings("unchecked") private static List<Object> list(Map<String, Object> all, String name) { return (List<Object>) all.get(name); }
    @SuppressWarnings("unchecked") private static Map<String, Object> rowOf(Map<String, Object> all, String list, int at) { return (Map<String, Object>) list(all, list).get(at); }
    private static Map<String, Object> note(Map<String, Object> all, String own) { return Json.map("own", own, "user", rowOf(all, "users", 0).get("id")); }
}
