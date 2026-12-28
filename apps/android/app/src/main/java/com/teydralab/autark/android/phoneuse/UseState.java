// Owns: who has the phone while the AI uses it (owner 10.11.2026 16:18, 15.11.2026 F16, 20.11.2026) – three states, kept
// apart: active (the AI's steps run), paused and ended. Only the person's own buttons in the bubble change it: their Pause
// holds until their Continue; their ✕ ends the job: its steps are refused for good, waiting ones included. Their ✓ to the
// AI's question (phone.say ask, agreed) makes that job active, also after Pause or ✕. A touch or typing of the person on
// the screen changes nothing here (owner 20.11.2026: "dass ich klicken kann und da kann sie einfach weitermachen"): the
// AI's next look at the screen shows what their touch changed.
// A job is the PC's run (the request's `job`, sent by every PC since 0.3.6 – phones assume 0.3.21 or newer, Einfach-Runde 2
// point 30: the per-session job for PCs without job ids is gone); every job the person ended stays refused, also after a
// newer job ran (the last ENDED_KEPT of them). The refusals are facts in the AI's own view with its next step. Pure Java, no Android:
// UseService asks it before every step and tells it about the person's buttons and answers; UseBubble shows it.
// Never: lets a step run while paused or ended, or lifts the person's Pause or ✕ by itself.
package com.teydralab.autark.android.phoneuse;

import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.Objects;
import java.util.Set;
import java.util.function.Consumer;

final class UseState {
    enum Mode { ACTIVE, PAUSED, ENDED }

    /** A refused step: `code` and the words the AI reads (phoneUse.reply's error). */
    static final class Refusal {
        final String code;
        final String message;
        Refusal(String code, String message) { this.code = code; this.message = message; }
    }

    /** How many ended jobs are remembered (a late step of an older one is still refused). */
    static final int ENDED_KEPT = 64;

    static final String PAUSED_PERSON = "The person paused my phone use with Pause and has the phone; this step did not run. "
            + "My task stays: phone use goes on when they tap Continue in the bubble, or when they answer ✓ to my question "
            + "(phone.say with ask: true). Meanwhile I go on with other work.";
    static final String ENDED = "The person ended my phone use for this task with ✕; this step did not run, and the phone "
            + "stays theirs for this task. I finish it another way, or tell them in the chat what is left on the phone.";

    /** Job ids belong to the PC that sent them (main 4bd9f24a: a Run is the link's owner plus its job). No job id is not a
     *  wildcard: it is one job of its own (Einfach-Runde 2 point 30 – no per-session job for PCs without ids). */
    static final class Run {
        final Object link;
        final String job;
        Run(Object link, String job) {
            this.link = link;
            this.job = job != null && !job.isEmpty() ? job : null;
        }

        @Override public boolean equals(Object other) {
            if (!(other instanceof Run)) return false;
            Run run = (Run) other;
            return link == run.link && Objects.equals(job, run.job);
        }

        @Override public int hashCode() { return 31 * System.identityHashCode(link) + Objects.hashCode(job); }
    }

    private Mode mode = Mode.ACTIVE;
    /** ENDED by the phone's own switch (AgentsHere), not by a ✕: `off` says so to the step it cut. */
    private String off;
    private Run job;
    private final Set<Run> endedJobs = new LinkedHashSet<>();
    // The shown bubble names the latest agent; previous agents can still have outstanding phone jobs (their update hold).
    private final Set<Run> updateJobs = new HashSet<>();
    // Each admitted step has its own Run instance, even within the same job. Old workers may not redraw.
    private Run presented;
    // The runs whose agent has an untold line from the person: the next passive state read of exactly that run hears it once
    // (phone.wait ends). A few at most: a line that waited out a dead link may meet another run in the bubble by then.
    private final Set<Run> wrote = new LinkedHashSet<>();
    private static final int WROTE_KEPT = 8;

    synchronized Mode mode() { return mode; }

    /** A run between two steps (including Pause) is not idle: a silent update waits (UpdateIdle). */
    synchronized boolean inSession() { return !updateJobs.isEmpty(); }

    synchronized boolean ownsBubble(Run run) { return run.equals(presented); }

    /** Read-only checks never claim the phone or switch the bubble's owner. */
    synchronized Refusal read(Run run) {
        if (endedJobs.contains(run)) return new Refusal("ended", ENDED);
        if (mode == Mode.PAUSED) return new Refusal("paused", PAUSED_PERSON);
        return null;
    }

