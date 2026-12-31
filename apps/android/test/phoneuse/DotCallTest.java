// Owns: host checks of the bubble's call (owner 19.11.2026: without the app coming up): the app steps back once the page's
// call is connected and only for a tap from outside, the dot shows it, a tap ends it, a call that never starts or that ends
// is said once – and the wiring of that into the bubble, the activity and the service. Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class DotCallTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static String method(String source, String signature) {
        int at = source.indexOf(signature);
        check(at >= 0, "there is " + signature);
        return source.substring(at, source.indexOf("\n    }\n", at));
    }

    public static void main(String[] args) throws Exception {
        // From another app: back as soon as the voice is connected, not before, and only once.
        DotCall call = new DotCall();
        int[] looks = { 0 };
        call.watch(() -> looks[0]++);
        call.ask("chat", true, 1_000);
        check(call.active() && call.dot() == DotCall.Dot.CONNECTING && looks[0] == 1, "the dot shows the call from the tap on");
        check(call.heard(true, false, 1_500) == DotCall.Step.NOTHING, "still connecting: the app stays");
        check(call.heard(true, true, 2_500) == DotCall.Step.BACK && call.dot() == DotCall.Dot.LIVE, "connected: back, and the ring is live");
        check(call.heard(true, true, 9_000) == DotCall.Step.NOTHING, "never a second step back");
        check(call.overIn(100_000) == -1 && call.due(100_000) == DotCall.Over.NO, "a running call is never over by time");

        // One tap on the dot ends it.
        check(call.end() && !call.active() && call.dot() == DotCall.Dot.NONE, "the tap ends the call");
        check(!call.end(), "no second end");
        check(call.heard(false, false, 10_000) == DotCall.Step.NOTHING && call.due(60_000) == DotCall.Over.NO, "an ended call is not said again");
        check(call.heard(true, true, 11_000) == DotCall.Step.NOTHING && !call.active(), "a call started in the app is not the bubble's");
        call.heard(false, false, 12_000);

        // Tapped inside the Autark app: the app stays. A call that runs already: it stays too.
        call = new DotCall();
        call.ask("chat", false, 0);
        check(call.heard(true, true, 1_000) == DotCall.Step.NOTHING && call.dot() == DotCall.Dot.LIVE, "from inside the app nothing steps back");
        call = new DotCall();
        call.heard(true, true, 0);
        call.ask("chat", true, 1_000);
        check(call.heard(true, true, 1_200) == DotCall.Step.NOTHING, "while another call runs the app stays");

        // The person left the app before it connected: nothing is stepped back later.
        call = new DotCall();
        call.ask("chat", true, 0);
        call.heard(true, false, 500);
        call.left();
        check(call.heard(true, true, 1_000) == DotCall.Step.NOTHING, "no step back after the app was left");

        // The live voice hands over to the free one: the page's voice goes off and on again – still one call.
        call = new DotCall();
        call.ask("chat", true, 0);
        call.heard(true, false, 500);
        call.heard(false, false, 3_000);
        check(call.overIn(3_000) == DotCall.GAP_MS && call.due(4_000) == DotCall.Over.NO, "a short gap is no end");
        check(call.heard(true, true, 4_500) == DotCall.Step.BACK, "back once the other voice is up");
        call.heard(false, false, 60_000);
        check(call.dot() == DotCall.Dot.CONNECTING && call.due(60_000 + DotCall.GAP_MS) == DotCall.Over.ENDED && !call.active(), "off for good: the call ended");
        check(call.due(90_000) == DotCall.Over.NO, "said once");

        // 24.12.2026 (7.1.28): the page hears how long it may still start the call, from the tap on, and never after the bubble gave up.
        call = new DotCall();
        check(call.startLeft("chat", 0) == -1, "no call was asked for");
        call.ask("chat", true, 1_000);
        check(call.startLeft("chat", 4_400) == DotCall.START_MS - 3_400 && call.startLeft("other", 4_400) == -1 && call.startLeft(null, 4_400) == -1, "the rest of the bubble's wait, for its own chat");
        check(call.due(1_000 + DotCall.START_MS) == DotCall.Over.FAILED && call.startLeft("chat", 1_000 + DotCall.START_MS) == 0 && call.startLeft("chat", 2_000) == 0, "given up: no call any more");
        call.ask("chat", true, 50_000);
        call.end();
        check(call.startLeft("chat", 51_000) == DotCall.START_MS - 1_000 && call.heard(true, false, 52_000) == DotCall.Step.STOP, "ended on the dot before it began: the page's late start is stopped");
        check(call.startLeft("chat", 53_000) == 0 && call.heard(false, false, 53_100) == DotCall.Step.NOTHING, "and none after it");
        call.askQuiet("chat", 100_000);
        check(call.due(100_000 + DotCall.QUIET_MS) == DotCall.Over.APP && call.startLeft("chat", 100_000 + DotCall.QUIET_MS) == 0, "the page behind did not take it");
        call.ask("chat", true, 105_100);
        check(call.startLeft("chat", 105_100) == DotCall.START_MS, "the way through the app counts from its own start");

        // A call that never starts, or never connects, is a failure said once.
        call = new DotCall();
        call.ask("chat", true, 0);
        check(call.overIn(0) == DotCall.START_MS && call.due(DotCall.START_MS - 1) == DotCall.Over.NO, "the page has its time");
        check(call.due(DotCall.START_MS) == DotCall.Over.FAILED && !call.active(), "no call: failed");
        call = new DotCall();
        call.ask("chat", true, 0);
        call.heard(true, false, 1_000);
        call.heard(false, false, 2_000);
        check(call.due(2_000 + DotCall.GAP_MS) == DotCall.Over.FAILED, "went off before it connected: failed");
        call = new DotCall();
        call.ask("chat", true, 0);
        call.drop();
        check(!call.active() && call.due(DotCall.START_MS) == DotCall.Over.NO, "the app did not open: no call, no second line");

        // Ended on the dot before the page had started it: ended as soon as the page has it, only that once.
        call = new DotCall();
        call.ask("chat", true, 0);
        check(!call.end() && !call.active(), "a tap before the page has the call ends it, with no End to send yet");
        check(call.heard(true, false, 2_000) == DotCall.Step.STOP, "the late start is stopped");
        check(call.heard(true, true, 3_000) == DotCall.Step.NOTHING, "once");
        call = new DotCall();
        call.ask("chat", true, 0);
        call.end();
        check(call.heard(true, true, DotCall.START_MS + 1) == DotCall.Step.NOTHING, "a much later call is the person's own");
        call = new DotCall();
        call.ask("chat", true, 0);
        call.heard(true, false, 500);
        check(call.end(), "the page holds the call: End goes to it");
        // 2.1.115: hung up while the app was still coming up for the call: it steps back behind the other app, once, and only
        // after the page has let the call go.
        check(call.goesHome() && !call.goesHome(), "hung up before the voice stood: the app that came up for it goes again, once");
        call = new DotCall();
        call.ask("chat", true, 0);
        call.end();
        check(!call.goesHome(), "the page has not started the call yet: the app stays until it has, else it would start later");
        check(call.heard(true, false, 2_000) == DotCall.Step.STOP && call.goesHome(), "stopped as it starts: now the app goes");
        call = new DotCall();
        call.ask("chat", false, 0);
        call.heard(true, false, 500);
        call.end();
        check(!call.goesHome(), "called from inside the app: it stays");
        call = new DotCall();
        call.ask("chat", true, 0);
        call.heard(true, false, 500);
        call.heard(true, true, 900);
        call.end();
        check(!call.goesHome(), "the app went back when the voice stood: nothing is owed");
        call = new DotCall();
        call.ask("chat", true, 0);
        call.end();
        call.left();
        check(call.heard(true, false, 2_000) == DotCall.Step.STOP && !call.goesHome(), "the person left the app meanwhile: nothing moves");
        // Tapped between two voices of a long call: the other voice is stopped when it comes.
        call = new DotCall();
        call.ask("chat", true, 0);
        call.heard(true, true, 500);
        call.heard(false, false, 60_000);
        check(!call.end(), "nothing to send in the gap");
        check(call.heard(true, false, 61_000) == DotCall.Step.STOP, "the next voice of the ended call is stopped");

        // Stanislaus, 22.12.2026: "da geht es in die Autark-App rein, dann geht's wieder raus … und die Bubble geht zu". Handed to
        // the living page, the app neither comes up nor steps back – and a page that does not take the call gets today's way.
        call = new DotCall();
        call.askQuiet("chat", 1_000);
        check(call.active() && call.dot() == DotCall.Dot.CONNECTING, "a quiet call shows from the tap on");
        check(call.heard(true, false, 1_300) == DotCall.Step.NOTHING && call.heard(true, true, 2_500) == DotCall.Step.NOTHING, "connected: nothing steps back, for nothing came up");
        check(call.dot() == DotCall.Dot.LIVE && call.overIn(3_000) == -1, "it runs like any other");
        call.heard(false, false, 60_000);
        check(call.due(60_000 + DotCall.GAP_MS) == DotCall.Over.ENDED, "a quiet call that ran ends as ended, never with the app coming up");
        call = new DotCall();
        call.askQuiet("chat", 0);
        check(call.overIn(0) == DotCall.QUIET_MS && call.due(DotCall.QUIET_MS - 1) == DotCall.Over.NO, "the page behind has a short time");
        check(call.due(DotCall.QUIET_MS) == DotCall.Over.APP && !call.active(), "it did not take the call: the app has to come up");
        call.ask("chat", true, DotCall.QUIET_MS);
        check(call.heard(true, true, DotCall.QUIET_MS + 900) == DotCall.Step.BACK, "and then it is today's call, with the step back");
        call.heard(false, false, 60_000);
        check(call.due(60_000 + DotCall.GAP_MS) == DotCall.Over.ENDED, "the second way is not quiet any more");
        call = new DotCall();
        call.askQuiet("chat", 0);
        call.heard(true, false, 400);
        call.heard(false, false, 1_000);
        check(call.due(1_000 + DotCall.GAP_MS) == DotCall.Over.APP, "a voice that broke off before it was up is tried in the app too");
        call = new DotCall();
        call.askQuiet("chat", 0);
        call.end();
        check(call.due(DotCall.QUIET_MS) == DotCall.Over.NO, "ended by the person: the app does not come up after it");
        check(call.heard(true, false, DotCall.QUIET_MS + 500) == DotCall.Step.STOP, "and a late start is stopped");
        check(DotCall.initial("  mia").equals("M") && DotCall.initial(null).equals("☎") && DotCall.initial(" ").equals("☎") && DotCall.initial("übung").equals("Ü"), "the dot's letter");

        // 2.1.255: a late answer from the provider may reach the PC after End. The app already knows why the page went off.
        for (boolean quiet : new boolean[]{true, false}) {
            call = new DotCall();
            if (quiet) call.askQuiet("chat", 0); else call.ask("chat", false, 0);
            call.heard(true, false, 400);
            call.hungUp("chat");
            check(call.overIn(500) == -1, "the page still holds it");
            call.heard(false, false, 2_000);
            check(call.due(2_000) == DotCall.Over.ENDED && !call.active(), "no retry and no failure for a deliberate End");
            check(call.due(5_000) == DotCall.Over.NO, "no second report");
            call.askQuiet("chat", 6_000);
            call.heard(true, false, 6_100);
            call.hungUp("another");
            call.hungUp(null);
            call.heard(false, false, 7_000);
            check(call.due(7_000 + DotCall.GAP_MS) == DotCall.Over.APP, "a new tap, and End for a different chat, keep a real retry");
        }

        // 29.12.2026: a new call began 1.4 s after the one before had ended, on the button that had been End
        call = new DotCall();
        check(!call.justEnded(500), "no call ended yet: the first tap calls");
        call.askQuiet("chat", 1_000);
        call.heard(true, false, 1_400);
        call.end();
        call.ended(9_000);
        check(call.justEnded(9_000) && call.justEnded(10_400), "a second tap on End starts no new call");
        check(!call.justEnded(9_000 + DotCall.AGAIN_MS), "a moment later Call calls again");
        call.askQuiet("chat", 9_500);
        check(!call.justEnded(9_600), "a call on its way can be ended at once");

        // The wiring.
        String base = "app/src/main/java/com/teydralab/autark/android/";
        String button = source(base + "phoneuse/TodoButton.java");
        // 22.12.2026: the page behind the panel is asked first; neither the panel closes nor the app opens for it
        String tapped = method(button, "private void call()"), begun = method(button, "private void startCall(");
        int behind = begun.indexOf("behind && MainActivity.callBehind(route)"), quiet = begun.indexOf("DotCall.PHONE.askQuiet("), other = begun.indexOf("else callInApp();");
        check(behind > 0 && quiet > behind && other > quiet, "the living page takes the call, else the app");
        check(!(tapped + begun).contains("collapse()") && !(tapped + begun).contains("UnlockThen.open"), "the tap itself neither folds the panel nor opens the app");
        check(tapped.contains("startCall(link, headId, headTitle, route, look == Look.PANEL);"), "the living page takes a tapped call, behind the lock too where the setting allows it");
        check(method(button, "private void checkCall()").contains("DotCall.Over.APP") && method(button, "private void checkCall()").contains("callInApp();"), "a page that did not take it: the app comes up");
        String asked = method(button, "private void callInApp()");
        check(asked.contains("DotCall.PHONE.ask(callChat, !appFront, SystemClock.elapsedRealtime())"), "the bubble's call asks to be brought back");
        check(asked.indexOf("DotCall.PHONE.ask(") < asked.indexOf("UnlockThen.open(service, intent)"), "before the app opens");
        check(asked.contains("callPanel = look == Look.PANEL && (!wakePanel || callAhead);") && button.contains("callAhead = before != null && canAppend(link.origin());") && asked.indexOf("callPanel = look == Look.PANEL") < asked.indexOf("collapse();") && method(button, "void callBack()").contains("if (callPanel"), "the panel that had to close is there again after the step back");
        check(button.contains("if (DotCall.PHONE.active()) endCall(); else if (!aiTap()) call(); });"), "the open panel's call button ends its call");
        check(button.contains("\"Call\", () -> { if (tooSoon()) return; if (DotCall.PHONE.active())"), "a tap right after End starts no new call");
        check(method(button, "private void callEnded()").contains("DotCall.PHONE.ended("), "every end of a call is remembered");
        check(!method(button, "private void call()").contains("tooSoon()"), "a call that goes on after an unlock is never held back");
        check(button.contains("view.setOnClickListener((v) -> { if (DotCall.PHONE.active()) endCall(); else open(); });"), "a tap on the dot during the call ends it");
        String end = method(button, "private void endCall()");
        String hangUp = method(button, "private void hangUp()");
        check(end.contains("aiTap()") && end.contains("hangUp();") && hangUp.contains("DotCall.PHONE.end()") && hangUp.contains("KeepAlive.end(service)"), "the person's tap, through the notice's own End");
        check(hangUp.indexOf("KeepAlive.end(service)") < hangUp.indexOf("MainActivity.callHome()"), "End goes to the page first, then the app steps back");
        String look = method(button, "private void renderCall()");
        check(look.contains("DotCall.PHONE.dot()") && look.contains("ORANGE") && look.contains("callInitial"), "the dot shows the agent's letter in a live ring");
        check(method(button, "private boolean engaged()").contains("DotCall.PHONE.active()"), "the dot does not step aside during a call");
        check(method(button, "private boolean holdStart()").contains("DotCall.PHONE.active()"), "no second microphone take during a call");

        String main = source(base + "MainActivity.java");
        check(main.contains("DotCall.PHONE.heard(call, connected, SystemClock.elapsedRealtime())"), "the page's report is the one source");
        check(main.contains("step == DotCall.Step.BACK && !paused && KeepAlive.holdsMicrophone()) {\n            moveTaskToBack(true);"), "back only with the microphone held for the background");
        String taken = method(main, "public static boolean callBehind(String route)");
        String can = method(main, "public static boolean callsBehind()");
        check(taken.contains("if (!callsBehind()) return false;") && can.contains("&& here.paused &&") && can.contains("&& here.pageUp &&") && can.contains("&& !here.setup &&") && can.contains("&& !here.parked") && can.contains("&& here.pairing == null && Mic.allowed(here)"),
                "only a living page behind another app, with the microphone allowed");
        check(!taken.contains("startActivity") && !taken.contains("moveTask"), "nothing comes up for it");
        int seen = taken.indexOf("dispatchWindowVisibilityChanged(View.VISIBLE)");
        check(seen >= 0 && seen < taken.indexOf("evaluateJavascript("), "a page asleep since minutes counts as seen before it is asked, else it never answers");
        check(taken.contains("here.keys.postDelayed(here.asleep, DotCall.START_MS)") && main.contains("asleep = this::noCallCame") && method(main, "private void noCallCame()").contains("else sleepBehind();") && method(main, "public void voiceLive(boolean on, String kind, boolean connected, boolean starting)").contains("if (call && connected) sleepBehind();")
                && method(main, "private void sleepBehind()").contains("stoppedAt >= 0"), "and is out of sight again once the call stands or none came, never under the person's eyes");
        check(main.contains("DotCall.PHONE.left()"), "leaving the app forgets the step back");
        check(main.contains("step == DotCall.Step.STOP) { voiceStop(); callHome(); }") && method(main, "public static void callHome()").contains("!here.paused && DotCall.PHONE.goesHome()"), "a call hung up on the dot takes the app that came up for it along, never an app that is behind already");
        check(main.contains("if (web != null) { if (!voiceLive) web.onPause();"), "a live voice keeps the page running behind other apps");
        String port = source(base + "NativePort.java");
        check(port.contains("voice(in.optBoolean(\"on\"), text(in, \"kind\"), in.optBoolean(\"connected\"), "), "the page says when the call is connected");
        check(port.contains("case \"call.hungUp\": DotCall.PHONE.hungUp(text(in, \"chat\"))") && begun.contains("DotCall.PHONE.askQuiet(callChat,"), "End on the page names the bubble’s target");
        check(method(port, "private void sendOpened()").contains("long left = DotCall.PHONE.startLeft(chat, now);") && method(port, "private void sendOpened()").contains("if (left >= 0) out.put(\"left\", left);"), "the page hears how long the bubble still waits for its call");
        String keep = source(base + "KeepAlive.java");
        check(keep.contains("public static void end(Context context)") && keep.contains("public static boolean holdsMicrophone()"), "the service's stop and what it holds");
        System.out.println("DotCallTest: " + assertions + " assertions passed");
    }
}
