// One open Moonwalk session in the phone's bubble: the person taps the moon and talks, the first words start the job, whatever they add
// goes into it while it runs, and after its answer the next words are the next job, which knows what they asked before.
// Owns: which words go where, and what the bubble says meanwhile. Pure Java, one thread (the main one).
// Never: hears (MoonEar), draws (UseBubble), or takes anything but the person's own words for an order.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

final class MoonTalk {
    /** The answer to one call: the state of all jobs, or what went wrong. */
    interface Reply { void done(Object state, String problem, String code); }

    /** The person's calls (BubbleMoon). */
    interface Calls {
        void start(String job, List<String> earlier, Reply reply);
        void say(String id, String words, Reply reply);
        void stop(String id);
        /** For the job's log: how the words it took were heard, their speech over `ago` ms ago. */
        default void heard(String id, MoonEar.How how, long ago) {}
        /** Words of a sentence that still goes on: the answer's `app` is the one they surely ask for. */
        default void ahead(String words, Reply reply) {}
        /** Brings that app to the front, before the sentence is over. */
        default void open(String app) {}
        /** The same words, also while a job runs: the answer's `over` is the ms of silence after which they are a finished command. */
        default void ends(String words, Reply reply) {}
    }

    /** What the session needs of its bubble. */
    interface Bubble {
        void changed();
        /** The session is over; its microphone goes with it. */
        void over();
        void later(Runnable then, long ms);
        /** These live words are a finished command after so many ms of silence (MoonEar.over). */
        default void over(String words, long ms) {}
        long now();
    }

