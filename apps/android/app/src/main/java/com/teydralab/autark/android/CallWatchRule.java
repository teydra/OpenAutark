// Owns: what another app's notification says about an incoming or running call, for Meetings (CallWatch): 'ringing', 'active' or
// 'ended', one report per change, which call it is (an app may use one notification key for the next call too) and what the PC
// has not taken yet (the latest per call, in memory only). The caller is left out of a report until the PC asks. A call is a
// notification of category "call" or with a CallStyle type; Autark's own and missed-call notices are none. Without that type a
// running time counts as answered, a full-screen request as ringing, anything else still going on as active. A notice without
// category and type under the key of a dialer's call seen ringing is still that call (a system dialer before CallStyle posts such).
// Never: imports Android, reads a notification that is no call, or keeps anything on disk.
package com.teydralab.autark.android;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

final class CallWatchRule {
    static final String RINGING = "ringing", ACTIVE = "active", ENDED = "ended";
    /** Android's values of the extra 'android.callType' (Notification.CallStyle). */
    static final int INCOMING = 1, ONGOING = 2, SCREENING = 3;
    private static final int KEY_MAX = 200, LABEL_MAX = 80, CALLER_MAX = 120, UNSENT_MAX = 20;
    private static final String OWN = "com.teydralab.autark.";

    /** The plain fields of one notification. */
    static final class Seen {
        final String key, app, category;
        final int callType;
        final boolean ongoing, fullScreen, timer, summary;

        Seen(String key, String app, String category, int callType, boolean ongoing, boolean fullScreen, boolean timer, boolean summary) {
            this.key = key; this.app = app; this.category = category; this.callType = callType;
            this.ongoing = ongoing; this.fullScreen = fullScreen; this.timer = timer; this.summary = summary;
        }
    }

    static final class Report {
        final String key, call, app, label, caller, state;
        /** Seen ringing at some point. */
        final boolean incoming;

        private Report(String key, String call, String app, String label, String caller, String state, boolean incoming) {
            this.key = key; this.call = call; this.app = app; this.label = label; this.caller = caller; this.state = state;
            this.incoming = incoming;
        }

        /** The params of appCalls.report, without the caller. */
        Map<String, Object> params() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("key", key);
            out.put("call", call);
            out.put("app", app);
            out.put("label", label);
            out.put("state", state);
            if (incoming) out.put("incoming", true);
            return out;
        }

