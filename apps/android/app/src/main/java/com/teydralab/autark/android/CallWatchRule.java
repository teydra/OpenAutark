// Owns: what another app's notification says about an incoming or running call, for Meetings (CallWatch): 'ringing', 'active' or
// 'ended', one report per change, and what the PC has not taken yet (the latest per call, in memory only). A call is a
// notification of category "call" or with a CallStyle type; Autark's own and missed-call notices are none. Without that type a
// running time counts as answered, a full-screen request as ringing, anything else still going on as active.
// Never: imports Android, reads a notification that is no call, or keeps anything on disk.
package com.teydralab.autark.android;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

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
        final String key, app, label, caller, state;

        private Report(String key, String app, String label, String caller, String state) {
            this.key = key; this.app = app; this.label = label; this.caller = caller; this.state = state;
        }

        /** The params of appCalls.report. */
        Map<String, Object> params() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("key", key);
            out.put("app", app);
            out.put("label", label);
            if (caller != null) out.put("caller", caller);
            out.put("state", state);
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

    private static String state(Seen seen, String before) {
        if (seen.summary || seen.app.startsWith(OWN) || !isCall(seen.category, seen.callType)) return null;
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
        String state = state(seen, before == null ? null : before.state);
        if (state == null) return removed(seen.key); // it no longer says there is a call
        if (before != null && before.state.equals(state)) return null;
        // Once answered, many apps title the notice "Ongoing call": the name from the ring stays.
        String name = state.equals(ACTIVE) && before != null && before.caller != null ? before.caller : cut(caller, CALLER_MAX);
        String app = seen.app;
        Report now = new Report(shortKey(seen.key), app, cut(label, LABEL_MAX) == null ? app : cut(label, LABEL_MAX), name, state);
        calls.put(seen.key, now);
        return queue(now);
    }

    /** A notification went: 'ended' for a reported call, null for every other one. */
    Report removed(String key) {
        Report before = calls.remove(key);
        return before == null ? null : queue(new Report(before.key, before.app, before.label, before.caller, ENDED));
    }

    /** The listener goes or lost its access: every reported call ends. */
    List<Report> endAll() {
        List<Report> out = new ArrayList<>();
        for (String key : new ArrayList<>(calls.keySet())) out.add(removed(key));
        return out;
    }

    /** What waits for the PC, oldest first. */
    List<Report> unsent() { return new ArrayList<>(unsent.values()); }

    /** The PC answered this report; a newer one of the same call keeps waiting. */
    void taken(Report report) {
        if (unsent.get(report.key) == report) unsent.remove(report.key);
    }

    private Report queue(Report report) {
        unsent.remove(report.key);
        unsent.put(report.key, report);
        if (unsent.size() > UNSENT_MAX) unsent.remove(unsent.keySet().iterator().next());
        return report;
    }

    /** A notification key can be longer than the PC takes: its start and a hash of the whole. */
    private static String shortKey(String key) {
        return key.length() <= KEY_MAX ? key : key.substring(0, KEY_MAX - 9) + "#" + Integer.toHexString(key.hashCode());
    }

    private static String cut(String text, int max) {
        String out = text == null ? "" : text.trim();
        if (out.length() > max) out = out.substring(0, Character.isHighSurrogate(out.charAt(max - 1)) ? max - 1 : max);
        return out.isEmpty() ? null : out;
    }
}