    /** Before each step: null lets it run; else why not. */
    synchronized Refusal step(Run run) {
        if (endedJobs.contains(run)) return new Refusal("ended", ENDED);
        if (mode == Mode.ENDED) mode = Mode.ACTIVE; // a new job: the ✕ was for the one before
        off = null;
        wrote.remove(run); // this step is past any wait: the line reached its turn with the step before
        job = run;
        if (mode == Mode.PAUSED) return new Refusal("paused", PAUSED_PERSON);
        updateJobs.add(run);
        return null;
    }

    /** Set the visible owner and publish its UI transition under the same lock as completion and link events. */
    synchronized void present(Run run, Consumer<Boolean> display) {
        boolean sameJob = run.equals(presented);
        presented = run;
        display.accept(sameJob);
    }

    synchronized boolean presenting(Run step) { return presented == step; }

    /** A phone.wait's read (3.4.13) holds the bubble for its run: it takes it again when no run holds it (the PC's idle "done" let it
     *  go while the AI waits for the person) – never from another run, and not after the person's ✕ (that run is refused before). */
    synchronized boolean holdForWait(Run run, Consumer<Boolean> display) {
        if (presented == null && mode != Mode.ENDED) present(run, display);
        return run.equals(presented);
    }

    /** The person's line from the bubble is queued on the PC for exactly `holder` now (only then: a wait that ends must find
     *  it there). No other run, and no run of another link, ever hears it. */
    synchronized void wrote(Run holder) {
        wrote.remove(holder);
        wrote.add(holder);
        if (wrote.size() > WROTE_KEPT) wrote.remove(wrote.iterator().next());
    }

    /** Whether `run` has not yet heard that the person wrote; asking tells it. */
    synchronized boolean takeWrote(Run run) { return wrote.remove(run); }

    synchronized void link(Object link, Runnable change) {
        if (presented != null && presented.link == link) change.run();
    }

    /** The person's Pause in the bubble: it holds until Continue. */
    synchronized boolean pause() {
        if (mode != Mode.ACTIVE) return false;
        mode = Mode.PAUSED;
        return true;
    }

    /** The person's ✓ to the AI's question for `job`: phone use is active for that job, after a Pause or ✕ too. */
    synchronized void agreed(Run run) {
        endedJobs.remove(run);
        job = run;
        mode = Mode.ACTIVE;
        updateJobs.add(run);
    }

    /** A past run may release only its own update hold. The current owner and job must both match to report done. */
    synchronized void finished(Run run, Runnable report) {
        updateJobs.remove(run);
        if (!run.equals(presented)) return;
        presented = null;
        report.run();
    }

    /** The person's Continue: the AI may go on with the same job. */
    synchronized boolean resume() {
        if (mode != Mode.PAUSED) return false;
        mode = Mode.ACTIVE;
        return true;
    }

    synchronized Run shownRun() { return presented; }

    /** The person's ✕: the current job ends for good (from active or paused). */
    synchronized boolean end() {
        if (mode == Mode.ENDED) return false;
        mode = Mode.ENDED;
        off = null;
        if (presented != null) job = presented;
        presented = null;
        if (job != null) {
            updateJobs.remove(job);
            endedJobs.add(job);
            if (endedJobs.size() > ENDED_KEPT) endedJobs.remove(endedJobs.iterator().next());
        }
        return true;
    }

    /** The phone's own switch went off (AgentsHere): whatever runs stops and reads `why`. No run is ended for good: once it is on again, each may go on. */
    synchronized void halt(String why) {
        mode = Mode.ENDED;
        off = why;
        presented = null;
        job = null;
        updateJobs.clear();
        wrote.clear();
    }

    /** Why a running step stopped part-way (the person tapped Pause or ✕ while it ran, or switched agents off on this phone). */
    synchronized Refusal midStep() {
        if (mode == Mode.ENDED && off != null) return new Refusal("off", off);
        if (mode == Mode.ENDED) return new Refusal("ended", "The person ended my phone use for this task with ✕ while this step "
                + "ran; it stopped part-way, and the phone stays theirs for this task. I finish it another way, or tell them in "
                + "the chat what is left on the phone.");
        return new Refusal("paused", "The person paused my phone use with Pause while this step ran, so it stopped part-way. My "
                + "task stays: it goes on when they tap Continue, or answer ✓ to my phone.say question; then I look at the "
                + "screen again before the next step. Meanwhile I go on with other work.");
    }

    /** True while a step may act (checked again between a step's parts, e.g. lines of typed text). */
    synchronized boolean acting() { return mode == Mode.ACTIVE; }
}
