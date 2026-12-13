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
        call.ask(true, 1_000);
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
        call.ask(false, 0);
        check(call.heard(true, true, 1_000) == DotCall.Step.NOTHING && call.dot() == DotCall.Dot.LIVE, "from inside the app nothing steps back");
        call = new DotCall();
        call.heard(true, true, 0);
        call.ask(true, 1_000);
        check(call.heard(true, true, 1_200) == DotCall.Step.NOTHING, "while another call runs the app stays");

        // The person left the app before it connected: nothing is stepped back later.
        call = new DotCall();
        call.ask(true, 0);
        call.heard(true, false, 500);
        call.left();
        check(call.heard(true, true, 1_000) == DotCall.Step.NOTHING, "no step back after the app was left");

        // The live voice hands over to the free one: the page's voice goes off and on again – still one call.
        call = new DotCall();
        call.ask(true, 0);
        call.heard(true, false, 500);
        call.heard(false, false, 3_000);
        check(call.overIn(3_000) == DotCall.GAP_MS && call.due(4_000) == DotCall.Over.NO, "a short gap is no end");
        check(call.heard(true, true, 4_500) == DotCall.Step.BACK, "back once the other voice is up");
        call.heard(false, false, 60_000);
        check(call.dot() == DotCall.Dot.CONNECTING && call.due(60_000 + DotCall.GAP_MS) == DotCall.Over.ENDED && !call.active(), "off for good: the call ended");
        check(call.due(90_000) == DotCall.Over.NO, "said once");

        // A call that never starts, or never connects, is a failure said once.
        call = new DotCall();
        call.ask(true, 0);
        check(call.overIn(0) == DotCall.START_MS && call.due(DotCall.START_MS - 1) == DotCall.Over.NO, "the page has its time");
        check(call.due(DotCall.START_MS) == DotCall.Over.FAILED && !call.active(), "no call: failed");
        call = new DotCall();
        call.ask(true, 0);
        call.heard(true, false, 1_000);
        call.heard(false, false, 2_000);
        check(call.due(2_000 + DotCall.GAP_MS) == DotCall.Over.FAILED, "went off before it connected: failed");
        call = new DotCall();
        call.ask(true, 0);
        call.drop();
        check(!call.active() && call.due(DotCall.START_MS) == DotCall.Over.NO, "the app did not open: no call, no second line");

        // Ended on the dot before the page had started it: ended as soon as the page has it, only that once.
        call = new DotCall();
        call.ask(true, 0);
        check(!call.end() && !call.active(), "a tap before the page has the call ends it, with no End to send yet");
        check(call.heard(true, false, 2_000) == DotCall.Step.STOP, "the late start is stopped");
        check(call.heard(true, true, 3_000) == DotCall.Step.NOTHING, "once");
        call = new DotCall();
        call.ask(true, 0);
        call.end();
        check(call.heard(true, true, DotCall.START_MS + 1) == DotCall.Step.NOTHING, "a much later call is the person's own");
        call = new DotCall();
        call.ask(true, 0);
        call.heard(true, false, 500);
        check(call.end(), "the page holds the call: End goes to it");
        // Tapped between two voices of a long call: the other voice is stopped when it comes.
        call = new DotCall();
        call.ask(true, 0);
        call.heard(true, true, 500);
        call.heard(false, false, 60_000);
        check(!call.end(), "nothing to send in the gap");
        check(call.heard(true, false, 61_000) == DotCall.Step.STOP, "the next voice of the ended call is stopped");

        check(DotCall.initial("  mia").equals("M") && DotCall.initial(null).equals("☎") && DotCall.initial(" ").equals("☎") && DotCall.initial("übung").equals("Ü"), "the dot's letter");

        // The wiring.
        String base = "app/src/main/java/com/teydralab/autark/android/";
        String button = source(base + "phoneuse/TodoButton.java");
        String asked = method(button, "private void call()");
        check(asked.contains("DotCall.PHONE.ask(!appFront, SystemClock.elapsedRealtime())"), "the bubble's call asks to be brought back");
        check(asked.indexOf("DotCall.PHONE.ask(") < asked.indexOf("UnlockThen.open(service, intent)"), "before the app opens");
        check(button.contains("view.setOnClickListener((v) -> { if (DotCall.PHONE.active()) endCall(); else open(); });"), "a tap on the dot during the call ends it");
        String end = method(button, "private void endCall()");
        check(end.contains("aiTap()") && end.contains("DotCall.PHONE.end()") && end.contains("KeepAlive.end(service)"), "the person's tap, through the notice's own End");
        String look = method(button, "private void renderCall()");
        check(look.contains("DotCall.PHONE.dot()") && look.contains("ORANGE") && look.contains("callInitial"), "the dot shows the agent's letter in a live ring");
        check(method(button, "private boolean engaged()").contains("DotCall.PHONE.active()"), "the dot does not step aside during a call");
        check(method(button, "private boolean holdStart()").contains("DotCall.PHONE.active()"), "no second microphone take during a call");

        String main = source(base + "MainActivity.java");
        check(main.contains("DotCall.PHONE.heard(call, connected, SystemClock.elapsedRealtime())"), "the page's report is the one source");
        check(main.contains("step == DotCall.Step.BACK && !paused && KeepAlive.holdsMicrophone()) moveTaskToBack(true);"), "back only with the microphone held for the background");
        check(main.contains("DotCall.PHONE.left()"), "leaving the app forgets the step back");
        check(main.contains("if (web != null) { if (!voiceLive) web.onPause();"), "a live voice keeps the page running behind other apps");
        String port = source(base + "NativePort.java");
        check(port.contains("voice(in.optBoolean(\"on\"), text(in, \"kind\"), in.optBoolean(\"connected\"), in.optJSONArray(\"callIds\"))"), "the page says when the call is connected");
        String keep = source(base + "KeepAlive.java");
        check(keep.contains("public static void end(Context context)") && keep.contains("public static boolean holdsMicrophone()"), "the service's stop and what it holds");
        System.out.println("DotCallTest: " + assertions + " assertions passed");
    }
}
