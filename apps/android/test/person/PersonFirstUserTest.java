// Owns: executable checks of the person who uses a phone without a company (FirstUser) – name, picture and accepted terms after a restart, the
// same tap twice, another name, an app that ends at any step, a list that is damaged or newer, and the person as another device says them.
// Never: whose a company is and the list's own file (PersonLocalUsersTest, PersonUsersFileTest).
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.TreeSet;

public final class PersonFirstUserTest {
    private static final String ONE = "data:image/png;base64,ONE", TWO = "data:image/png;base64,TWO";

    private final Phone.TestDisk disk = new Phone.TestDisk();
    private long now = 1_000;
    private FirstUser user = again();

    /** The app starts anew over the same disk. */
    private FirstUser again() { return user = new FirstUser(disk, new LocalUsers(disk), () -> now); }

    public static void main(String[] args) {
        new PersonFirstUserTest().begins();
        new PersonFirstUserTest().renames();
        new PersonFirstUserTest().adopts();
        new PersonFirstUserTest().adoptsUndated();
        new PersonFirstUserTest().adoptsLater();
        inForm();
        new PersonFirstUserTest().terms();
        new PersonFirstUserTest().refuses();
        new PersonFirstUserTest().unusable();
        theAppEnds(false);
        theAppEnds(true);
        theAppEndsAdopting();
        System.out.println("person first user: " + People.assertions + " checks");
    }

    private void is(String name, String picture, String why) {
        FirstUser.Shown shown = again().shown();
        check(shown != null, why + ": somebody");
        equal(name, shown.name, why);
        equal(picture, shown.picture, why + ": picture");
    }

    private void begins() {
        equal(null, user.shown(), "a fresh phone");
        user.begin("  Mia ", ONE);
        is("Mia", ONE, "set up");
        user.begin("Mia", ONE);
        is("Mia", ONE, "the same tap again");
        equal("There are users on this phone already.", FirstUser.tried(() -> user.begin("Noa", ONE)), "somebody else");
        is("Mia", ONE, "the first stays");
        UsersNow now = new LocalUsers(disk).look();
        equal(1, now.users.size(), "one user");
        equal(1, now.unassigned(Rows.held(Rows.row(1, "phone 1", "Aster", "PC A"))).size(), "a company that comes is nobody's until asked");
    }

    private void renames() {
        user.rename("Mia", null);
        is("Mia", null, "in a My ID without a user the user begins here");
        String id = new LocalUsers(disk).look().selected.id;
        user.rename("Mia B", ONE);
        is("Mia B", ONE, "a picture");
        user.rename("Mia C", TWO);
        is("Mia C", TWO, "another picture");
        equal(new TreeSet<>(java.util.Arrays.asList("edited", "pictureB", "users")), new TreeSet<>(disk.files.keySet()), "the old picture is gone");
        user.rename("Mia D", TWO);
        is("Mia D", TWO, "only the name");
        user.rename("Mia D", null);
        is("Mia D", null, "no picture");
        equal(new TreeSet<>(java.util.Arrays.asList("edited", "users")), new TreeSet<>(disk.files.keySet()), "no picture stays behind");
        equal(id, new LocalUsers(disk).look().selected.id, "the same person");
        equal(id, new LocalUsers(disk).look().users.get(0).id, "in the same place");
    }

    private static Profile said(String name, long at, String picture) {
        return Profile.of(Json.object(Json.write(Json.map("name", name, "at", at, "digest", picture == null ? null : digest(picture)))));
    }
    private static String digest(String picture) { return Crypto.hex(Crypto.sha256(Crypto.utf8(picture))); }