    static final String LISTENING = "Listening. Say what to do.";
    static final String GONE = "The job is gone. Say what to do next.";
    /** So long without a word and without a job, and the microphone closes by itself. */
    static final long QUIET_MS = 90_000;
    private static final int EARLIER = 3, WORDS_MAX = 4000, TRIES = 5;
    private static final long AGAIN_MS = 400;
    /** Alone it is no job. The PC knows the same words (browser/moon-live.ts). */
    private static final Pattern STOP = Pattern.compile("(?:stop+|halt|stop it|hör auf|aufhören|abbrechen|cancel)", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private final Calls calls;
    private final Bubble bubble;
    private final String device;
    private final List<String> earlier = new ArrayList<>();
    /** Heard and not yet on its way to the PC. */
    private final List<String> waiting = new ArrayList<>();
    /** How the newest of these words were heard, and those of the call that is out; for the job's log. */
    private MoonEar.How how, told;
    private long howAt, toldAt;
    private String turn = "", live = "", step = "", ask, answer, problem;
    /** The running job, and the ones that were. */
    private String job;
    private final java.util.Set<String> past = new java.util.HashSet<>();
    /** asking: a call is out, or a moment's wait before the next try. starting: a job is asked for and has no id yet. */
    private boolean asking, starting, stopping, open = true;
    private int tries;
    /** Asked about while the person speaks: the newest words that wait, the app opened for them, and whether a question is out. */
    private String aheadNext, opened;
    private boolean aheadOut, aheadOff, endsOff;
    private int turns;
    private long spokeAt;

    /** `device`: this phone's id, by which its job is told from others. */
    MoonTalk(Calls calls, Bubble bubble, String device) {
        this.calls = calls;
        this.bubble = bubble;
        this.device = device;
        spokeAt = bubble.now();
    }

    // ---- what the bubble shows ----

    String line() {
        if (ask != null) return problem != null ? problem + "\n" + ask : ask;
        if (problem != null) return problem;
        if (running()) return step.isEmpty() ? "Starting" : step;
        return answer != null ? answer : LISTENING;
    }

    /** The person's words of this turn, the ones just being spoken last. */
    String heard() { return SpokenAudio.join(turn, live); }

    boolean running() { return job != null || starting || tries > 0; }

    // ---- the person ----

    /** The sentence as far as it is heard. */
    void live(String words) {
        if (!open || words.trim().isEmpty()) return;
        spokeAt = bubble.now();
        if (idle()) turn = ""; // the first word of the next job: the last one's words make room
        live = line(words);
        if (idle()) ahead(live);
        ends(words);
        bubble.changed();
    }

    /** Whether the command is complete with these words. Each is asked about: what is answered late, the ear knows to be old. */
    private void ends(String words) {
        if (endsOff) return;
        String said = heard();
        calls.ends(said.length() > WORDS_MAX ? said.substring(said.length() - WORDS_MAX) : said, (told, wrong, code) -> {
            if ("bad_request".equals(code)) endsOff = true; // an older PC: a command ends by silence alone
            Object ms = told instanceof Map ? ((Map<?, ?>) told).get("over") : null;
            if (open && ms instanceof Number) bubble.over(words, ((Number) ms).longValue());
        });
    }

    /** One question at a time; of the words that come meanwhile only the newest are asked about. Once a job begins, the job opens what it needs. */
    private void ahead(String words) {
        if (aheadOff) return;
        if (aheadOut) { aheadNext = words; return; }
        aheadOut = true;
        aheadNext = null;
        int of = turns;
        calls.ahead(words.length() > WORDS_MAX ? words.substring(0, WORDS_MAX) : words, (said, wrong, code) -> {
            aheadOut = false;
            if ("bad_request".equals(code)) aheadOff = true; // an older PC: it opens the app with the job
            String app = said instanceof Map ? text(((Map<?, ?>) said).get("app")) : "";
            if (open && of == turns && idle() && !app.isEmpty() && !app.equals(opened)) { opened = app; calls.open(app); }
            String next = aheadNext;
            aheadNext = null;
            if (open && next != null && idle()) ahead(next);
        });
    }

    void words(String text) { words(text, null); }

    /** A finished part, spoken or typed. */
    void words(String text, MoonEar.How how) {
        if (!open) return;
        live = "";
        String words = line(text);
        if (words.isEmpty()) { bubble.changed(); return; }
        spokeAt = bubble.now();
        if (STOP.matcher(words.replaceAll("[\\s\\p{Punct}]+$", "")).matches()) {
            if (!running()) { close(); return; }
            waiting.clear();
            stop();
            bubble.changed();
            return;
        }
        if (idle()) turn = "";
        turn = SpokenAudio.join(turn, words);
        problem = null;
        waiting.add(words);
        this.how = how;
        howAt = bubble.now() - (how == null ? 0 : Math.max(0, how.firm));
        pump();
        bubble.changed();
    }

    void unheard() {
        if (!open) return;
        live = "";
        problem = "I couldn't hear that. Please say it again.";
        bubble.changed();
    }

    /** The ✕, or the moon again: job and microphone end together. */
    void close() {
        if (!open) return;
        open = false;
        if (running()) stop();
        bubble.over();
    }

    /** Asked every few seconds: an open microphone nobody talks to closes. */
    void look(boolean speaking) {
        if (running() || asking || speaking) spokeAt = bubble.now();
        else if (open && bubble.now() - spokeAt >= QUIET_MS) close();
    }

    private boolean idle() { return !running() && !asking && waiting.isEmpty(); }

    private void stop() {
        if (job != null) calls.stop(job);
        else stopping = true; // it has no id yet: as soon as it has
    }

    // ---- the PC ----

    private void pump() {
        if (!open || asking || waiting.isEmpty()) return;
        List<String> sent = new ArrayList<>(waiting);
        waiting.clear();
        told = how;
        toldAt = howAt;
        how = null;
        String joined = String.join(" ", sent);
        String words = joined.length() > WORDS_MAX ? joined.substring(0, WORDS_MAX) : joined;
        asking = true;
        if (job != null) { calls.say(job, words, (state, wrong, code) -> said(sent, state, wrong, code)); return; }
        starting = true;
        turns++;
        aheadNext = opened = null;
        step = "";
        ask = answer = null;
        calls.start(words, new ArrayList<>(earlier), (state, wrong, code) -> started(sent, state, wrong, code));
    }

    private void started(List<String> sent, Object state, String wrong, String code) {
        asking = false;
        if (wrong == null) { tries = 0; take(state, true); }
        starting = false;
        if (wrong != null && job == null) {
            if (stopping) waiting.clear();
            else if (again(sent, code)) return;
            else fail(wrong);
        }
        stopping = false;
        next();
    }

    private void said(List<String> sent, Object state, String wrong, String code) {
        asking = false;
        if (wrong == null) { tries = 0; tell(); take(state, false); }
        else if (again(sent, code)) return;
        else fail(wrong);
        next();
    }

    private void fail(String wrong) {
        tries = 0;
        waiting.clear();
        problem = wrong;
    }

    /** The PC takes no words just now: a job is still beginning or just ending. They wait a moment and go then, into it or as the next job. */
    private boolean again(List<String> sent, String code) {
        if (!open || !"conflict".equals(code) || ++tries > TRIES) return false;
        waiting.addAll(0, sent);
        if (how == null) { how = told; howAt = toldAt; }
        if (job == null) turn = String.join(" ", waiting);
        asking = true;
        bubble.later(() -> {
            asking = stopping = false;
            if (waiting.isEmpty()) tries = 0; // stopped meanwhile
            next();
        }, AGAIN_MS);
        return true;
    }

    private void next() {
        if (!open) return;
        pump();
        bubble.changed();
    }

    /** What all jobs do now (moonwalk.state). */
    void state(Object data) {
        take(data, false);
        next();
    }

    /** Only the person's own job on this phone counts. `began`: the answer to its start, where it may already be over. */
    private void take(Object data, boolean began) {
        Object jobs = data instanceof Map ? ((Map<?, ?>) data).get("jobs") : null;
        if (!(jobs instanceof List)) return;
        boolean there = job == null;
        if (job == null && starting) { // it runs before the call that began it is answered; older ones may still be listed
            String begun = null;
            for (Object one : (List<?>) jobs) {
                if (!(one instanceof Map)) continue;
                Map<?, ?> now = (Map<?, ?>) one;
                String id = text(now.get("id"));
                if (id.isEmpty() || past.contains(id) || now.get("agentId") != null || !device.equals(now.get("device"))) continue;
                if (now.get("end") == null) { begun = id; break; }
                if (began && begun == null) begun = id;
            }
            if (begun != null) { job = begun; starting = false; tell(); }
        }
        for (Object one : (List<?>) jobs) {
            if (!(one instanceof Map)) continue;
            Map<?, ?> now = (Map<?, ?>) one;
            String id = text(now.get("id"));
            if (id.isEmpty() || !id.equals(job)) continue;
            Object end = now.get("end");
            there = true;
            String doing = text(now.get("step"));
            if (!doing.equals(step)) problem = null;
            step = doing;
            ask = now.get("ask") instanceof Map ? text(((Map<?, ?>) now.get("ask")).get("text")) : null; // the next words are its answer
            if (ask != null && ask.isEmpty()) ask = null;
            if (end instanceof Map) ended((Map<?, ?>) end);
        }
        if (!there) ended(java.util.Collections.singletonMap("text", GONE)); // Autark started anew on the PC meanwhile
        if (stopping && job != null) { stopping = false; calls.stop(job); }
    }

    /** The job took the words: its log hears how they came. */
    private void tell() {
        if (job != null && told != null) calls.heard(job, told, Math.max(0, bubble.now() - toldAt));
        told = null;
    }

    private void ended(Map<?, ?> end) {
        if (job != null) past.add(job);
        job = null;
        stopping = false;
        ask = problem = null;
        String said = text(end.get("text"));
        answer = !said.isEmpty() ? said : "stopped".equals(end.get("kind")) ? "Stopped." : "Done.";
        if (!turn.isEmpty()) earlier.add(turn.length() > WORDS_MAX ? turn.substring(0, WORDS_MAX) : turn);
        if (earlier.size() > EARLIER) earlier.remove(0);
        spokeAt = bubble.now();
        if (!waiting.isEmpty()) turn = String.join(" ", waiting); // said into its last moment: the next job
    }

    private static String text(Object value) { return value instanceof String ? ((String) value).trim() : ""; }

    /** One line without control characters. */
    private static String line(String words) { return words.replaceAll("[\\s\\p{Cntrl}]+", " ").trim(); }
}
