// Changes of My ID's notes that could not be written: when they are tried again, in which order they count, and when a file that cannot be read
// goes aside. The notes alone, on one clock; the running app is in PersonHealTest.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.PersonHealTest.all;
import static com.teydralab.autark.android.person.PersonHealTest.aside;
import static com.teydralab.autark.android.person.PersonHealTest.bytes;
import static com.teydralab.autark.android.person.PersonHealTest.file;
import static com.teydralab.autark.android.person.PersonHealTest.same;
import static com.teydralab.autark.android.person.PersonHealTest.stands;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

public final class PersonMissedTest {
    private static final byte[] BROKEN = bytes("{\"v\":1,\"number\":\"the");

    public static void main(String[] args) throws Exception {
        Map<String, Runnable> tests = new LinkedHashMap<>();
        tests.put("tried again after 5, 10, 20, 40, 80 and 160 seconds, then every five minutes", PersonMissedTest::tries);
        tests.put("nothing runs while nothing is missing", PersonMissedTest::nothing);
        tests.put("a lost file goes aside after an hour of tries, and the new one has what was known and what waited", PersonMissedTest::lost);
        tests.put("one good read starts the hour again", PersonMissedTest::again);
        tests.put("the whole disk is silent: nothing goes aside", PersonMissedTest::silent);
        tests.put("the move fails or the disk is full while a file goes aside: it stays, and is tried again", PersonMissedTest::back);
        tests.put("the app is killed at every step of going aside", PersonMissedTest::killed);
        tests.put("what waits counts in the order it happened", PersonMissedTest::order);
        tests.put("what waits when My ID stops is written after its next start", PersonMissedTest::stops);
        tests.put("a change that does not wait says so and leaves the file", PersonMissedTest::unnamed);
        List<Map<String, Object>> own = new ArrayList<>();
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("missed", own, one -> tests.get(PersonLineTest.text(one, "name")).run());
        PersonLineTest.ended("person missed");
    }

    /** The notes of a linked phone while My ID runs; its clock begins at 0. */
    private static final class Held implements Missed.Healing {
        final Phone.TestDisk disk = new Phone.TestDisk();
        final Time time = new Time(0);
        final Notes notes = new Notes(disk);
        final Object linked;
        int written;
        /** The record beside the notes cannot be read either. */
        boolean away;

        Held() {
            check(notes.change(PersonHealTest::linked), "a phone that is linked");
            linked = all(stands(disk));
            notes.hold(time, this);
        }
        @Override public void sure() { if (away) throw new IllegalStateException("the disk does not answer"); }
        @Override public void written() { written++; }

        void until(long seconds) { time.until(seconds * 1_000); }
        boolean hears(long at) { return notes.change("heard", kept -> kept.heard.put("laptop", at)); }
        Long heard() { return stands(disk).heard.get("laptop"); }
    }

    private static void tries() {
        Held held = new Held();
        List<Long> tries = new ArrayList<>();
        held.time.moves = at -> tries.add(at / 1_000);
        held.disk.full = true;
        check(held.hears(1), "it counts from now on");
        equal(1L, held.notes.read().heard.get("laptop"), "and is read as if it stood there");
        held.until(1_216);
        equal(Arrays.asList(5L, 15L, 35L, 75L, 155L, 315L, 615L, 915L, 1_215L, 1_216L), tries, "when it is tried, and the end");
        held.disk.full = false;
        held.until(1_514);
        equal(null, held.heard(), "not before its time");
        held.until(1_515);
        equal(1L, held.heard(), "then it stands there");
        equal(held.linked, all(stands(held.disk)), "beside all the rest");
        equal(1, held.written, "it is said once");
        equal(0, held.time.waiting(), "and nothing runs on");
        held.disk.full = true;
        held.hears(2);
        held.disk.full = false;
        held.until(1_519);
        equal(1L, held.heard(), "the next one waits too");
        held.until(1_520);
        equal(2L, held.heard(), "and begins with five seconds again");
        held.disk.full = true;
        held.hears(3);
        held.disk.full = false;
        check(held.notes.change("number", kept -> kept.number = "another number"), "another change works");
        equal(Arrays.asList(3L, "another number"), Arrays.asList(held.heard(), stands(held.disk).number), "it takes along what waited");
        held.until(1_521);
        equal(3, held.written, "that is said too");
        equal(0, held.time.waiting(), "and nothing is left to try");
    }

