// Owns: host checks of RelockRule – a phone the AI opened is locked again at every end (run over, ✕ and Pause, the screen off,
// the PC silent, the app restarted, a run cancelled in the middle of the unlocking step), a lock Android swallowed is asked for
// again, and a phone the person unlocked stays as they left it. Never: a device test (Relock, the emulator proof).
package com.teydralab.autark.android.phoneuse;

public final class RelockRuleTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** A phone found locked, which run "a" unlocked with a step that ended at 1 000; Android showed it open at 1 500. */
    private static RelockRule unlockedByAi() {
        RelockRule rule = new RelockRule();
        rule.step("a", 500);
        rule.touches(true);
        check(rule.seen(true, 700) == RelockRule.Who.NOBODY, "still locked while the pattern is drawn");
        rule.touched(1_000);
        check(!rule.holding() && rule.watching(1_200), "nothing is held yet, but the next look is due");
        check(rule.seen(false, 1_500) == RelockRule.Who.AI, "gone right after the AI's step: the AI's unlock");
        check(rule.unlocked(1_700) == RelockRule.Who.NOBODY, "Android's own word for the same unlock changes nothing");
        check(rule.opened() && rule.holding() && !rule.due(2_000), "open while the run works");
        return rule;
    }

    private static void locksUntilSeen(RelockRule rule, long now, String end) {
        check(rule.due(now) && rule.due(now + 1_000), end + ": locked, and asked again while Android did not");
        check(rule.seen(false, now + 1_500) == RelockRule.Who.NOBODY && rule.due(now + 1_500), end + ": an open phone is not taken for the person's");
        rule.seen(true, now + 2_000);
        check(!rule.due(now + 3_000) && !rule.holding() && !rule.watching(now + 3_000), end + ": done once the lock screen was seen");
    }

    public static void main(String[] args) {
        RelockRule rule = unlockedByAi();
        check(!rule.over("b") && !rule.due(3_000), "another run's end does not lock this run's phone");
        check(rule.over("a"), "the run's end locks at once");
        locksUntilSeen(rule, 3_000, "run over");

        rule = unlockedByAi();
        check(rule.end(), "✕ and Pause lock at once");
        locksUntilSeen(rule, 3_000, "ended by the person");

        rule = unlockedByAi();
        rule.dark();
        locksUntilSeen(rule, 3_000, "screen off with Android's lock delay");

        rule = unlockedByAi();
        for (long now = 20_000; now <= 200_000; now += 20_000) {
            rule.alive("a", now);
            check(!rule.due(now + 19_999), "the PC's signs of life keep a thinking agent's phone open");
        }
        rule.alive("b", 230_000);
        check(!rule.due(259_999) && rule.due(260_000), "another run's sign does not count; a minute of silence locks");
        rule.alive("a", 260_500);
        locksUntilSeen(rule, 261_000, "PC gone, and its late sign changes nothing");

        rule = unlockedByAi();
        rule.step("b", 30_000);
        rule.alive("a", 80_000);
        check(!rule.over("a") && rule.due(90_000), "the run that stepped last holds the phone");

        // the run is cancelled while the last dots of the pattern are drawn: what that step still opens is locked at once
        rule = new RelockRule();
        rule.step("a", 500);
        rule.touches(true);
        check(!rule.over("a") && !rule.due(600), "still locked: nothing to lock");
        check(rule.watching(600), "but watched");
        check(rule.seen(false, 900) == RelockRule.Who.AI && rule.due(900), "opened after the run's end: locked at once");
        rule.step("a", 1_000);
        locksUntilSeen(rule, 1_100, "cancelled in the middle, and one more step of the same run");

        // ✕, Pause or the switch for agents (UseService.halt) in the middle of the unlocking step: nothing is held yet, and it still locks
        rule = new RelockRule();
        rule.step("a", 500);
        rule.touches(true);
        check(!rule.end() && rule.watching(600), "nothing to lock yet, but watched");
        rule.touched(1_000);
        check(rule.seen(false, 1_200) == RelockRule.Who.AI && rule.due(1_200), "what that step still opens is locked at once");
        locksUntilSeen(rule, 1_300, "switched off in the middle");
        // the same with something held: the end is due at once, and the step's own word of its touch, which comes after it, undoes nothing
        rule = new RelockRule();
        rule.step("a", 500);
        rule.covered(true);
        check(rule.end(), "lit under the cover: put out at once");
        rule.touches(true);
        rule.touched(1_000);
        check(rule.seen(false, 1_200) == RelockRule.Who.AI && rule.due(1_200), "a touch told after the end still locks what it opened");
        rule.covered(false);
        locksUntilSeen(rule, 1_300, "a late word of the step");

        // the app was ended by Android and came back
        rule = new RelockRule();
        rule.left();
        locksUntilSeen(rule, 100, "service restarted");

        // the person's own unlock
        rule = new RelockRule();
        rule.step("a", 500);
        rule.touches(true);
        rule.touched(1_000);
        rule.seen(true, 2_000);
        check(!rule.watching(4_001), "the window after the step is over");
        check(rule.unlocked(4_001) == RelockRule.Who.PERSON, "later than that it is the person");
        check(!rule.holding() && !rule.over("a") && !rule.due(100_000), "their phone stays open");
        rule.step("a", 101_000);
        rule.touches(false);
        rule.touched(102_000);
        check(rule.seen(false, 102_100) == RelockRule.Who.NOBODY && !rule.over("a"), "steps on an open phone hold nothing");

        rule = unlockedByAi();
        rule.dark();
        check(rule.unlocked(9_000) == RelockRule.Who.PERSON && !rule.due(9_000), "screen off, then the person unlocks before a look: theirs");
        rule = unlockedByAi();
        rule.over("a");
        rule.seen(true, 5_000);
        check(rule.unlocked(9_000) == RelockRule.Who.PERSON && !rule.due(200_000), "locked again, then the person unlocks: theirs");

        // under the black cover the phone is still locked, or has no lock screen at all
        rule = new RelockRule();
        rule.step("a", 500);
        rule.covered(true);
        rule.seen(true, 600);
        check(rule.holding() && !rule.opened() && !rule.due(1_000), "lit under the cover: held");
        check(rule.over("a") && rule.due(2_000), "the run's end puts it out");
        rule.seen(true, 2_100);
        check(rule.due(2_100), "a lit lock screen under the cover is not the end of it");
        rule.covered(false);
        check(!rule.due(2_200) && !rule.watching(2_200), "off once the cover is away");
        rule = new RelockRule();
        rule.step("a", 500);
        rule.covered(true);
        rule.seen(true, 600);
        check(rule.unlocked(9_000) == RelockRule.Who.PERSON, "the person unlocks beneath the cover: theirs");
        rule = new RelockRule();
        rule.step("a", 500);
        rule.covered(true);
        check(rule.unlocked(600) == RelockRule.Who.NOBODY, "a phone without a lock screen: Android's word at the wake is nobody's unlock");

        System.out.println("RelockRuleTest: " + assertions + " assertions passed");
    }
}