    private void adopts() {
        equal(true, user.adopt(said("Mia", 500, ONE), null), "nobody here yet: the name at once, the picture is wanted");
        is("Mia", null, "the name does not wait");
        String id = new LocalUsers(disk).look().selected.id;
        equal(true, user.adopt(said("Mia", 500, ONE), null), "still wanted after a restart");
        equal(false, user.adopt(said("Mia", 500, ONE), ONE), "here it is");
        is("Mia", ONE, "the picture comes later");
        int writes = disk.steps;
        equal(false, user.adopt(said("Mia", 500, ONE), null), "the same again");
        equal(writes, disk.steps, "writes nothing");
        equal(false, user.adopt(said("Noa", 499, null), null), "an older one");
        equal(false, user.adopt(said("Noa", 500, null), null), "another one of the same moment");
        is("Mia", ONE, "changes nothing");
        equal(true, user.adopt(said("Mia B", 600, TWO), null), "a later one");
        is("Mia B", ONE, "the picture before stays until the new one is here");
        equal(false, user.adopt(said("Mia B", 600, TWO), TWO), "the new one");
        is("Mia B", TWO, "both are new");
        equal(false, user.adopt(said("Mia B", 700, null), null), "no picture any more");
        is("Mia B", null, "then none is shown");
        equal(id, new LocalUsers(disk).look().selected.id, "the same person");
    }

    private void adoptsUndated() {
        equal(true, user.adopt(said("Mia", 1, ONE), null), "without a known time it fills the blank");
        equal(false, user.adopt(said("Mia", 1, ONE), ONE), "and its picture");
        user.adopt(said("Noa", 1, null), null);
        user.adopt(said("Mia", 1, TWO), TWO);
        user.adopt(said("Mia", 1, null), null);
        is("Mia", ONE, "another PC without one replaces neither");
        disk.files.remove(FirstUser.EDITED);
        user.adopt(said("Noa", 1, TWO), TWO);
        is("Mia", ONE, "nor in a user from before the time was kept");
        user.adopt(said("Mia B", 2_000, null), null);
        is("Mia B", null, "a dated change does");
    }

    private void adoptsLater() {
        user.begin("Mia", ONE);
        equal(false, user.adopt(said("Noa", 999, null), null), "older than what was said here");
        is("Mia", ONE, "what the person said here stays");
        user.adopt(said("Noa", 5_000, null), null);
        is("Noa", null, "a later change from another device");
        user.rename("Mia C", null); // this phone's clock still says 1,000
        user.adopt(said("Noa", 5_000, null), null);
        is("Mia C", null, "the last word was said here, also when the other clock is ahead");
        now = 9_000;
        user.rename("Mia D", null);
        user.adopt(said("Noa", 8_999, null), null);
        is("Mia D", null, "and with this phone's own time");
        disk.files.put(LocalUsers.FILE, new String(disk.files.get(LocalUsers.FILE), StandardCharsets.UTF_8).replaceFirst("\"v\":1", "\"v\":2").getBytes(StandardCharsets.UTF_8));
        check(FirstUser.tried(() -> again().adopt(said("Noa", 10_000, null), null)) != null, "a list of a newer app stays as it is");
    }

    private static void inForm() {
        check(said("Mia", 1, null) != null && said("Mia", 1, ONE) != null, "in form");
        for (Object name : new Object[] {null, 5, "", " ", " Mia", "Mia ", "Mi\na", String.join("", Collections.nCopies(121, "a"))})
            equal(null, Profile.of(Json.map("name", name, "at", 5)), "no name: " + name);
        for (Object at : new Object[] {null, "5", 0, -5, 1.5, 1e300, Double.NaN}) equal(null, Profile.of(Json.map("name", "Mia", "at", at)), "no time: " + at);
        for (Object digest : new Object[] {5, "", "abc", digest(ONE).toUpperCase(java.util.Locale.ROOT)})
            equal(null, Profile.of(Json.map("name", "Mia", "at", 5, "digest", digest)), "no digest: " + digest);
        for (Object none : new Object[] {null, "Mia", Collections.emptyList(), Collections.emptyMap()}) equal(null, Profile.of(none), "no person: " + none);
    }