    private static void nothing() {
        Held held = new Held();
        held.notes.read();
        check(held.hears(1), "a change that works");
        int steps = held.disk.steps;
        check(!held.hears(1), "the same again is no change");
        equal(steps, held.disk.steps, "and writes nothing");
        equal(0, held.time.waiting(), "no timer");
        held.until(3_600);
        equal(0, held.written, "nothing to say");
    }

    private static void lost() {
        Held held = new Held();
        held.disk.files.put(Notes.FILE, BROKEN);
        check(held.hears(1), "it waits");
        equal(held.linked, all(held.notes.read()), "what was read before still counts");
        held.until(3_614);
        same(BROKEN, file(held.disk), "for an hour it stays where it is");
        same(null, aside(held.disk), "nothing goes aside");
        equal(0, held.written, "and nothing is said");
        held.until(3_616);
        same(BROKEN, aside(held.disk), "then it goes aside, whole");
        equal(held.linked, all(stands(held.disk)), "the new one has all that was known");
        equal(1L, held.heard(), "and what waited");
        equal(1, held.written, "it is said once");
        equal(0, held.time.waiting(), "and nothing runs on");
        check(!held.disk.files.containsKey(Notes.NEXT), "no half file stays");

        Held looks = new Held();
        byte[] good = file(looks.disk);
        looks.disk.files.put(Notes.FILE, BROKEN);
        equal(looks.linked, all(looks.notes.read()), "somebody only looks");
        looks.until(3_616);
        same(BROKEN, aside(looks.disk), "that is enough to get it back");
        same(good, file(looks.disk), "byte for byte as it was before");
    }

    private static void again() {
        Held held = new Held();
        held.disk.mute = Notes.FILE;
        held.hears(1);
        held.until(3_000);
        held.disk.mute = null;
        equal(held.linked, all(held.notes.read()), "it can be read once");
        held.disk.mute = Notes.FILE;
        held.until(3_000 + 3_540);
        same(null, aside(held.disk), "59 minutes later it still stands where it was");
        held.until(3_000 + 4_000);
        check(aside(held.disk) != null, "after another hour it is lost");
        equal(held.linked, all(stands(held.disk)), "and nothing of it");

        Held full = new Held();
        full.disk.full = true;
        full.hears(1);
        full.until(1_400);
        full.disk.full = false;
        full.disk.mute = Notes.FILE;
        full.until(1_515 + 3_599);
        same(null, aside(full.disk), "the hour begins with the first try that could not read");
        full.until(1_515 + 3_601);
        check(aside(full.disk) != null, "and ends an hour later");
    }

    private static void silent() {
        Held held = new Held();
        byte[] file = file(held.disk);
        held.disk.silent = true;
        held.away = true;
        held.hears(1);
        held.until(5 * 3_600);
        same(file, file(held.disk), "after five hours");
        same(null, aside(held.disk), "nothing went aside");
        held.disk.silent = false;
        held.until(5 * 3_600 + 300);
        equal(held.linked, all(stands(held.disk)), "the disk answers again");
        equal(1L, held.heard(), "and what waited stands there");
        same(null, aside(held.disk), "still nothing went aside");
    }

    private static void back() {
        Held held = new Held();
        held.disk.files.put(Notes.FILE, BROKEN);
        held.hears(1);
        held.disk.failAt = held.disk.steps + 2;
        held.until(3_616);
        equal(-1, held.disk.failAt, "the last of the three steps failed");
        same(BROKEN, file(held.disk), "the file is back in its place");
        same(null, aside(held.disk), "and not aside");
        check(!held.disk.files.containsKey(Notes.NEXT), "no half file stays");
        byte[] older = bytes("an older one");
        held.disk.files.put(Notes.ASIDE, older);
        held.disk.full = true;
        held.until(7_200);
        same(older, aside(held.disk), "what lies aside stays there");
        same(BROKEN, file(held.disk), "a full disk changes nothing");
        equal(held.linked, all(held.notes.read()), "and nothing is forgotten");
        held.disk.full = false;
        held.disk.failAt = held.disk.steps + 1;
        held.until(7_300);
        equal(-1, held.disk.failAt, "the move of the file itself failed");
        same(older, aside(held.disk), "what lies aside stays there");
        same(BROKEN, file(held.disk), "and does not take the place of the file");
        check(!held.disk.files.containsKey(Notes.NEXT), "no half file stays");
        held.until(7_600);
        same(BROKEN, aside(held.disk), "then it goes aside");
        equal(held.linked, all(stands(held.disk)), "and the new one has all that was known");
        equal(1L, held.heard(), "and what waited");
    }

