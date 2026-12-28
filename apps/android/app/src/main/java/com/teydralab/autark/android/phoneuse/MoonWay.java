// Where the person's Moonwalk runs: in the runtime inside this phone when that is there, otherwise on the PC the app is linked to
// (28.12.2026, docs/PHONE_RUNTIME.md). A job for this phone's own apps starts here, and only when the phone cannot do it – no
// account that can work, phone use not ready – does it start on the PC, as before. What belongs to a running job (more words, an
// answer, stop) goes to the runtime that runs it.
// It also keeps the two from pressing on one screen at once: while one's Moonwalk job works, the other's steps are refused.
// Whoever follows the jobs hears those of both at once, so a job is never taken for over because the other runtime does not know it.
// Owns: which runtime runs which job. Pure Java, any thread. Never: calls anyone (UseLink), starts one job in two places.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class MoonWay {
    static final String JOB = "moonwalk:", WARM = "moonwalk.warm", STATE = "moonwalk.state";
    static final String TAKEN = "Another Moonwalk job is working on this phone right now.";
    /** No step and no sign of life for so long: the job no longer keeps the other runtime from the screen. */
    static final long QUIET_MS = 60_000;

    /** One runtime that can work this phone's screen, and its Moonwalk job at work here. */
    private static final class Side {
        String job;
        long at;
        /** Its Moonwalk jobs as it told them last. */
        List<?> jobs = List.of();
        boolean works(long now) { return job != null && now - at < QUIET_MS; }
    }

    private final Side phone = new Side(), pc = new Side();
    /** The jobs the runtime inside this phone runs, by its own word. */
    private final Set<String> jobsHere = new HashSet<>();

    private Side side(boolean here) { return here ? phone : pc; }

    /** Whether this call goes to the runtime inside this phone first. `ready`: it is there and knows this phone's screen. */
    synchronized boolean here(String method, Map<String, Object> params, boolean ready, long now) {
        if (!ready) return false;
        if (WARM.equals(method)) return !pc.works(now);
        if (isStart(method)) return Boolean.TRUE.equals(params.get("phone")) && !pc.works(now);
        if (STATE.equals(method)) return !jobsHere.isEmpty();
        return jobsHere.contains(params.get("id"));
    }

    static boolean isStart(String method) { return "moonwalk.start".equals(method); }

    /** The phone's runtime said no to a start: whether the PC may still do it. Not when it works on one already, and not when its
     *  answer was lost (`lost`), because then the job may have begun. */
    static boolean pcMayStart(String code, boolean lost) { return !lost && !"conflict".equals(code); }

    /** One runtime told its jobs (an answer or its moonwalk.state); gives the same back with the other's behind its own. `only`: the
     *  app is linked to no PC but to the phone itself, so what a PC told before counts no more. */
    synchronized Object heard(boolean here, Object state, boolean only) {
        Object jobs = state instanceof Map ? ((Map<?, ?>) state).get("jobs") : null;
        if (!(jobs instanceof List)) return state;
        side(here).jobs = (List<?>) jobs;
        if (only) pc.jobs = List.of();
        if (here) keepIds((List<?>) jobs);
        List<Object> all = new ArrayList<>((List<?>) jobs);
        all.addAll(side(!here).jobs);
        Map<Object, Object> both = new HashMap<>((Map<?, ?>) state);
        both.put("jobs", all);
        return both;
    }

    private void keepIds(List<?> jobs) {
        jobsHere.clear();
        for (Object one : jobs) {
            if (!(one instanceof Map) || ((Map<?, ?>) one).get("end") != null) continue;
            Object id = ((Map<?, ?>) one).get("id");
            if (id instanceof String) jobsHere.add((String) id);
        }
    }

    /** A step of `job` is about to touch the screen: false while the other runtime's Moonwalk job works there. */
    synchronized boolean begins(boolean here, String job, long now) {
        if (side(!here).works(now)) return false;
        if (job != null && job.startsWith(JOB)) { side(here).job = job; side(here).at = now; }
        return true;
    }

    /** The job still works, between two steps. */
    synchronized void alive(boolean here, String job, long now) {
        Side side = side(here);
        if (side.job != null && side.job.equals(job)) side.at = now;
    }

    synchronized void over(boolean here, String job) {
        Side side = side(here);
        if (side.job != null && side.job.equals(job)) side.job = null;
    }

    /** The way to that runtime ended. Which jobs it runs stays known: it may come back while they still run. */
    synchronized void gone(boolean here) { side(here).job = null; }
}
