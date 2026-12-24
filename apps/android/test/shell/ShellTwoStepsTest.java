package com.teydralab.autark.android.shell;

/** Full access without a fingerprint takes both steps, the second one from a hand on the phone, in one attempt (14.1.4). */
public final class ShellTwoStepsTest {
    private static final String FINGER = "touch 3", KEY = "key 25 of 5";
    private static int checks;

    public static void main(String[] args) {
        ShellTwoSteps two = first();
        check(two.step() == ShellTwoSteps.Step.HOLD && two.down(FINGER, true, 1_000), "after the lock a finger begins the hold");
        two.still(FINGER, true);
        check(two.left(1_000) == 3 && two.left(1_001) == 3 && two.left(2_000) == 2 && two.left(3_999) == 1 && two.left(9_000) == 1, "the button counts 3, 2, 1");
        check(!two.done(3_999) && two.holding(), "a moment before three seconds nothing is on");
        check(two.done(4_000), "three seconds are enough");
        check(!two.done(4_001) && two.step() == ShellTwoSteps.Step.NONE && !two.holding(), "once, and the attempt is used up");
        check(!two.down(FINGER, true, 5_000) && !two.done(20_000), "the next one needs the lock again");

        two = first();
        check(two.down(KEY, true, 0) && two.done(3_000), "a volume key does the same");

        // One step alone
        two = new ShellTwoSteps();
        check(!two.down(FINGER, true, 0) && !two.done(120_000), "a hold without the first step");
        two.ask(0);
        check(two.step() == ShellTwoSteps.Step.ASK && !two.down(FINGER, true, 0) && !two.done(10_000), "the question of a phone without a lock is not its answer");
        two = first();
        check(!two.done(119_999) && two.late(120_000), "the first step without the second");

        // What no hand did: an agent's touch, a key an app or debugging sent
        two = first();
        check(!two.down(FINGER, false, 0) && !two.holding() && !two.done(30_000), "a touch no hand made begins nothing");
        two.still(FINGER, true);
        check(!two.done(30_000), "and nothing that follows it makes it one");
        check(two.down(FINGER, true, 1_000), "a hand may try again");
        two.still(FINGER, false);
        check(!two.done(4_000), "a hold goes on by the same hand only");
        two = first();
        two.down(FINGER, true, 0);
        two.still("touch 4", true);
        check(!two.done(3_000), "another screen's touch is not the same hand");
        two = first();
        two.down(FINGER, true, 0);
        check(!two.down(KEY, false, 2_900) && !two.done(3_000), "a sent key beside the finger ends the hold");
        two = first();
        two.down("key 24 of 5", true, 0);
        check(!two.down(KEY, true, 100) && !two.done(3_100), "both volume keys are Android's own shortcut, not this one");

        // An agent on the phone: it may have done the first step, and waits for a person's hand on a volume key
        two = new ShellTwoSteps();
        check(two.begin(50_000, 0) && two.begin(50_000, 48_000) && !two.begin(50_000, 48_001) && !two.begin(50_000, 50_000), "an agent's own tap begins nothing, one of long ago is in nobody's way");
        check(two.begin(50_000, 40_000) && !two.agent(60_000), "before the first step there is nothing to end");
        two.first(55_000);
        check(!two.agent(0) && !two.agent(40_000) && !two.agent(50_000), "what it did before the attempt does not count");
        check(two.agent(50_001) && two.agent(54_000), "what it did during the first step does, although that one is over");
        two.down(KEY, true, 56_000);
        check(two.agent(57_000), "and during the hold");
        check(two.agent(56_500) && two.agent(58_900), "a step of it that is still running is now, at every look");
        two.end();
        check(!two.agent(57_000) && !two.done(59_000), "said once, and the attempt is over");
        two = first();
        check(two.agent(1), "a first step nobody asked for has no time before it");

        // Let go
        two = first();
        two.down(FINGER, true, 0);
        check(two.up() && !two.done(3_000), "let go too early");
        check(!two.up(), "said once");
        check(two.down(FINGER, true, 5_000) && !two.done(7_999) && two.done(8_000), "the next hold begins at zero");

        // Too slow
        two = first();
        check(!two.late(119_999) && two.late(120_000) && !two.down(FINGER, true, 120_000), "after two minutes the first step no longer counts");
        two = first();
        check(two.down(FINGER, true, 119_900) && !two.late(121_000) && two.done(122_900), "a hold that began in time may end");
        two = first();
        two.down(FINGER, true, 119_900);
        two.up();
        check(two.late(120_000), "let go after the two minutes, it is over");
        two = new ShellTwoSteps();
        two.ask(0);
        check(two.late(120_000), "the question runs out too");
        two.end();
        check(!two.late(120_000) && two.step() == ShellTwoSteps.Step.NONE, "nothing is late when nothing was begun");

        // Cancelled
        two = first();
        two.down(FINGER, true, 0);
        two.end();
        check(!two.done(3_000) && !two.down(FINGER, true, 3_100), "cancelled during the hold");
        System.out.println("ShellTwoStepsTest: " + checks + " checks passed");
    }

    /** The screen lock was answered at 0. */
    private static ShellTwoSteps first() {
        ShellTwoSteps two = new ShellTwoSteps();
        two.first(0);
        return two;
    }

    private static void check(boolean good, String what) {
        if (!good) throw new AssertionError(what);
        checks += 1;
    }
}
