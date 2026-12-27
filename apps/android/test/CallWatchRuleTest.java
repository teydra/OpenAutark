// Owns: host checks of what another app's call notice becomes (CallWatchRule) – ringing, active, ended, one report per change,
// what waits for the PC – and the wiring that cannot be run here but can be read: the listener in the manifest and not in
// playLite, the report's method, and the attach answer that sends what waits. Never: claims a notice is heard (needs a phone).
package com.teydralab.autark.android;

import java.util.List;
import java.util.Map;

public final class CallWatchRuleTest {
    private static final String APP = "example.messenger";
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static CallWatchRule.Seen seen(String key, int type, boolean ongoing, boolean fullScreen) {
        return new CallWatchRule.Seen(key, APP, "call", type, ongoing, fullScreen, false, false);
    }

    private static String state(CallWatchRule.Report report) { return report == null ? null : report.state; }

    private static void styled() {
        CallWatchRule rule = new CallWatchRule();
        CallWatchRule.Report ring = rule.posted(seen("k", CallWatchRule.INCOMING, true, true), "Messenger", " Ava ");
        check(ring.params().toString().equals("{key=k, call=" + ring.call + ", app=" + APP + ", label=Messenger, state=ringing, incoming=true}"), "the params, no caller: " + ring.params());
        check("Ava".equals(ring.named().get("caller")), "the caller when asked");
        check(CallWatchRule.wantsCaller(java.util.Collections.singletonMap("wantsCaller", true)) && !CallWatchRule.wantsCaller(java.util.Collections.singletonMap("shown", true)) && !CallWatchRule.wantsCaller(null), "only when the PC says so");
        check(rule.posted(seen("k", CallWatchRule.INCOMING, true, true), "Messenger", "Ava") == null, "a repost says nothing");
        CallWatchRule.Report on = rule.posted(seen("k", CallWatchRule.ONGOING, true, false), "Messenger", "Ongoing call");
        check("active".equals(on.state) && "Ava".equals(on.caller), "answered, and the ring's name stays");
        check(on.call.equals(ring.call) && on.incoming && rule.current(on) && !rule.current(ring), "the same call, incoming, the last word");
        check(rule.keys().equals(java.util.Collections.singletonList("k")), "the calls on");
        CallWatchRule.Report end = rule.removed("k");
        check("ended".equals(end.state) && "Ava".equals(end.caller), "the notice goes: ended");
        check(rule.removed("k") == null && rule.removed("never") == null, "nothing reported, nothing ended");
        check("ringing".equals(state(rule.posted(seen("s", CallWatchRule.SCREENING, true, false), "Phone", null))), "screening rings");
        check("".equals(rule.posted(seen("n", CallWatchRule.INCOMING, true, true), "Phone", " ").named().get("caller")), "no name: an empty caller");
        CallWatchRule.Seen noCategory = new CallWatchRule.Seen("c", APP, null, CallWatchRule.ONGOING, true, false, false, false);
        check("active".equals(state(rule.posted(noCategory, "Messenger", "Ava"))), "CallStyle without a category; active without a ring");
    }

    private static void again() {
        CallWatchRule rule = new CallWatchRule();
        CallWatchRule.Report first = rule.posted(seen("k", CallWatchRule.INCOMING, true, true), "Phone", "Ava");
        rule.posted(seen("k", CallWatchRule.ONGOING, true, false), "Phone", "Ava");
        CallWatchRule.Report second = rule.posted(seen("k", CallWatchRule.INCOMING, true, true), "Phone", "Ben");
        check(!second.call.equals(first.call) && "Ben".equals(second.caller), "ringing on an answered key: another call");
        rule.removed("k");
        CallWatchRule.Report third = rule.posted(seen("k", CallWatchRule.INCOMING, true, true), "Phone", "Cy");
        check(!third.call.equals(second.call), "the key after its notice went: another call");
        CallWatchRule.Report out = rule.posted(seen("out", CallWatchRule.ONGOING, true, false), "Phone", "Dee");
        check(!out.incoming && !out.params().containsKey("incoming"), "never rang: outgoing");
    }

    private static void plain() {
        CallWatchRule rule = new CallWatchRule();
        check("ringing".equals(state(rule.posted(seen("k", 0, true, true), "Messenger", "Ava"))), "a full-screen request rings");
        check("active".equals(state(rule.posted(seen("k", 0, true, false), "Messenger", "Ava"))), "still going on without it: answered");
        check(rule.posted(seen("k", 0, true, true), "Messenger", "Ava") == null, "an answered call does not ring again");
        check("active".equals(state(rule.posted(seen("o", 0, true, false), "Messenger", "Ava"))), "first seen going on");
        CallWatchRule.Seen counting = new CallWatchRule.Seen("t", APP, "call", 0, true, true, true, false);
        check("active".equals(state(rule.posted(counting, "Messenger", "Ava"))), "a running time is an answered call");
        check(rule.posted(seen("m", 0, false, false), "Phone", "Ava") == null, "neither going on nor asking for the screen: no call");
    }