    /** At each step: the one before or the new one, and the same word again brings the new one, whole. */
    private static void theAppEndsAdopting() {
        for (int at = 0, stops = 0; ; at++) {
            PersonFirstUserTest one = new PersonFirstUserTest();
            one.user.begin("Mia", ONE);
            one.disk.steps = 0;
            one.disk.killAt = at;
            boolean ended = false;
            try { one.user.adopt(said("Noa", 2_000, TWO), TWO); } catch (Error | RuntimeException stopped) { ended = true; }
            one.disk.killAt = -1;
            FirstUser.Shown shown = one.again().shown();
            String is = shown.name + " " + shown.picture;
            check(is.equals("Mia " + ONE) || is.equals("Noa " + TWO), "whole after step " + at + ": " + is);
            one.user.adopt(said("Noa", 2_000, TWO), TWO);
            one.is("Noa", TWO, "it comes again after step " + at);
            one.user.adopt(said("Noa", 1_999, null), null);
            one.is("Noa", TWO, "with its time after step " + at);
            if (!ended) { check(stops > 2, "the app ended at several steps: " + stops); return; }
            stops++;
        }
    }

    private void terms() {
        equal(0, user.terms(), "none yet");
        user.accept(2);
        equal(2, again().terms(), "after a restart");
        user.accept(1);
        equal(2, again().terms(), "an older one changes nothing");
        equal(null, user.shown(), "terms make nobody a user");
        disk.files.put(FirstUser.TERMS, "x".getBytes(StandardCharsets.UTF_8));
        equal(0, again().terms(), "unreadable: asked again");
    }

    private void refuses() {
        equal("Enter a name.", FirstUser.tried(() -> user.begin("  ", null)), "no name");
        equal("This picture can't be used.", FirstUser.tried(() -> user.begin("Mia", "https://openautark.com/a.png")), "no picture of ours");
        equal(null, again().shown(), "nobody was set up");
        disk.full = true;
        equal(PersonPage.WRONG, FirstUser.tried(() -> user.begin("Mia", ONE)), "a full disk");
        disk.full = false;
        equal(null, again().shown(), "still nobody");
        equal(null, FirstUser.tried(() -> user.begin("Mia", ONE)), "and then it works");
        is("Mia", ONE, "set up");
        disk.files.remove("pictureA");
        is("Mia", null, "a picture that is gone is none");
    }

    private void unusable() {
        user.begin("Mia", null);
        disk.files.put(LocalUsers.FILE, "{".getBytes(StandardCharsets.UTF_8));
        equal(null, again().shown(), "a damaged list");
        user.begin("Mia", ONE);
        is("Mia", ONE, "set up again");
        disk.files.put(LocalUsers.FILE, new String(disk.files.get(LocalUsers.FILE), StandardCharsets.UTF_8).replaceFirst("\"v\":1", "\"v\":2").getBytes(StandardCharsets.UTF_8));
        String newer = new String(disk.files.get(LocalUsers.FILE), StandardCharsets.UTF_8);
        equal(null, again().shown(), "a list of a newer app");
        check(FirstUser.tried(() -> user.begin("Mia", ONE)).startsWith("A newer version of Autark"), "says so");
        equal(newer, new String(disk.files.get(LocalUsers.FILE), StandardCharsets.UTF_8), "and stays as it is");
    }

    /** At each step of making or changing the person: afterwards there is the one before or the new one, never a name with a wrong picture. */
    private static void theAppEnds(boolean renames) {
        int stops = 0;
        for (int at = 0; ; at++) {
            PersonFirstUserTest one = new PersonFirstUserTest();
            if (renames) one.user.begin("Mia", ONE);
            one.disk.steps = 0;
            one.disk.killAt = at;
            boolean ended = false;
            try { if (renames) one.user.rename("Noa", TWO); else one.user.begin("Noa", TWO); } catch (Error | RuntimeException stopped) { ended = true; }
            one.disk.killAt = -1;
            FirstUser.Shown shown = one.again().shown();
            if (shown != null && shown.name.equals("Noa")) equal(TWO, shown.picture, "the new one, whole, after step " + at);
            else if (renames) equal("Mia " + ONE, shown.name + " " + shown.picture, "the one before, whole, after step " + at);
            else equal(null, shown, "nobody yet after step " + at);
            if (!ended) break;
            stops++;
            if (renames) one.user.rename("Noa", TWO); else one.user.begin("Noa", TWO);
            one.is("Noa", TWO, "the same tap after the restart");
        }
        check(stops > 2, "the app ended at several steps: " + stops);
    }
}
