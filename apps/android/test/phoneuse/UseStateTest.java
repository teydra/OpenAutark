// Owns: host checks of who has the phone (UseState, owner 10.11.2026 16:18, 15.11.2026 F16, 20.11.2026): only the
// person's buttons change it – Pause → holds until Continue; ✕ → no further step of that job (waiting ones too), a new
// job may use the phone; the person's ✓ to the AI's question opens the job again; a touch on the screen has no state to
// change (there is no touch-pause); the refusals the AI reads are facts with a next step, no "do not".
// Never: a device test (the bubble and Android's touch events are checked on a phone).
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

public final class UseStateTest {
    private static int assertions;
    private static final Object PC = new Object();
    private static UseState.Run run(String job) { return new UseState.Run(PC, job); }

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String code(UseState.Refusal refusal) { return refusal == null ? "run" : refusal.code; }

    public static void main(String[] args) throws Exception {
        readDoesNotTakeOver();
        explicitPauseThenContinue();
        protectsPhoneJobsAcrossSteps();
        onlyTheCurrentOwnerCanFinish();
        completionAndAdmissionAreAtomic();
        endStopsTheJobForGood();
        stepWithoutJob();
        lateStepOfEndedJobAfterNewerJob();
        personPauseHolds();
        agreedOpensTheJob();
        refusalsAreFacts();
        aLineBindsToItsHolder();
        aWaitHoldsAFreeBubble();
        thePhonesSwitchSaysSo();
        System.out.println("UseStateTest: " + assertions + " assertions passed");
    }

    /** A phone.wait's read (3.4.13) takes the bubble when no run holds it – the PC's idle "done" let it go while the AI waits for the person. */
    private static void aWaitHoldsAFreeBubble() {
        UseState state = new UseState();
        UseState.Run a = run("run_a");
        UseState.Run b = run("run_b");
        List<Boolean> shown = new ArrayList<>();
        check(state.holdForWait(a, shown::add) && state.ownsBubble(a) && shown.size() == 1 && !shown.get(0), "a wait's read takes a free bubble for its run, as a new owner");
        check(state.holdForWait(a, shown::add) && shown.size() == 1, "the holder's next read changes nothing");
        state.finished(a, () -> {});
        check(!state.ownsBubble(a) && state.holdForWait(a, shown::add) && state.ownsBubble(a) && shown.size() == 2, "after the idle done a wait's read brings the bubble back");
        state.step(b);
        state.present(b, same -> {});
        check(!state.holdForWait(a, shown::add) && state.ownsBubble(b) && !state.ownsBubble(a) && shown.size() == 2, "a wait never takes the bubble from another run");
        state.finished(b, () -> {});
        state.step(a);
        state.present(a, same -> {});
        check(state.end() && !state.holdForWait(a, shown::add) && !state.ownsBubble(a) && shown.size() == 2, "the person's ✕ wins: that run's wait does not take the bubble again");
        check("ended".equals(code(state.read(a))) && !state.holdForWait(b, shown::add) && !state.ownsBubble(b) && shown.size() == 2, "…nor does another run's wait right after the ✕");
    }

    /** Agents switched off on this phone while a step runs: the step it cuts reads that, and no ✕; nobody is ended for good. */
    private static void thePhonesSwitchSaysSo() {
        UseState state = new UseState();
        UseState.Run a = run("run_a");
        check(state.step(a) == null && state.acting(), "a step runs");
        state.halt("switched off here");
        UseState.Refusal cut = state.midStep();
        check(!state.acting() && "off".equals(code(cut)) && "switched off here".equals(cut.message), "the cut step reads the switch's words");
        check(state.step(a) == null && state.acting(), "on again: the same run goes on");
        check(state.end() && "ended".equals(code(state.midStep())), "a ✕ after that is a ✕ again");
        state.halt("switched off here");
        check(!state.end() && "off".equals(code(state.midStep())), "off already: a late ✕ changes nothing");
    }

    /** The person's line is for the run the bubble showed: once that run is released, replaced or ended, it may not send (UseService.personWrote asks ownsBubble). */
    private static void aLineBindsToItsHolder() {
        UseState state = new UseState();
        UseState.Run a = run("run_a");
        UseState.Run b = run("run_b");
        check(!state.ownsBubble(a), "nobody holds the bubble before a step");
        state.step(a);
        state.present(a, same -> {});
        check(state.ownsBubble(a) && state.ownsBubble(run("run_a")) && !state.ownsBubble(b), "the holder, and only the holder, may send");
        check(!state.ownsBubble(new UseState.Run(new Object(), "run_a")), "the same job id on another link is not the holder");
        state.step(b);
        state.present(b, same -> {});
        check(!state.ownsBubble(a) && state.ownsBubble(b), "another agent's run replaced it: the old holder's line is refused");
        state.finished(b, () -> {});
        check(!state.ownsBubble(b), "a released holder cannot send");
        state.step(a);
        state.present(a, same -> {});
        check(state.ownsBubble(a) && state.end() && !state.ownsBubble(a), "✕ ends the holder: no line after it");
    }

