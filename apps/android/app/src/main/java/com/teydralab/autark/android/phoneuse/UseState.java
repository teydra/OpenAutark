// Owns: who has the phone while the AI uses it (owner 10.11.2026 16:18, 15.11.2026 F16, 20.11.2026) – three states, kept
// apart: active (the AI's steps run), paused and ended. Only the person's own buttons in the bubble change it: their Pause
// holds until their Continue; their ✕ ends the job: its steps are refused for good, waiting ones included. Their ✓ to the
// AI's question (phone.say ask, agreed) makes that job active, also after Pause or ✕. A touch or typing of the person on
// the screen changes nothing here (owner 20.11.2026: "dass ich klicken kann und da kann sie einfach weitermachen"): the
// AI's next look at the screen shows what their touch changed.
// A job is the PC's run (the request's `job`); every job the person ended stays refused, also after a newer job ran
// (the last ENDED_KEPT of them). A PC without job ids (older desktop) gets one job per session, which ends SESSION_MS
// after the last step. The refusals are facts in the AI's own view with its next step. Pure Java, no Android:
// UseService asks it before every step and tells it about the person's buttons and answers; UseBubble shows it.
// Never: lets a step run while paused or ended, or lifts the person's Pause or ✕ by itself.
package com.teydralab.autark.android.phoneuse;

import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Map;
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

    /** Without a job id, a pause in steps this long starts a new job (ended no longer applies). */
    static final long SESSION_MS = 5 * 60_000;
    /** How many ended jobs are remembered (a late step of an older one is still refused). */
    static final int ENDED_KEPT = 64;

    static final String PAUSED_PERSON = "The person paused my phone use with Pause and has the phone; this step did not run. "
            + "My task stays: phone use goes on when they tap Continue in the bubble, or when they answer ✓ to my question "
            + "(phone.say with ask: true). Meanwhile I go on with other work.";
    static final String ENDED = "The person ended my phone use for this task with ✕; this step did not run, and the phone "
            + "stays theirs for this task. I finish it another way, or tell them in the chat what is left on the phone.";

    /** Job ids belong to the PC that sent them. No job id is not a wildcard. */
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
    private Run job;
    private final Set<Run> endedJobs = new LinkedHashSet<>();
    private boolean endedWithoutJob;
    private static final long NO_STEP = Long.MIN_VALUE / 2;
    private long lastStep = NO_STEP;
    // The shown bubble names the latest agent; previous agents can still have outstanding phone jobs.
    private final Map<Run, Long> updateJobs = new HashMap<>();
    // Each admitted step has its own Run instance, even within the same job. Old workers may not redraw.
    private Run presented;

    synchronized Mode mode() { return mode; }

    /** A run between two steps (including Pause) is not idle. Old clients can go quiet without sending done. */
    synchronized boolean inSession(long now) {
        updateJobs.entrySet().removeIf(entry -> entry.getKey().job == null && now - entry.getValue() > SESSION_MS);
        return !updateJobs.isEmpty();
    }

    /** Before each step: null lets it run; else why not. A PC without job ids has a time-bounded session. */
    synchronized Refusal step(Run run, long now) {
        boolean sameSession = job != null && job.link == run.link && now - lastStep <= SESSION_MS;
        if (run.job == null && !sameSession) endedWithoutJob = false;
        boolean ended = run.job != null ? endedJobs.contains(run) : endedWithoutJob;
        if (ended) { lastStep = now; return new Refusal("ended", ENDED); }
        if (mode == Mode.ENDED) mode = Mode.ACTIVE; // a new job: the ✕ was for the one before
        job = run;
        lastStep = now;
        if (mode == Mode.PAUSED) return new Refusal("paused", PAUSED_PERSON);
        updateJobs.put(run, now);
        return null;
    }

    /** Set the visible owner and publish its UI transition under the same lock as completion and link events. */
    synchronized void present(Run run, Consumer<Boolean> display) {
        boolean sameJob = run.equals(presented);
        presented = run;
        display.accept(sameJob);
    }

    synchronized boolean presenting(Run step) { return presented == step; }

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
    synchronized void agreed(Run run, long now) {
        if (run.job != null) endedJobs.remove(run); else endedWithoutJob = false;
        job = run;
        mode = Mode.ACTIVE;
        lastStep = now;
        updateJobs.put(run, now);
    }

    /** A past run may release only its own update hold. The current owner and job must both match to report done. */
    synchronized void finished(Run run, Runnable report) {
        updateJobs.remove(run);
        if (!run.equals(presented)) return;
        presented = null;
        if (run.equals(job)) lastStep = NO_STEP;
        report.run();
    }

    /** The person's Continue: the AI may go on with the same job. */
    synchronized boolean resume() {
        if (mode != Mode.PAUSED) return false;
        mode = Mode.ACTIVE;
        return true;
    }

    /** The person's ✕: the current job ends for good (from active or paused). */
    synchronized boolean end() {
        if (mode == Mode.ENDED) return false;
        mode = Mode.ENDED;
        if (presented != null) job = presented;
        presented = null;
        updateJobs.remove(job);
        if (job == null || job.job == null) endedWithoutJob = true;
        else {
            endedJobs.add(job);
            if (endedJobs.size() > ENDED_KEPT) endedJobs.remove(endedJobs.iterator().next());
        }
        return true;
    }

    /** Why a running step stopped part-way (the person tapped Pause or ✕ while it ran). */
    synchronized Refusal midStep() {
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
