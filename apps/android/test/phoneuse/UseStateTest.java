// Owns: host checks of who has the phone (UseState, owner 10.11.2026 16:18, 15.11.2026 F16, 20.11.2026): only the
// person's buttons change it – Pause → holds until Continue; ✕ → no further step of that job (waiting ones too), a new
// job may use the phone; the person's ✓ to the AI's question opens the job again; a touch on the screen has no state to
// change (there is no touch-pause); the refusals the AI reads are facts with a next step, no "do not".
// Never: a device test (the bubble and Android's touch events are checked on a phone).
package com.teydralab.autark.android.phoneuse;

public final class UseStateTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String code(UseState.Refusal refusal) { return refusal == null ? "run" : refusal.code; }

    public static void main(String[] args) {
        explicitPauseThenContinue();
        endStopsTheJobForGood();
        stepWithoutJob();
        lateStepOfEndedJobAfterNewerJob();
        personPauseHolds();
        agreedOpensTheJob();
        refusalsAreFacts();
        System.out.println("UseStateTest: " + assertions + " assertions passed");
    }

    private static void personPauseHolds() {
        UseState s = new UseState();
        s.step("run_l");
        check(s.pause(), "the person's Pause");
        check(code(s.step("run_l")).equals("paused"), "Pause holds however long");
        check(code(s.step("run_other")).equals("paused"), "also for another job: the person has the phone");
        check(s.resume() && code(s.step("run_l")).equals("run"), "Continue lifts it");
        UseState e = new UseState();
        e.step("run_n");
        e.end();
        check(!e.pause() && !e.resume(), "ended stays ended: Pause and Continue change nothing");
        check(code(e.step("run_n")).equals("ended"), "its steps stay refused");
    }

    private static void agreedOpensTheJob() {
        UseState s = new UseState();
        s.step("run_o");
        s.pause();
        s.agreed("run_o");
        check(s.acting() && code(s.step("run_o")).equals("run"), "✓ to the AI's question ends the person's Pause for that job");
        s.end();
        check(code(s.step("run_o")).equals("ended"), "✕ ends the job");
        s.agreed("run_o");
        check(code(s.step("run_o")).equals("run"), "✓ after ✕ opens that job again");
    }

    private static void refusalsAreFacts() {
        UseState s = new UseState();
        s.step("run_q");
        s.pause();
        String held = s.midStep().message;
        s.end();
        String cut = s.midStep().message;
        for (String text : new String[] { UseState.PAUSED_PERSON, UseState.ENDED, held, cut }) {
            String lower = text.toLowerCase(java.util.Locale.ROOT);
            check(!lower.contains("do not") && !lower.contains("don't") && !lower.contains("never"), "a fact, no prohibition: " + text);
            check(text.contains(" I ") || text.startsWith("I "), "in the AI's own voice: " + text);
            check(!lower.contains("touch"), "no refusal speaks of a touch of the person: " + text);
        }
    }

    private static void explicitPauseThenContinue() {
        UseState s = new UseState();
        s.step("run_e");
        check(s.pause(), "the person's Pause");
        check(s.mode() == UseState.Mode.PAUSED, "paused by the person");
        UseState.Refusal r = s.step("run_e");
        check(code(r).equals("paused") && r.message.contains("Pause") && r.message.contains("Continue"), "the AI reads why and what lifts it");
        check(!s.pause(), "Pause twice changes nothing");
        check(s.resume(), "Continue");
        check(!s.resume(), "Continue while active changes nothing");
        check(code(s.step("run_e")).equals("run"), "the job goes on");
    }

    private static void endStopsTheJobForGood() {
        UseState s = new UseState();
        s.step("run_f");
        check(s.end(), "✕");
        check(!s.acting(), "the running step stops");
        check(code(s.midStep()).equals("ended"), "a cut step says ended");
        for (int i = 1; i <= 5; i++) check(code(s.step("run_f")).equals("ended"), "every further step of that job is refused (" + i + ")");
        check(code(s.step("run_f")).equals("ended"), "also much later: ✕ is for good for that job");
        check(!s.resume(), "Continue does not undo ✕");
        check(code(s.step("run_g")).equals("run"), "a new job may use the phone");
        UseState p = new UseState();
        p.step("run_h");
        p.pause();
        check(p.end(), "✕ while paused");
        check(code(p.step("run_h")).equals("ended"), "ended, not paused");
    }

    /** Einfach-Runde 2 point 30: every PC from 0.3.6 on names its run, phones assume 0.3.21 – no session guess for steps without
     *  one: a step without a job is one job of its own, ended until the person's ✓, however long it waits. */
    private static void stepWithoutJob() {
        UseState s = new UseState();
        s.step(null);
        s.end();
        check(code(s.step(null)).equals("ended"), "a step without a job after ✕: refused");
        check(code(s.step("")).equals("ended"), "no job and an empty job are the same one");
        check(code(s.step("run_x")).equals("run"), "a named job may run");
        s.agreed(null);
        check(code(s.step(null)).equals("run"), "✓ opens it again");
    }

    // Konrad's repro 10.11.2026 21:16: A, ✕, B, then a late step of A was let through.
    private static void lateStepOfEndedJobAfterNewerJob() {
        UseState s = new UseState();
        s.step("A");
        s.end();
        check(code(s.step("A")).equals("ended"), "A right after ✕ is refused");
        check(code(s.step("B")).equals("run"), "a new job B may run");
        check(code(s.step("A")).equals("ended"), "a late step of A stays refused after B");
        check(code(s.step("B")).equals("run"), "B goes on");
        check(s.mode() == UseState.Mode.ACTIVE, "A's refusal does not touch B's state");
        s.end();
        check(code(s.step("B")).equals("ended") && code(s.step("A")).equals("ended"), "both ended jobs stay refused");
        check(code(s.step("C")).equals("run"), "a third job may run");
        UseState many = new UseState();
        many.step("first"); many.end();
        for (int i = 0; i < UseState.ENDED_KEPT - 1; i++) { many.step("job" + i); many.end(); }
        check(code(many.step("first")).equals("ended"), "the oldest of ENDED_KEPT ended jobs is still refused");
    }

}
