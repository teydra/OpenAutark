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
        explicitPauseThenContinue();
        protectsPhoneJobsAcrossSteps();
        onlyTheCurrentOwnerCanFinish();
        completionAndAdmissionAreAtomic();
        endStopsTheJobForGood();
        endWithoutJobIds();
        lateStepOfEndedJobAfterNewerJob();
        personPauseHolds();
        agreedOpensTheJob();
        refusalsAreFacts();
        System.out.println("UseStateTest: " + assertions + " assertions passed");
    }

    private static void onlyTheCurrentOwnerCanFinish() {
        UseState state = new UseState();
        List<String> main = new ArrayList<>();
        UseState.Run prior = run("before");
        UseState.Run active = run("shared-id");
        Object other = new Object();
        state.step(prior, 1);
        state.present(prior, same -> main.add("before"));
        state.step(active, 2);
        state.present(active, same -> main.add("active"));
        check(!state.presenting(prior), "old worker has no rendering ticket");
        state.link(PC, () -> main.add("lost"));
        state.finished(new UseState.Run(other, "shared-id"), () -> main.add("foreign finished"));
        state.finished(prior, () -> main.add("late finished"));
        state.finished(run(null), () -> main.add("legacy finished"));
        state.link(other, () -> main.add("foreign reattached"));
        check(main.equals(List.of("before", "active", "lost")), "other PC, late job, and missing id cannot change the active display");
        check(state.presenting(active) && state.inSession(3), "foreign done with the same id cannot release the active update hold");
        state.link(PC, () -> main.add("reattached"));
        state.finished(run("shared-id"), () -> main.add("done"));
        state.link(PC, () -> main.add("close"));
        state.finished(run("shared-id"), () -> main.add("duplicate done"));
        check(main.equals(List.of("before", "active", "lost", "reattached", "done")), "genuine done immediately before close stays queued, duplicate stays silent");
        check(!state.inSession(4) && !state.presenting(active), "accepted completion releases the update hold and revokes old redraws");
    }

    private static void completionAndAdmissionAreAtomic() throws Exception {
        UseState state = new UseState();
        List<String> main = new ArrayList<>();
        UseState.Run first = run("same");
        Object nextPc = new Object();
        UseState.Run next = new UseState.Run(nextPc, "same");
        state.step(first, 1);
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
                state.step(next, 2);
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
        check(main.equals(List.of("first", "done first", "next", "next lost")) && state.presenting(next) && state.inSession(3),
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
        check(!s.inSession(0), "idle until the first step");
        s.step(run("job-one"), 1);
        s.step(run("job-two"), 2);
        s.finished(run("job-two"), () -> {});
        check(s.inSession(UseState.SESSION_MS * 10), "an earlier named job still holds the phone");
        s.finished(run("job-one"), () -> {});
        check(!s.inSession(UseState.SESSION_MS * 10), "all named jobs sent done");
        s.step(run("job-three"), 3);
        s.end();
        check(!s.inSession(4), "the person's X ends this job");
        s.step(run(null), 10);
        check(s.inSession(10 + UseState.SESSION_MS), "legacy job gets the idle window");
        check(!s.inSession(11 + UseState.SESSION_MS), "ancient legacy job without done can expire");
    }

    private static void personPauseHolds() {
        UseState s = new UseState();
        s.step(run("run_l"), 0);
        check(s.pause(), "the person's Pause");
        check(code(s.step(run("run_l"), UseState.SESSION_MS * 100)).equals("paused"), "Pause holds however long");
        check(code(s.step(run("run_other"), UseState.SESSION_MS * 100)).equals("paused"), "also for another job: the person has the phone");
        check(s.resume() && code(s.step(run("run_l"), UseState.SESSION_MS * 101)).equals("run"), "Continue lifts it");
        UseState e = new UseState();
        e.step(run("run_n"), 0);
        e.end();
        check(!e.pause() && !e.resume(), "ended stays ended: Pause and Continue change nothing");
        check(code(e.step(run("run_n"), 50_000)).equals("ended"), "its steps stay refused");
    }

    private static void agreedOpensTheJob() {
        UseState s = new UseState();
        s.step(run("run_o"), 0);
        s.pause();
        s.agreed(run("run_o"), 1_000);
        check(s.acting() && code(s.step(run("run_o"), 1_001)).equals("run"), "✓ to the AI's question ends the person's Pause for that job");
        s.end();
        check(code(s.step(run("run_o"), 2_000)).equals("ended"), "✕ ends the job");
        s.agreed(run("run_o"), 3_000);
        check(code(s.step(run("run_o"), 3_001)).equals("run"), "✓ after ✕ opens that job again");
        UseState old = new UseState();
        old.step(run(null), 0);
        old.end();
        check(code(old.step(run(null), 1_000)).equals("ended"), "an older PC without job ids: ended within the session");
        old.agreed(run(null), 2_000);
        check(code(old.step(run(null), 2_001)).equals("run"), "and ✓ opens it again");
    }

    private static void refusalsAreFacts() {
        UseState s = new UseState();
        s.step(run("run_q"), 0);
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
        s.step(run("run_e"), 0);
        check(s.pause(), "the person's Pause");
        check(s.mode() == UseState.Mode.PAUSED, "paused by the person");
        UseState.Refusal r = s.step(run("run_e"), 1_000);
        check(code(r).equals("paused") && r.message.contains("Pause") && r.message.contains("Continue"), "the AI reads why and what lifts it");
        check(!s.pause(), "Pause twice changes nothing");
        check(s.resume(), "Continue");
        check(!s.resume(), "Continue while active changes nothing");
        check(code(s.step(run("run_e"), 2_000)).equals("run"), "the job goes on");
    }

    private static void endStopsTheJobForGood() {
        UseState s = new UseState();
        s.step(run("run_f"), 0);
        check(s.end(), "✕");
        check(!s.acting(), "the running step stops");
        check(code(s.midStep()).equals("ended"), "a cut step says ended");
        for (int i = 1; i <= 5; i++) check(code(s.step(run("run_f"), i * 1_000)).equals("ended"), "every further step of that job is refused (" + i + ")");
        check(code(s.step(run("run_f"), UseState.SESSION_MS * 10)).equals("ended"), "also much later: ✕ is for good for that job");
        check(!s.resume(), "Continue does not undo ✕");
        check(code(s.step(run("run_g"), UseState.SESSION_MS * 10 + 1)).equals("run"), "a new job may use the phone");
        UseState p = new UseState();
        p.step(run("run_h"), 0);
        p.pause();
        check(p.end(), "✕ while paused");
        check(code(p.step(run("run_h"), 1_000)).equals("ended"), "ended, not paused");
    }

    private static void endWithoutJobIds() {
        UseState s = new UseState();
        s.step(run(null), 0);
        s.end();
        check(code(s.step(run(null), 60_000)).equals("ended"), "an older PC without job ids: refused within the session");
        check(code(s.step(run(null), 60_000 + UseState.SESSION_MS)).equals("ended"), "each refused try keeps the session");
        check(code(s.step(run(null), 60_000 + 2 * UseState.SESSION_MS + 1)).equals("run"), "after a quiet session a new job starts");
    }

    // Konrad's repro 10.11.2026 21:16: A, ✕, B, then a late step of A was let through.
    private static void lateStepOfEndedJobAfterNewerJob() {
        UseState s = new UseState();
        s.step(run("A"), 0);
        s.end();
        check(code(s.step(run("A"), 1)).equals("ended"), "A right after ✕ is refused");
        check(code(s.step(run("B"), 2)).equals("run"), "a new job B may run");
        check(code(s.step(run("A"), 3)).equals("ended"), "a late step of A stays refused after B");
        check(code(s.step(run("B"), 4)).equals("run"), "B goes on");
        check(s.mode() == UseState.Mode.ACTIVE, "A's refusal does not touch B's state");
        s.end();
        check(code(s.step(run("B"), 5)).equals("ended") && code(s.step(run("A"), 6)).equals("ended"), "both ended jobs stay refused");
        check(code(s.step(run("C"), 7)).equals("run"), "a third job may run");
        UseState many = new UseState();
        many.step(run("first"), 0); many.end();
        for (int i = 0; i < UseState.ENDED_KEPT - 1; i++) { many.step(run("job" + i), i + 1); many.end(); }
        check(code(many.step(run("first"), 1_000)).equals("ended"), "the oldest of ENDED_KEPT ended jobs is still refused");
    }

}
