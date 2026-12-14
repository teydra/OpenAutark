// Owns: executable checks of the phone's anonymous usage count (owner 25.11.2026, README › What Autark counts): at most one
// count per UTC hour however often the app comes to the front, none without use, none with the switch off (and the stored
// hour dropped), `dev` and `d<k>` (days used of the last 7, 08.12.2026) only on the first count of a UTC day, the days kept
// only on the phone, a request that carries exactly the allowed fields and no identifier, nothing without a counter
// address, and a lost count that is neither retried nor remembered.
// Never: claims how Android delivers the network or the lifecycle (a phone checks that).
package com.teydralab.autark.android.usage;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class UsageCounterTest {
    private static int assertions;
    private static final long T0 = Instant.parse("2026-11-25T15:20:00Z").toEpochMilli();

    private static final class Rig {
        final Map<String, String> prefs = new HashMap<>();
        final List<String[]> posts = new ArrayList<>();
        long now = T0;
        int status = 200;
        boolean fail;
        final UsageCounter counter;

        Rig(String project, String key) {
            UsageCounter.Store store = new UsageCounter.Store() {
                @Override public String get(String name) { return prefs.get(name); }
                @Override public void put(String name, String value) { if (value == null) prefs.remove(name); else prefs.put(name, value); }
            };
            counter = new UsageCounter(store, (url, body) -> { posts.add(new String[] { url, body }); if (fail) throw new java.io.IOException("offline"); return status; }, () -> now, Runnable::run, project, key);
        }

        Rig() { this("autark-feedback-7", "AIzaSyExampleExampleExampleExample00000"); }
    }

    public static void main(String[] args) {
        oneCountPerHour();
        noUseNoCount();
        switchOff();
        oneValueWithThePc();
        devOnlyOnTheFirstCountOfTheDay();
        daysUsedOfTheLastSeven();
        olderAndDamagedState();
        theRequestIsExactlyTheInterface();
        withoutACounterNothingIsSent();
        aLostCountIsDroppedNotRetried();
        signalPieces();
        anEmulatorCountsNothing();
        System.out.println(assertions + " usage count assertions passed.");
    }

    private static void oneCountPerHour() {
        Rig r = new Rig();
        for (int i = 0; i < 20; i++) r.counter.touch();
        same(1, r.posts.size(), "twenty comebacks to the front in one hour send one count");
        same("2026-11-25T15", r.prefs.get(UsageCounter.HOUR), "the hour is the one string kept");
        r.now = T0 + 30 * 60_000L;
        r.counter.touch();
        same(1, r.posts.size(), "still the same UTC hour (15:50)");
        r.now = T0 + 41 * 60_000L;
        r.counter.touch();
        r.counter.touch();
        same(2, r.posts.size(), "16:01 is the next hour: one more");
        check(r.posts.get(1)[1].contains("/use/2026-11-25-android-16\""), "the hour is in the counter's name");
    }

    private static void noUseNoCount() {
        Rig r = new Rig();
        r.now = T0 + 5 * 3_600_000L;
        same(0, r.posts.size(), "time passing without the app in front sends nothing");
        same(null, r.prefs.get(UsageCounter.HOUR), "and keeps nothing");
    }

    private static void switchOff() {
        Rig r = new Rig();
        check(r.counter.on(), "on by default");
        r.counter.touch();
        check(r.prefs.get(UsageCounter.HOUR) != null, "an hour is kept");
        r.counter.set(false);
        same(null, r.prefs.get(UsageCounter.HOUR), "off drops the stored hour at once");
        r.now = T0 + 2 * 3_600_000L;
        r.counter.touch();
        same(1, r.posts.size(), "off sends nothing");
        r.counter.set(true);
        r.counter.touch();
        same(2, r.posts.size(), "on again counts again");
        Rig off = new Rig();
        off.prefs.put(UsageCounter.ON, "0");
        off.counter.touch();
        same(0, off.posts.size(), "a phone that has it off never sends");
    }

    /** 10.12.2026: the phone's switch is a copy of the PC's one value: adopt follows it, a tick or an old 'off' is pending until carried. */
    private static void oneValueWithThePc() {
        Rig fresh = new Rig();
        check(fresh.counter.on() && !fresh.counter.pending(), "a new phone: on by default, nothing to carry over (the default is unchanged)");
        fresh.counter.adopt(false);
        check(!fresh.counter.on() && !fresh.counter.pending(), "off on another device: the phone follows and has nothing pending");
        fresh.counter.touch();
        same(0, fresh.posts.size(), "off on another device: this phone sends no count");
        fresh.counter.adopt(true);
        fresh.counter.touch();
        same(1, fresh.posts.size(), "on again: it counts again");
        Rig older = new Rig();
        older.prefs.put(UsageCounter.ON, "0"); // an 'off' from before the shared value
        check(older.counter.pending(), "an old off is to be carried over to the PC once");
        older.counter.adopt(false);
        check(!older.counter.pending(), "carried: no longer pending");
        older.counter.adopt(true);
        check(older.counter.on() && !older.counter.pending(), "later turned on at the PC: the phone follows, the old off does not come back");
        Rig tick = new Rig();
        tick.counter.set(true);
        check(tick.counter.pending(), "a tick on the phone's first screen is pending, also when it is on");
        tick.counter.adopt(true);
        check(!tick.counter.pending(), "and carried");
    }

    private static void devOnlyOnTheFirstCountOfTheDay() {
        Rig r = new Rig();
        r.counter.touch();
        r.now = T0 + 3_600_000L;
        r.counter.touch();
        r.now = T0 + 2 * 3_600_000L;
        r.counter.touch();
        r.now = Instant.parse("2026-11-26T08:05:00Z").toEpochMilli();
        r.counter.touch();
        List<Boolean> dev = new ArrayList<>();
        for (String[] post : r.posts) dev.add(post[1].contains("\"dev\""));
        same("[true, false, false, true]", dev.toString(), "`dev` on the first count of each UTC day only");
    }

    /** The `d` field of a post's body ("-" when it has none). */
    private static String number(String[] post) {
        java.util.regex.Matcher field = java.util.regex.Pattern.compile("\"fieldPath\":\"(d\\d+)\"").matcher(post[1]);
        return field.find() ? field.group(1) : "-";
    }

    private static String lastNumber(Rig r) {
        return number(r.posts.get(r.posts.size() - 1));
    }

    private static String numbers(Rig r) {
        List<String> all = new ArrayList<>();
        for (String[] post : r.posts) all.add(number(post));
        return String.join(" ", all);
    }

    private static void use(Rig r, String utc) {
        r.now = Instant.parse(utc).toEpochMilli();
        r.counter.touch();
    }

    private static void daysUsedOfTheLastSeven() {
        Rig r = new Rig();
        use(r, "2026-12-01T23:59:00Z");
        use(r, "2026-12-02T00:01:00Z"); // UTC midnight starts the next day
        use(r, "2026-12-05T09:00:00Z"); // not used on the 3rd and 4th
        same("d1 d2 d3", numbers(r), "only days with a use count");
        same("2026-12-05T09 2026-12-02 2026-12-01", r.prefs.get(UsageCounter.HOUR), "hour and earlier days, newest first");
        for (int day = 6; day <= 14; day++) use(r, String.format("2026-12-%02dT09:00:00Z", day));
        same("d1 d2 d3 d4 d5 d5 d5 d6 d7 d7 d7 d7", numbers(r), "never more than 7; days fall out of the window");
        same("2026-12-14T09 2026-12-13 2026-12-12 2026-12-11 2026-12-10 2026-12-09 2026-12-08", r.prefs.get(UsageCounter.HOUR), "at most 6 earlier days are kept");
        use(r, "2026-12-14T10:00:00Z");
        same("-", lastNumber(r), "a later count of the day carries no number");
        use(r, "2026-12-28T09:00:00Z");
        same("d1", lastNumber(r), "two weeks away: today alone");
        same("2026-12-28T09", r.prefs.get(UsageCounter.HOUR), "the old days are dropped");
        r.status = 503;
        use(r, "2026-12-29T09:00:00Z");
        r.status = 200;
        use(r, "2026-12-30T09:00:00Z");
        same("d2", lastNumber(r), "a day on which no count got through is not among them");
        r.counter.set(false);
        same(null, r.prefs.get(UsageCounter.HOUR), "off drops the days with the hour");
    }

    private static void olderAndDamagedState() {
        Rig old = new Rig();
        old.prefs.put(UsageCounter.HOUR, "2026-12-07T15");
        use(old, "2026-12-08T09:00:00Z");
        same("d2", numbers(old), "an older app's stored hour is one used day");
        Rig damaged = new Rig();
        damaged.prefs.put(UsageCounter.HOUR, "2026-12-07T15 2026-12-0");
        use(damaged, "2026-12-08T09:00:00Z");
        same("d1", numbers(damaged), "a damaged value counts as today alone");
        Rig back = new Rig();
        back.prefs.put(UsageCounter.HOUR, "2026-12-20T09 2026-12-19 2026-12-06");
        use(back, "2026-12-08T09:00:00Z");
        same("d2", numbers(back), "after a clock set back, later days do not count");
        same("2026-12-08T09 2026-12-06", back.prefs.get(UsageCounter.HOUR), "and are dropped");
    }

    private static void theRequestIsExactlyTheInterface() {
        Rig r = new Rig();
        r.counter.touch();
        String[] post = r.posts.get(0);
        same("https://firestore.googleapis.com/v1/projects/autark-feedback-7/databases/(default)/documents:commit?key=AIzaSyExampleExampleExampleExample00000", post[0], "Firestore's commit with the shipped key");
        same("{\"writes\":[{\"transform\":{\"document\":\"projects/autark-feedback-7/databases/(default)/documents/use/2026-11-25-android-15\","
            + "\"fieldTransforms\":[{\"fieldPath\":\"n\",\"increment\":{\"integerValue\":\"1\"}},{\"fieldPath\":\"dev\",\"increment\":{\"integerValue\":\"1\"}},"
            + "{\"fieldPath\":\"d1\",\"increment\":{\"integerValue\":\"1\"}}]}}]}", post[1], "n +1, dev +1 and d1 +1, nothing else");
        for (String forbidden : new String[] { "version", "device", "install", "locale", "language", "company", "agent", "user", "model", "manufacturer" })
            check(!post[1].toLowerCase().contains(forbidden), "the body has no \"" + forbidden + "\"");
    }

    private static void withoutACounterNothingIsSent() {
        Rig r = new Rig(null, null);
        r.counter.touch();
        same(0, r.posts.size(), "no counter address, no request");
    }

    private static void aLostCountIsDroppedNotRetried() {
        Rig r = new Rig();
        r.status = 403;
        for (int i = 0; i < 5; i++) r.counter.touch();
        same(1, r.posts.size(), "an answer other than 200: no retry in the same hour");
        same(null, r.prefs.get(UsageCounter.HOUR), "and nothing remembered");
        r.now = T0 + 3_600_000L;
        r.fail = true;
        r.counter.touch();
        same(2, r.posts.size(), "the next hour tries again; an exception is swallowed");
        same(null, r.prefs.get(UsageCounter.HOUR), "still nothing remembered");
    }

    private static void signalPieces() {
        same("2026-01-02T03", UsageSignal.hourKey(Instant.parse("2026-01-02T03:59:59Z").toEpochMilli()), "UTC hour key");
        same("2026-11-25-android-07", UsageSignal.documentId("2026-11-25T07"), "document id");
        check(UsageSignal.firstOfDay("2026-11-25T07", null), "first ever");
        check(UsageSignal.firstOfDay("2026-11-25T07", "2026-11-24T23"), "a new day");
        check(!UsageSignal.firstOfDay("2026-11-25T07", "2026-11-25T01"), "the same day");
        same(7, UsageSignal.WINDOW, "seven days");
        same("[2026-11-25T07]", Arrays.toString(UsageSignal.readState(" 2026-11-25T07\n")), "a stored hour (an older app) is read trimmed");
        same("[2026-11-25T07, 2026-11-24]", Arrays.toString(UsageSignal.readState("2026-11-25T07 2026-11-24")), "hour and earlier days");
        for (String damaged : new String[] { "hello", "", "2026-11-25", "2026-11-25T07 yesterday", "2026-11-25T07 2026-11-2" })
            same(null, UsageSignal.readState(damaged), "a damaged one is nothing: " + damaged);
        same("[2027-01-02, 2026-12-31, 2026-12-27]",
            UsageSignal.daysUsed("2027-01-02T00", new String[] { "2026-12-31T23", "2026-12-27", "2026-12-26", "2027-01-05" }).toString(),
            "27.12 is the 7th day back, 26.12 the 8th, a day after today does not count");
        same("{\"writes\":[{\"transform\":{\"document\":\"projects/p/databases/(default)/documents/use/2026-11-25-android-07\","
            + "\"fieldTransforms\":[{\"fieldPath\":\"n\",\"increment\":{\"integerValue\":\"1\"}}]}}]}", UsageSignal.body("p", "2026-11-25T07", 0), "a later count is n alone");
    }

    /** 22.4.13: our test emulators counted as new Android devices; an emulator is a test device and counts nothing. */
    private static void anEmulatorCountsNothing() {
        check(UsageCounter.emulator("ranchu", "google/sdk_gphone64_x86_64/emu64xa:14/UE1A.230829.036/10872946:userdebug/dev-keys"), "the Android emulator (ranchu)");
        check(UsageCounter.emulator("goldfish", "generic/sdk/generic:7.1.1/NYC/1:eng/test-keys"), "the old emulator (goldfish)");
        check(UsageCounter.emulator("vbox86", "generic/vbox86p/vbox86p:9/PI/1:userdebug/test-keys"), "a generic build");
        check(!UsageCounter.emulator("qcom", "samsung/dm1qxxx/dm1q:14/UP1A.231005.007/S911BXXU3BWK5:user/release-keys"), "a Galaxy S23 counts");
        check(!UsageCounter.emulator("samsungexynos9810", "samsung/starltexx/starlte:10/QP1A.190711.020/G960FXXUHFVG4:user/release-keys"), "a Galaxy S9 counts");
        check(!UsageCounter.emulator(null, null), "nothing known: a phone");
    }

    private static void same(Object expected, Object actual, String what) {
        assertions++;
        if (expected == null ? actual != null : !expected.equals(actual)) throw new AssertionError(what + ": expected <" + expected + "> but was <" + actual + ">");
    }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