    private static void readDoesNotTakeOver() {
        UseState state = new UseState();
        UseState.Run active = run("active");
        UseState.Run other = run("other");
        check(state.read(other) == null && !state.inSession(), "polling by itself does not hold a session");
        state.step(active);
        state.present(active, same -> {});
        check(state.read(other) == null && state.ownsBubble(active) && !state.ownsBubble(other), "passive read does not claim another job's bubble");
        check(state.pause() && "paused".equals(code(state.read(other))), "passive read respects Pause");
        check(state.end() && "ended".equals(code(state.read(active))), "passive read respects the person's stop");
    }

    private static void onlyTheCurrentOwnerCanFinish() {
        UseState state = new UseState();
        List<String> main = new ArrayList<>();
        UseState.Run prior = run("before");
        UseState.Run active = run("shared-id");
        Object other = new Object();
        state.step(prior);
        state.present(prior, same -> main.add("before"));
        state.step(active);
        state.present(active, same -> main.add("active"));
        check(!state.presenting(prior), "old worker has no rendering ticket");
        state.link(PC, () -> main.add("lost"));
        state.finished(new UseState.Run(other, "shared-id"), () -> main.add("foreign finished"));
        state.finished(prior, () -> main.add("late finished"));
        state.finished(run(null), () -> main.add("legacy finished"));
        state.link(other, () -> main.add("foreign reattached"));
        check(main.equals(List.of("before", "active", "lost")), "other PC, late job, and missing id cannot change the active display");
        check(state.presenting(active) && state.inSession(), "foreign done with the same id cannot release the active update hold");
        state.link(PC, () -> main.add("reattached"));
        state.finished(run("shared-id"), () -> main.add("done"));
        state.link(PC, () -> main.add("close"));
        state.finished(run("shared-id"), () -> main.add("duplicate done"));
        check(main.equals(List.of("before", "active", "lost", "reattached", "done")), "genuine done immediately before close stays queued, duplicate stays silent");
        check(!state.inSession() && !state.presenting(active), "accepted completion releases the update hold and revokes old redraws");
    }

    private static void completionAndAdmissionAreAtomic() throws Exception {
        UseState state = new UseState();
        List<String> main = new ArrayList<>();
        UseState.Run first = run("same");
        Object nextPc = new Object();
        UseState.Run next = new UseState.Run(nextPc, "same");
        state.step(first);
        state.present(first, same -> main.add("first"));
        CountDownLatch inCompletion = new CountDownLatch(1);
        CountDownLatch admissionAttempted = new CountDownLatch(1);
        AtomicReference<Throwable> failed = new AtomicReference<>();
        Thread finisher = new Thread(() -> state.finished(first, () -> {
            inCompletion.countDown();
            await(admissionAttempted);
            if (!Thread.holdsLock(state)) throw new AssertionError("completion effects must still own the state lock");
            main.add("done first");
        }), "finisher");
        Thread starter = new Thread(() -> {
            await(inCompletion);
            admissionAttempted.countDown();
            synchronized (state) {
                state.step(next);
                state.present(next, same -> main.add("next"));
            }
            state.link(nextPc, () -> main.add("next lost"));
        }, "next PC");
        finisher.setUncaughtExceptionHandler((thread, error) -> failed.set(error));
        starter.setUncaughtExceptionHandler((thread, error) -> failed.set(error));
        finisher.setDaemon(true);
        starter.setDaemon(true);
        finisher.start();
        starter.start();
        finisher.join(5_000);
        starter.join(5_000);
        check(!finisher.isAlive() && !starter.isAlive() && failed.get() == null, "parallel transitions finish under one lock: " + failed.get());
        check(main.equals(List.of("first", "done first", "next", "next lost")) && state.presenting(next) && state.inSession(),
                "completion's wake/UI effects finish before the next PC takes ownership");
    }

    private static void await(CountDownLatch latch) {
        try {
            if (!latch.await(3, TimeUnit.SECONDS)) throw new AssertionError("parallel transition did not arrive");
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
            throw new AssertionError(stopped);
        }
    }

    private static void protectsPhoneJobsAcrossSteps() {
        UseState s = new UseState();
        check(!s.inSession(), "idle until the first step");
        s.step(run("job-one"));
        s.step(run("job-two"));
        s.finished(run("job-two"), () -> {});
        check(s.inSession(), "an earlier named job still holds the phone");
        s.finished(run("job-one"), () -> {});
        check(!s.inSession(), "all named jobs sent done");
        s.step(run("job-three"));
        s.end();
        check(!s.inSession(), "the person's X ends this job");
        s.step(run(null));
        check(s.inSession(), "a step without a job is a job of its own (Einfach-Runde 2 point 30): it holds the phone");
        s.finished(run(null), () -> {});
        check(!s.inSession(), "until its done");
    }

