package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.add;
import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.People.listOf;
import static com.teydralab.autark.android.person.People.pub;
import static com.teydralab.autark.android.person.People.said;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.IntFunction;

/**
 * What it costs this phone to read what another device sends ("My ID"), as the desktop's test/unit/person/looks.test.ts: the library is
 * asked only about signatures that would count, and after too many wrong ones not at all. The calls are counted here, never the time.
 */
public final class PersonLooksTest {
    /** What a list of wrong ones may cost: with the eleventh it is over, and an `add` has two signatures. */
    private static final int MOST = 2 * (Taking.MAX_WRONG + 1);
    /** A signature of the right shape that is not the one it should be. */
    private static final String NONE = People.sign("X", "another text");

    public static void main(String[] args) {
        whatWouldNotCount();
        onlyWrongOnes();
        theEleventhEndsIt();
        belowAWrongStep();
        answersToOneThatJoins();
        aFirstList();
        aStrangerWithALongWay();
        aLongWay();
        System.out.println("PersonLooksTest: " + People.assertions + " assertions");
    }

    private static void whatWouldNotCount() {
        DeviceList held = listOf(said("R:A A+B"));
        for (String[] who : new String[][] { { "R2", "B", "of another person" }, { "R", "X", "signed by nobody of this one" } }) {
            People.Asked asked = new People.Asked();
            Taking.Taken got = take(held, each(Taking.MAX_ENTRIES, i -> wrong(add(who[0], who[1], "other " + i))), asked);
            check(got.list == held && got.refused == 0 && !got.stopped, who[2] + ": left out");
            equal(0, asked.looks, who[2] + ": looks");
        }
    }

    private static void onlyWrongOnes() {
        DeviceList held = listOf(said("R:A A+B"));
        List<Object> adds = each(198, i -> wrong(add("R", "B", "made up " + i)));
        List<Object> removals = each(396, i -> wrong(names("made up " + i / 2, "nobody " + i % 2)));
        List<Object> byOne = each(Taking.MAX_ENTRIES, i -> wrong(names("B", "nobody " + i)));
        for (List<Object> given : List.of(adds, all(adds, removals), all(removals, adds), byOne)) {
            People.Asked asked = new People.Asked();
            Taking.Taken got = take(held, given, asked);
            check(got.list == held && got.stopped, "nothing of it is taken, and it ends");
            equal(Taking.MAX_WRONG + 1, got.refused, "with the eleventh");
            check(asked.looks <= MOST, "looks: " + asked.looks);
        }
    }

    /** Ten wrong ones are left out and the rest is taken; the eleventh ends it, and what was right by then stays. */
    private static void theEleventhEndsIt() {
        DeviceList held = listOf(said("R:A A+B"));
        List<Object> good = all(each(198, i -> add("R", "B", "made up " + i)), each(388, i -> names("made up " + i % 8, "nobody " + i)));
        List<Object> bad = each(Taking.MAX_WRONG + 1, i -> wrong(names("made up 9", "nobody " + i)));
        List<Object> behind = said("B-A");
        Taking.Taken got = take(held, all(good, bad, behind), new People.Asked());
        check(got.stopped, "it ends");
        equal(Taking.MAX_WRONG + 1, got.refused, "with the eleventh");
        equal(all(maps(held), good), maps(got.list), "all that was right, and not the one behind the eleventh");
        equal(maps(take(held, good, new People.Asked()).list), maps(got.list), "the same as from a list with only those");
        People.Asked asked = new People.Asked();
        Taking.Taken again = take(got.list, all(good, bad, behind), asked);
        check(again.list == got.list && again.stopped, "the same list again brings nothing");
        check(asked.looks <= MOST, "and costs only the wrong ones: " + asked.looks);
        Taking.Taken ten = take(got.list, all(good, bad.subList(1, bad.size()), behind), new People.Asked());
        check(ten.refused == Taking.MAX_WRONG && !ten.stopped && !ten.list.standing().in.contains(pub("A")), "one less, and the one behind them is taken");
    }

    private static void belowAWrongStep() {
        DeviceList held = listOf(said("R:A A+B"));
        List<Object> given = all(each(199, i -> add("R", "W", "below " + i)), each(199, i -> names("below " + i, "nobody " + i)));
        given.add(names("W", "A"));
        given.add(wrongYes(add("R", "B", "W")));
        People.Asked asked = new People.Asked();
        Taking.Taken got = take(held, given, asked);
        check(got.list == held && got.refused == 1 && !got.stopped, "nothing below a wrong step is in");
        check(asked.looks <= 2, "nor looked at: " + asked.looks);
    }

