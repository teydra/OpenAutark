// Owns: the phone's one screen between agents of two companies (OneScreen): the first keeps it for its job, the other hears that the
// phone is busy and gets it once that job ended, went quiet or its company left.
// Never: two jobs of one company (UseState, MoonWay), or a device test.
package com.teydralab.autark.android.phoneuse;

public final class OneScreenTest {
    private static int checks;

    public static void main(String[] args) {
        Object a = "a", b = "b";
        long t = 1_000_000;

        OneScreen screen = new OneScreen();
        check(screen.begins(a, "job", t), "a free phone takes the first step");
        check(!screen.begins(b, "job", t), "a second company waits while the step runs, also with the same job name");
        screen.ends(a, "job", t + 10);
        check(!screen.begins(b, "other", t + 20), "between two steps the job keeps the screen");
        check(screen.begins(a, "second", t + 20), "its own company's next job is not the concern of this rule");
        screen.ends(a, "second", t + 30);
        check(screen.holds(a) && !screen.holds(b), "what is kept by a job's name is the holder's");
        screen.over(b, "job");
        check(!screen.begins(b, "other", t + 40), "another company's end word frees nothing");
        screen.over(a, "job");
        check(!screen.begins(b, "other", t + 40), "one of its two jobs still goes on");
        screen.over(a, "second");
        check(screen.begins(b, "other", t + 50), "both ended: the next company has it at once");
        check(!screen.begins(a, "job", t + 60), "and now the first one waits");

        screen = new OneScreen();
        screen.begins(a, "job", t);
        check(!screen.begins(b, "other", t + OneScreen.QUIET_MS * 3), "a step that still runs is never cut off, however long it takes");
        screen.ends(a, "job", t + OneScreen.QUIET_MS * 3);
        long quiet = t + OneScreen.QUIET_MS * 3;
        screen.alive(a, "job", quiet + 50_000);
        check(!screen.begins(b, "other", quiet + OneScreen.QUIET_MS), "a job that says it goes on keeps it");
        check(screen.begins(b, "other", quiet + 50_000 + OneScreen.QUIET_MS), "a job whose end never came frees it after a minute");
        screen.ends(a, "job", quiet + 200_000);
        screen.gone(a);
        check(!screen.begins(a, "job", quiet + 111_000), "a late word of the one before changes nothing for the new one");

        screen.gone(b);
        check(screen.begins(a, null, quiet + 111_000), "a company that left the phone holds nothing; a step without a job counts too");
        screen.ends(a, null, quiet + 111_000);
        check(!screen.begins(b, "job", quiet + 112_000) && screen.begins(b, "job", quiet + 111_000 + OneScreen.QUIET_MS), "it ends by being quiet");
        System.out.println("PASS one screen: " + checks + " checks");
    }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError("check " + checks + " failed: " + what);
    }
}
