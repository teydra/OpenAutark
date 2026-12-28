// Owns: which runtime runs a Moonwalk job of this phone (MoonWay) – the one inside the phone first, the PC when it cannot, a
// running job always where it began, and never two of them at one screen. Never: a call or a screen.
package com.teydralab.autark.android.phoneuse;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class MoonWayTest {
    private static final Map<String, Object> PHONE = Map.of("phone", true, "text", "Open the settings");
    private static int assertions;

    public static void main(String[] args) {
        whereItStarts();
        whereItGoesOn();
        oneAtTheScreen();
        bothAreTold();
        System.out.println("MoonWayTest: " + assertions + " assertions passed.");
    }

    private static void whereItStarts() {
        MoonWay moon = new MoonWay();
        check(moon.here("moonwalk.start", PHONE, true, 0) && moon.here(MoonWay.WARM, Map.of(), true, 0), "a job for this phone starts in the phone");
        check(!moon.here("moonwalk.start", PHONE, false, 0), "nothing runs in here: the PC, as before");
        check(!moon.here("moonwalk.start", Map.of("text", "Open the shop"), true, 0), "a job in the PC's browser is the PC's");
        check(MoonWay.pcMayStart("unavailable", false) && MoonWay.pcMayStart("invalid", false), "no account in here: the PC does it");
        check(!MoonWay.pcMayStart("conflict", false), "one works in here already: the person hears that");
        check(!MoonWay.pcMayStart("unavailable", true), "the answer was lost: it may have begun, so it is not started twice");
        moon.begins(false, "moonwalk:pc", 0);
        check(!moon.here("moonwalk.start", PHONE, true, 1) && !moon.here(MoonWay.WARM, Map.of(), true, 1), "the PC's job works on this screen: it says so itself");
    }

    private static void whereItGoesOn() {
        MoonWay moon = new MoonWay();
        check(!moon.here("moonwalk.state", Map.of(), true, 0) && !moon.here("moonwalk.stop", Map.of("id", "a"), true, 0), "no job in here: state and stop are the PC's");
        Map<String, Object> asks = new HashMap<>(Map.of("id", "a", "ask", Map.of("text", "Which of the two?")));
        moon.heard(true, Map.of("jobs", List.of(asks, Map.of("id", "old", "end", "done"))), false);
        check(moon.here("moonwalk.state", Map.of(), true, 0), "its state, with what it asks, comes from in here");
        for (String method : new String[] { "moonwalk.say", "moonwalk.stop" })
            check(moon.here(method, Map.of("id", "a", "text", "The first"), true, 0), method + " goes to the runtime that runs it");
        check(!moon.here("moonwalk.say", Map.of("id", "b", "text", "x"), true, 0) && !moon.here("moonwalk.say", Map.of("id", "old"), true, 0), "another job's words do not");
        moon.heard(true, "not a state", false);
        moon.heard(false, Map.of("jobs", List.of()), false);
        moon.gone(true);
        check(moon.here("moonwalk.say", Map.of("id", "a"), true, 0), "a short break of the way does not lose the job");
        moon.heard(true, Map.of("jobs", List.of()), false);
        check(!moon.here("moonwalk.say", Map.of("id", "a"), true, 0), "over");
    }

    private static void oneAtTheScreen() {
        MoonWay moon = new MoonWay();
        check(moon.begins(true, "moonwalk:a", 0) && !moon.begins(false, "moonwalk:b", 1) && !moon.begins(false, "a colleague's", 1), "the PC's steps wait while the phone's job works");
        check(moon.begins(true, "moonwalk:a", 2), "its own go on");
        moon.over(true, "moonwalk:other");
        check(!moon.begins(false, "moonwalk:b", 3), "another job's end frees nothing");
        moon.alive(true, "moonwalk:a", MoonWay.QUIET_MS);
        check(!moon.begins(false, "moonwalk:b", MoonWay.QUIET_MS + 5), "a sign of life counts");
        check(moon.begins(false, "moonwalk:b", 2 * MoonWay.QUIET_MS), "a silent one does not hold the screen for ever");
        MoonWay over = new MoonWay();
        over.begins(true, "moonwalk:a", 0);
        over.over(true, "moonwalk:a");
        check(over.begins(false, "moonwalk:b", 1) && !over.begins(true, "moonwalk:c", 2), "once over, the other may, and then it holds");
        over.gone(false);
        check(over.begins(true, "moonwalk:c", 3), "its way ended");
        check(over.begins(true, "a colleague's", 4) && !new MoonWay().here("moonwalk.say", Map.of("id", "x"), true, 0), "a colleague's step keeps nobody out");
    }

    /** The live session (MoonTalk) ends a job it no longer finds in a state: what the PC tells must not end the phone's. */
    private static void bothAreTold() {
        MoonWay moon = new MoonWay();
        List<String> into = new java.util.ArrayList<>();
        MoonTalk talk = new MoonTalk(new MoonTalk.Calls() {
            @Override public void start(String job, List<String> earlier, MoonTalk.Reply reply) { reply.done(moon.heard(true, state("here", "Reading"), false), null, null); }
            @Override public void say(String id, String words, MoonTalk.Reply reply) { into.add(id + " " + words + " " + moon.here("moonwalk.say", Map.of("id", id), true, 0)); reply.done(moon.heard(true, state("here", "Typing"), false), null, null); }
            @Override public void stop(String id) {}
        }, new MoonTalk.Bubble() {
            @Override public void changed() {}
            @Override public void over() {}
            @Override public void later(Runnable then, long ms) {}
            @Override public long now() { return 0; }
        }, "dev_phone");
        talk.words("Open the settings");
        talk.state(moon.heard(false, state("other", "Scrolling"), false));
        check(talk.running() && "Reading".equals(talk.line()), "a state of the PC does not end the job in here");
        talk.words("and make it brighter");
        check(into.equals(List.of("here and make it brighter true")), "words added midway go to the phone's own runtime");
        talk.state(moon.heard(true, Map.of("jobs", List.of()), false));
        check(!talk.running(), "its own runtime no longer knows it: over");
        Object all = moon.heard(true, state("here", "Reading"), false);
        check(((List<?>) ((Map<?, ?>) all).get("jobs")).size() == 2, "both runtimes' jobs, its own first");
        all = moon.heard(true, state("here", "Reading"), true);
        check(((List<?>) ((Map<?, ?>) all).get("jobs")).size() == 1, "linked to the phone alone: what a PC told before is gone");
        check("x".equals(moon.heard(false, "x", false)), "another answer stays as it is");
    }

    private static Map<String, Object> state(String id, String step) {
        return Map.of("at", 1, "jobs", List.of(Map.of("id", id, "device", "dev_phone", "step", step)));
    }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