    private static void ignored() {
        CallWatchRule rule = new CallWatchRule();
        check(CallWatchRule.isCall("call", 0) && CallWatchRule.isCall(null, 1), "call notices");
        check(!CallWatchRule.isCall("msg", 0) && !CallWatchRule.isCall(null, 0) && !CallWatchRule.isCall("missed_call", 1), "all others");
        for (CallWatchRule.Seen one : new CallWatchRule.Seen[] {
                new CallWatchRule.Seen("a", APP, "msg", 0, true, true, false, false),
                new CallWatchRule.Seen("b", APP, "missed_call", 0, true, true, false, false),
                new CallWatchRule.Seen("c", APP, "call", 1, true, true, false, true),
                new CallWatchRule.Seen("d", "com.teydralab.autark.android", "call", 1, true, true, false, false),
                new CallWatchRule.Seen("e", "com.teydralab.autark.android.preview", "call", 1, true, true, false, false) }) {
            check(rule.posted(one, "x", "y") == null && rule.removed(one.key) == null, "ignored: " + one.key);
        }
        check(rule.unsent().isEmpty(), "nothing waits for the PC");
        rule.posted(seen("k", CallWatchRule.INCOMING, true, true), "Messenger", "Ava");
        check("ended".equals(state(rule.posted(new CallWatchRule.Seen("k", APP, "missed_call", 0, false, false, false, false), "Messenger", "Ava"))),
                "the same notice turned into a missed call ends the ring");
    }

    private static void waiting() {
        CallWatchRule rule = new CallWatchRule();
        CallWatchRule.Report ring = rule.posted(seen("k", CallWatchRule.INCOMING, true, true), "Messenger", "Ava");
        CallWatchRule.Report on = rule.posted(seen("k", CallWatchRule.ONGOING, true, false), "Messenger", "Ava");
        check(rule.unsent().size() == 1 && rule.unsent().get(0) == on, "the latest word per call");
        rule.taken(ring);
        check(rule.unsent().size() == 1, "an older answer leaves the newer word waiting");
        rule.taken(on);
        check(rule.unsent().isEmpty(), "taken");
        rule.posted(seen("j", CallWatchRule.INCOMING, true, true), "Messenger", "Ben");
        List<CallWatchRule.Report> ended = rule.endAll();
        check(ended.size() == 2 && "ended".equals(ended.get(0).state) && "ended".equals(ended.get(1).state), "the listener goes: all end");
        check(rule.endAll().isEmpty() && rule.unsent().size() == 2, "once, and they wait");
        for (int i = 0; i < 50; i++) rule.posted(seen("many" + i, CallWatchRule.INCOMING, true, true), "Messenger", "Ava");
        check(rule.unsent().size() == 20, "bounded");
    }

    private static void sameKey() {
        CallWatchRule rule = new CallWatchRule();
        CallWatchRule.Report a = rule.posted(seen("k", CallWatchRule.INCOMING, true, true), "Phone", "Ava");
        rule.removed("k");
        rule.posted(seen("k", CallWatchRule.INCOMING, true, true), "Phone", "Ben");
        CallWatchRule.Report b = rule.posted(seen("k", CallWatchRule.ONGOING, true, false), "Phone", "Ben");
        check(rule.unsent().size() == 2 && a.call.equals(rule.unsent().get(0).call) && "ended".equals(rule.unsent().get(0).state)
                && rule.unsent().get(1) == b, "the end of one call waits before the next under the same key");
        CallWatchRule.Report c = rule.posted(seen("k", CallWatchRule.INCOMING, true, true), "Phone", "Cy");
        check(rule.unsent().size() == 2 && rule.unsent().get(1) == c, "ringing on an answered key: only the new call's word waits");
        check("Ava Lee".equals(rule.posted(seen("n", CallWatchRule.INCOMING, true, true), "Phone", "Ava\r\nLee").caller), "no line break");
    }

    private static void cut() {
        CallWatchRule rule = new CallWatchRule();
        String key = new String(new char[300]).replace('\0', 'k'), name = new String(new char[119]).replace('\0', 'n') + "\uD83D\uDE00";
        CallWatchRule.Report one = rule.posted(seen(key + "1", CallWatchRule.INCOMING, true, true), name + name, name);
        CallWatchRule.Report two = rule.posted(seen(key + "2", CallWatchRule.INCOMING, true, true), null, name);
        check(one.key.length() <= 200 && !one.key.equals(two.key), "a long key is cut and stays its own");
        check(one.label.length() == 80 && one.caller.length() == 119, "label and caller cut, no half character");
        check(APP.equals(two.label), "no label: the package");
        Map<String, Object> end = rule.removed(key + "1").params();
        check(end.get("key").equals(one.key) && "ended".equals(end.get("state")), "ended under the same key");
    }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static void wiring() throws java.io.IOException {
        String manifest = source("app/src/main/AndroidManifest.xml"), lite = source("app/src/playLite/AndroidManifest.xml");
        check(manifest.contains("android:name=\".CallWatch\"") && manifest.contains("android.permission.BIND_NOTIFICATION_LISTENER_SERVICE")
                && manifest.contains("android.service.notification.NotificationListenerService"), "the listener is declared");
        check(lite.contains("<service android:name=\".CallWatch\" tools:node=\"remove\" />"), "not in playLite");
        String folder = "app/src/main/java/com/teydralab/autark/android/";
        check(source(folder + "CallWatch.java").contains("\"appCalls.report\""), "the report's method");
        check(source(folder + "phoneuse/UseLink.java").contains("CallWatch.linked(UseLink.this)"), "the attach answer sends what waits");
        check(source(folder + "NativePort.java").contains("case \"callWatch\":"), "the page asks");
    }

    public static void main(String[] args) throws Exception {
        styled();
        again();
        plain();
        ignored();
        waiting();
        sameKey();
        cut();
        wiring();
        System.out.println("CallWatchRuleTest PASS (" + assertions + " checks)");
    }
}