    private static void killed() {
        int stays = 0, went = 0;
        for (int at = 0; at < 3; at++) {
            for (Phone.When when : Phone.When.values()) {
                Held held = new Held();
                held.disk.files.put(Notes.FILE, BROKEN);
                held.hears(1);
                held.until(3_614);
                held.disk.killAt = held.disk.steps + at;
                held.disk.when = when;
                boolean ended = false;
                try { held.until(3_616); } catch (Phone.Killed now) { ended = true; }
                String how = "killed at step " + at + ", " + when;
                check(ended, how);
                held.disk.killAt = -1;
                Notes.Kept next = new Notes(held.disk).read();
                if (aside(held.disk) == null) {
                    same(BROKEN, file(held.disk), how + ": the file still stands there");
                    stays++;
                } else {
                    same(BROKEN, aside(held.disk), how + ": it lies aside");
                    equal(held.linked, all(next), how + ": the next start knows it all");
                    equal(held.linked, all(stands(held.disk)), how + ": and it is in its place");
                    went++;
                }
            }
        }
        equal("5 and 4", stays + " and " + went, "before and after the file goes aside");

        Phone.TestDisk disk = new Phone.TestDisk();
        disk.files.put(Notes.NEXT, BROKEN);
        equal(null, new Notes(disk).read().number, "half of the first file is no file");
        check(new Notes(disk).change(PersonHealTest::linked), "the next one is written");
        disk.files.put(Notes.NEXT, bytes("{\"v\":1,\"number\":\"another\"}"));
        equal("the number", new Notes(disk).read().number, "where a file stands, only that one counts");
    }

    private static void order() {
        Held held = new Held();
        Consumer<Notes.Kept> has = kept -> { for (List<String> knows : kept.knows.values()) if (!knows.contains("tablet")) knows.add("tablet"); };
        held.disk.full = true;
        held.notes.change("have tablet", has);
        held.notes.change("signed one", kept -> kept.knows.put("one", new ArrayList<>()));
        Map<String, List<String>> knows = new LinkedHashMap<>();
        knows.put("a removal", Arrays.asList("office", "tablet"));
        knows.put("one", Collections.emptyList());
        equal(knows, held.notes.read().knows, "what the tablet said before a removal says nothing about it");
        held.notes.change("have tablet", has);
        knows.put("one", Collections.singletonList("tablet"));
        equal(knows, held.notes.read().knows, "said again, it does");
        held.disk.full = false;
        held.until(5);
        equal(knows, stands(held.disk).knows, "and so it is written");
    }

    private static void stops() {
        Held held = new Held();
        held.disk.stuck = Notes.FILE;
        held.hears(1);
        held.notes.rest();
        equal(0, held.time.waiting(), "no timer after the stop");
        held.disk.mute = Notes.FILE;
        held.notes.read();
        equal(0, held.time.waiting(), "nor after a look that fails");
        held.disk.mute = held.disk.stuck = null;
        held.until(3_600);
        equal(null, held.heard(), "nothing is tried");
        held.notes.hold(held.time, held);
        held.until(3_604);
        equal(null, held.heard(), "My ID runs again");
        held.until(3_605);
        equal(1L, held.heard(), "and writes it");
        equal(held.linked, all(stands(held.disk)), "beside all the rest");
        held.disk.stuck = Notes.FILE;
        held.hears(2);
        held.disk.stuck = null;
        held.notes.rest();
        equal(2L, held.heard(), "a stop tries once more");
        equal(0, held.time.waiting(), "and leaves no timer");
        held.notes.hold(held.time, held);
        held.disk.stuck = Notes.FILE;
        held.hears(3);
        held.notes.rest();
        held.disk.stuck = null;
        check(held.notes.change(kept -> kept.number = "another number"), "a change after the stop works");
        equal(3L, held.heard(), "it takes along what waited");
        equal(0, held.time.waiting(), "and sets no timer");
    }

    private static void unnamed() {
        Held held = new Held();
        byte[] file = file(held.disk);
        held.disk.mute = Notes.FILE;
        check(!held.notes.change(kept -> kept.heard.put("laptop", 1L)), "it says that nothing was noted");
        equal(null, held.notes.read().heard.get("laptop"), "and nothing reads it");
        held.disk.mute = null;
        held.until(3_600);
        same(file, file(held.disk), "the file");
        held.notes.rest();
        held.disk.mute = Notes.FILE;
        check(!held.hears(1), "after the stop no change waits");
        held.disk.mute = null;
        same(file, file(held.disk), "the file after the stop");
        equal(null, held.notes.read().heard.get("laptop"), "and nothing reads it");
    }
}