    /** What other devices answer costs nothing when it would not change whether this one joins, and little when it is wrong. */
    private static void answersToOneThatJoins() {
        DeviceList list = listOf(said("R:A A+B A+C C+N"));
        List<Object> adds = each(190, i -> add("R", "B", "made up " + i));
        List<Object> wrongs = new ArrayList<>();
        for (Object one : adds) wrongs.add(wrong(one));
        People.Asked asked = new People.Asked();
        check(joins(list, asked, adds, wrongs, said("A-B")).list == list, "it joins");
        equal(0, asked.looks, "nothing in it could change that");
        List<Object> lies = each(40, i -> wrong(People.remove("R", "A", List.of("C", "nobody " + i), List.of())));
        check(joins(list, asked, lies, lies).list == list, "a false word stops nobody");
        check(asked.looks <= 2 * MOST, "looks: " + asked.looks);
        equal(Taking.NoJoin.REMOVED, joins(list, asked, lies, said("A-C")).why, "and the true one after them counts");
    }

    private static Taking.Joining joins(DeviceList list, Verify verify, Object... told) { return Taking.joinList(list, pub("N"), pub("C"), null, List.of(told), verify); }

    private static void aFirstList() {
        List<Object> list = said("R:A A+B A+N");
        List<Object> lies = each(100, i -> wrong(add("R", "B", "made up " + i)));
        equal(maps(listOf(list)), maps(first(all(lies.subList(0, Taking.MAX_WRONG), list), new People.Asked())), "ten wrong ones are left out");
        for (List<Object> given : List.of(all(lies, list), all(list, lies), all(each(100, i -> wrong(People.open("R", "made up " + i))), list))) {
            People.Asked asked = new People.Asked();
            check(first(given, asked) == null, "with too many wrong ones there is none");
            check(asked.looks <= MOST + 2 * list.size(), "looks: " + asked.looks);
        }
    }

    private static DeviceList first(Object given, Verify verify) { return Taking.firstList(given, pub("R"), pub("N"), pub("A"), verify); }

    /** A stranger who says that this device is out cannot keep it busy. */
    private static void aStrangerWithALongWay() {
        DeviceList held = listOf(said("R:A A+B A+C"));
        List<Object> beside = all(said("R:A"), each(196, i -> add("R", "B", "beside " + i)));
        hears(held, "X", beside, names("X", "C"), 0, "his chain does not reach him");
        hears(held, "X", all(beside, List.of(wrongYes(add("R", "A", "X")))), names("X", "C"), 1, "right steps beside his way are not looked at first");
        List<Object> down = said("R:A");
        down.add(wrongYes(add("R", "A", "line 0")));
        for (int i = 1; i <= 196; i++) down.add(add("R", "line " + (i - 1), "line " + i));
        Collections.reverse(down);
        hears(held, "line 196", down, names("line 196", "C"), 1, "nor steps below the wrong one");
        hears(held, "B", beside, wrong(names("B", "C")), 1, "the removal comes before the rest");
    }

    private static void hears(DeviceList held, String from, List<Object> chain, Object removal, int looks, String what) {
        People.Asked asked = new People.Asked();
        check(hear(held, from, chain, removal, asked) == null, "nothing changes: " + what);
        equal(looks, asked.looks, what);
    }

    /** Longer than an honest device lets it get, and heard all the same: a thief's devices do not ask that. */
    private static void aLongWay() {
        DeviceList held = listOf(said("R:A A+B A+C"));
        int steps = Entry.MAX_DEVICES - 4;
        List<Object> chain = said("R:A");
        for (int i = 1; i <= steps; i++) chain.add(add("R", i == 1 ? "B" : "line " + (i - 1), "line " + i));
        check(steps > 6 * PersonProof.MAX_LINKS, "far longer than the server takes");
        People.Asked asked = new People.Asked();
        DeviceList got = hear(held, "B", chain, names("line " + steps, "C"), asked);
        check(got != null && !got.standing().in.contains(pub("C")), "C is out");
        equal(2 * steps + 1, asked.looks, "every step, once");
    }

    private static DeviceList hear(DeviceList held, String from, List<Object> chain, Object removal, Verify verify) {
        return Taking.hear(held, pub("C"), pub(from), Json.map("chain", chain, "removal", removal), verify);
    }

    // ------------------------------------------------------------------ helpers

    private static Taking.Taken take(DeviceList held, List<Object> given, Verify verify) { return Taking.take(held, pub("A"), pub("B"), given, verify); }

    /** `by` removes one other. */
    private static Map<String, Object> names(String by, String other) { return People.remove("R", by, List.of(other), List.of()); }
    private static Map<String, Object> wrong(Object entry) { return with(entry, "sig"); }
    private static Map<String, Object> wrongYes(Object entry) { return with(entry, "yes"); }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> with(Object entry, String field) {
        Map<String, Object> other = new HashMap<>((Map<String, Object>) entry);
        other.put(field, NONE);
        return other;
    }

    private static List<Object> each(int n, IntFunction<Object> make) {
        List<Object> made = new ArrayList<>();
        for (int i = 0; i < n; i++) made.add(make.apply(i));
        return made;
    }

    @SafeVarargs
    private static List<Object> all(List<Object>... parts) {
        List<Object> all = new ArrayList<>();
        for (List<Object> part : parts) all.addAll(part);
        return all;
    }

    private static List<Object> maps(DeviceList list) { return each(list.entries.size(), i -> list.entries.get(i).map()); }
}
