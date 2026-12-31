// Owns: whose agents work this phone's one screen now. Every company of the phone has its link at the same time, so steps of two
// companies could come at once: the first one keeps the screen until its last job ended or was quiet for QUIET_MS, the other hears
// that the phone is busy (UseLink.runStep). Files, commands and an agent's own program do not touch the screen and need no turn.
// Pure Java, checked on the host (OneScreenTest).
// Never: decides between jobs of one company (MoonWay, UseState), or names one company to the other.
package com.teydralab.autark.android.phoneuse;

import java.util.HashMap;
import java.util.Map;

final class OneScreen {
    static final String TAKEN = "An agent of another company is working on this phone right now. Try again when it is done.";
    /** A job that said nothing for so long no longer holds the screen: its end may never come (its PC went off). */
    static final long QUIET_MS = 60_000;
    /** The one of this process. */
    static final OneScreen HERE = new OneScreen();

    private Object holder;
    /** The holder's jobs and when each was last heard. */
    private final Map<String, Long> jobs = new HashMap<>();
    private int running;

    /** A step of `job` (null: one without a job) may run now; ends() follows. False: another company has the screen. */
    synchronized boolean begins(Object company, String job, long now) {
        if (holder != company) {
            if (running > 0) return false; // before the clean-up: a step longer than QUIET_MS keeps its job's place
            jobs.values().removeIf(heard -> now - heard >= QUIET_MS);
            if (!jobs.isEmpty()) return false;
            holder = company;
        }
        jobs.put(name(job), now);
        running++;
        return true;
    }

    /** That step is over; the job keeps the screen for its next one. */
    synchronized void ends(Object company, String job, long now) {
        if (holder != company || running == 0) return;
        running--;
        jobs.computeIfPresent(name(job), (same, heard) -> now);
    }

    /** The job says that it still works. */
    synchronized void alive(Object company, String job, long now) {
        if (holder == company) jobs.computeIfPresent(name(job), (same, heard) -> now);
    }

    /** The job really ended. */
    synchronized void over(Object company, String job) { if (holder == company) jobs.remove(name(job)); }

    /** Job names are each company's own, so what is kept by name (a phone opened for a job) is only the holder's. */
    synchronized boolean holds(Object company) { return holder == company; }

    /** That company's link ended for good. */
    synchronized void gone(Object company) {
        if (holder != company) return;
        holder = null;
        jobs.clear();
        running = 0;
    }

    private static String name(String job) { return job == null ? "" : job; }
}