        /** The same with the caller, '' for none: only after the PC asked (wantsCaller). */
        Map<String, Object> named() {
            Map<String, Object> out = params();
            out.put("caller", caller == null ? "" : caller);
            return out;
        }
    }

    /** By the notification's own key: the calls reported as still going on. */
    private final Map<String, Report> calls = new LinkedHashMap<>();
    private final Map<String, Report> unsent = new LinkedHashMap<>();

    /** Whether a notification is looked at any further. */
    static boolean isCall(String category, int callType) {
        return !"missed_call".equals(category) && ("call".equals(category) || callType != 0);
    }

    /** Also the next word of a call: a notice without category and type, under the key of a dialer's call seen ringing, still going on.
     *  A system dialer before CallStyle posts that once its call screen is up and when the call is answered. */
    boolean follows(String key, String category, int callType, boolean ongoing) {
        return isCall(category, callType) || continues(calls.get(key), category, ongoing);
    }

    private static boolean continues(Report before, String category, boolean ongoing) {
        return category == null && ongoing && before != null && before.incoming && dialer(before.app);
    }

    /** The phone's own dialer or call screen, by its package name. Another app's untyped notice under the key ends its call. */
    private static boolean dialer(String app) { return app.contains("dialer") || app.contains("incallui"); }

    /** The notification key of the call the PC knows by this short key and call id, or null once it is over. */
    String find(String key, String call) {
        for (Map.Entry<String, Report> one : calls.entrySet()) {
            if (one.getValue().key.equals(key) && one.getValue().call.equals(call)) return one.getKey();
        }
        return null;
    }

    /** Whether a call is on under this notification key. */
    boolean on(String key) { return calls.containsKey(key); }

    private static String state(Seen seen, Report last) {
        if (seen.summary || seen.app.startsWith(OWN)) return null;
        if (!isCall(seen.category, seen.callType)) {
            if (!continues(last, seen.category, seen.ongoing)) return null;
            return seen.timer ? ACTIVE : last.state; // the time runs: answered; else still ringing, or on hold
        }
        String before = last == null ? null : last.state;
        if (seen.callType == INCOMING || seen.callType == SCREENING) return RINGING;
        if (seen.callType == ONGOING || seen.ongoing && seen.timer) return ACTIVE;
        boolean going = seen.ongoing || seen.fullScreen;
        if (ACTIVE.equals(before)) return going ? ACTIVE : null; // an answered call does not ring again
        if (seen.fullScreen) return RINGING;
        return seen.ongoing ? ACTIVE : null;
    }

    /** A notification posted or changed: what to tell the PC, or null. */
    Report posted(Seen seen, String label, String caller) {
        Report before = calls.get(seen.key);
        String state = state(seen, before);
        if (state == null) return removed(seen.key); // it no longer says there is a call
        if (before != null && before.state.equals(state)) return null;
        // Once answered, many apps title the notice "Ongoing call": the name from the ring stays.
        String name = state.equals(ACTIVE) && before != null && before.caller != null ? before.caller : cut(caller, CALLER_MAX);
        String app = seen.app;
        boolean next = before == null || state.equals(RINGING) && before.state.equals(ACTIVE); // ringing again: another call
        Report now = new Report(shortKey(seen.key), next ? UUID.randomUUID().toString() : before.call, app,
                cut(label, LABEL_MAX) == null ? app : cut(label, LABEL_MAX), name, state,
                state.equals(RINGING) || !next && before.incoming);
        calls.put(seen.key, now);
        if (next && before != null) unsent.remove(before.call); // the call before is over: the PC closes it with this one
        return queue(now);
    }

    /** A notification went: 'ended' for a reported call, null for every other one. */
    Report removed(String key) {
        Report before = calls.remove(key);
        return before == null ? null : queue(new Report(before.key, before.call, before.app, before.label, before.caller, ENDED, before.incoming));
    }

    /** The listener goes or lost its access: every reported call ends. */
    List<Report> endAll() {
        List<Report> out = new ArrayList<>();
        for (String key : new ArrayList<>(calls.keySet())) out.add(removed(key));
        return out;
    }

    /** Whether this is still the last word on a call that goes on: only then is its caller worth sending. */
    boolean current(Report report) { return calls.containsValue(report); }

    /** The keys of the calls going on, for appCalls.here. */
    List<String> keys() {
        List<String> out = new ArrayList<>();
        for (Report one : calls.values()) out.add(one.key);
        return out;
    }

    /** Whether the PC's answer to a report asks for the caller. */
    static boolean wantsCaller(Object answer) {
        return answer instanceof Map && Boolean.TRUE.equals(((Map<?, ?>) answer).get("wantsCaller"));
    }

    /** What waits for the PC, oldest first. */
    List<Report> unsent() { return new ArrayList<>(unsent.values()); }

    /** The PC answered this report; a newer one of the same call keeps waiting. */
    void taken(Report report) {
        if (unsent.get(report.call) == report) unsent.remove(report.call);
    }

    private Report queue(Report report) {
        unsent.remove(report.call); // by call, not by key: the end of one call waits beside the next one under the same key
        unsent.put(report.call, report);
        if (unsent.size() > UNSENT_MAX) unsent.remove(unsent.keySet().iterator().next());
        return report;
    }

    /** A notification key can be longer than the PC takes: its start and a hash of the whole. */
    private static String shortKey(String key) {
        return key.length() <= KEY_MAX ? key : key.substring(0, KEY_MAX - 9) + "#" + Integer.toHexString(key.hashCode());
    }

    private static String cut(String text, int max) {
        String out = text == null ? "" : text.replaceAll("[\\r\\n]+", " ").trim(); // the PC refuses a line break
        if (out.length() > max) out = out.substring(0, Character.isHighSurrogate(out.charAt(max - 1)) ? max - 1 : max);
        return out.isEmpty() ? null : out;
    }
}