    private static void personPauseHolds() {
        UseState s = new UseState();
        s.step(run("run_l"));
        check(s.pause(), "the person's Pause");
        check(code(s.step(run("run_l"))).equals("paused"), "Pause holds however long");
        check(code(s.step(run("run_other"))).equals("paused"), "also for another job: the person has the phone");
        check(s.resume() && code(s.step(run("run_l"))).equals("run"), "Continue lifts it");
        UseState e = new UseState();
        e.step(run("run_n"));
        e.end();
        check(!e.pause() && !e.resume(), "ended stays ended: Pause and Continue change nothing");
        check(code(e.step(run("run_n"))).equals("ended"), "its steps stay refused");
    }

    private static void agreedOpensTheJob() {
        UseState s = new UseState();
        s.step(run("run_o"));
        s.pause();
        s.agreed(run("run_o"));
        check(s.acting() && code(s.step(run("run_o"))).equals("run"), "✓ to the AI's question ends the person's Pause for that job");
        s.end();
        check(code(s.step(run("run_o"))).equals("ended"), "✕ ends the job");
        s.agreed(run("run_o"));
        check(code(s.step(run("run_o"))).equals("run"), "✓ after ✕ opens that job again");
    }

    private static void refusalsAreFacts() {
        UseState s = new UseState();
        s.step(run("run_q"));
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
        s.step(run("run_e"));
        check(s.pause(), "the person's Pause");
        check(s.mode() == UseState.Mode.PAUSED, "paused by the person");
        UseState.Refusal r = s.step(run("run_e"));
        check(code(r).equals("paused") && r.message.contains("Pause") && r.message.contains("Continue"), "the AI reads why and what lifts it");
        check(!s.pause(), "Pause twice changes nothing");
        check(s.resume(), "Continue");
        check(!s.resume(), "Continue while active changes nothing");
        check(code(s.step(run("run_e"))).equals("run"), "the job goes on");
    }

    private static void endStopsTheJobForGood() {
        UseState s = new UseState();
        s.step(run("run_f"));
        check(s.end(), "✕");
        check(!s.acting(), "the running step stops");
        check(code(s.midStep()).equals("ended"), "a cut step says ended");
        for (int i = 1; i <= 5; i++) check(code(s.step(run("run_f"))).equals("ended"), "every further step of that job is refused (" + i + ")");
        check(code(s.step(run("run_f"))).equals("ended"), "also much later: ✕ is for good for that job");
        check(!s.resume(), "Continue does not undo ✕");
        check(code(s.step(run("run_g"))).equals("run"), "a new job may use the phone");
        UseState p = new UseState();
        p.step(run("run_h"));
        p.pause();
        check(p.end(), "✕ while paused");
        check(code(p.step(run("run_h"))).equals("ended"), "ended, not paused");
    }

    /** Einfach-Runde 2 point 30: every PC from 0.3.6 on names its run, phones assume 0.3.21 – no session guess for steps without
     *  one: a step without a job is one job of its own, ended until the person's ✓, however long it waits. */
    private static void stepWithoutJob() {
        UseState s = new UseState();
        s.step(run(null));
        s.end();
        check(code(s.step(run(null))).equals("ended"), "a step without a job after ✕: refused");
        check(code(s.step(run(""))).equals("ended"), "no job and an empty job are the same one");
        check(code(s.step(run("run_x"))).equals("run"), "a named job may run");
        s.agreed(run(null));
        check(code(s.step(run(null))).equals("run"), "✓ opens it again");
    }

    // Konrad's repro 10.11.2026 21:16: A, ✕, B, then a late step of A was let through.
    private static void lateStepOfEndedJobAfterNewerJob() {
        UseState s = new UseState();
        s.step(run("A"));
        s.end();
        check(code(s.step(run("A"))).equals("ended"), "A right after ✕ is refused");
        check(code(s.step(run("B"))).equals("run"), "a new job B may run");
        check(code(s.step(run("A"))).equals("ended"), "a late step of A stays refused after B");
        check(code(s.step(run("B"))).equals("run"), "B goes on");
        check(s.mode() == UseState.Mode.ACTIVE, "A's refusal does not touch B's state");
        s.end();
        check(code(s.step(run("B"))).equals("ended") && code(s.step(run("A"))).equals("ended"), "both ended jobs stay refused");
        check(code(s.step(run("C"))).equals("run"), "a third job may run");
        UseState many = new UseState();
        many.step(run("first")); many.end();
        for (int i = 0; i < UseState.ENDED_KEPT - 1; i++) { many.step(run("job" + i)); many.end(); }
        check(code(many.step(run("first"))).equals("ended"), "the oldest of ENDED_KEPT ended jobs is still refused");
    }

}
