package com.teydralab.autark.android;

import java.nio.file.Files;
import java.nio.file.Path;

public final class IncomingCallsTest {
    private static int passed;

    public static void main(String[] args) throws Exception {
        IncomingCalls<String> rings = new IncomingCalls<>();
        long start = 1_000L;
        check(rings.add("ring", "Avery", start, 45_000L), "ring begins");
        check("Avery".equals(rings.get("ring", start)), "the full screen opens by call id");
        check("Avery".equals(rings.latest(start + 31_000L)), "the compact card survives beyond a heads-up");
        check("Avery".equals(rings.get("ring", start + 32_000L)), "restoring opens the same live ring");
        check(!rings.add("ring", "Avery", start + 32_000L, 45_000L), "repeated notify cannot reset the original deadline");
        check(rings.get("ring", start + 45_000L) == null && rings.latest(start + 45_000L) == null, "exact deadline ends both surfaces");
        check("Avery".equals(rings.remove("ring")), "a timeout still releases the state");
        check(!rings.add("past", "Past", start, 0), "an ended event cannot create a card");
        check(rings.add("first", "First", start, 45_000) && rings.add("second", "Second", start, 45_000), "independent rings");
        check("Second".equals(rings.latest(start)), "latest call on the card");
        check("Second".equals(rings.remove("second")) && "First".equals(rings.latest(start)), "ending a ring reveals another still-ringing call");
        check("First".equals(rings.remove("first")) && rings.latest(start) == null, "the last terminal event removes the card");

        String notice = source("CallNotice");
        check(!notice.contains("UiLang.german") && !source("CallCard").contains("UiLang.german") &&
                !source("CallScreen").contains("UiLang.german") && !source("CallPermission").contains("UiLang.german"),
                "the Android incoming-call surfaces are English, independent of profile language");
        check(notice.contains(".setOngoing(true)") && !notice.contains(".setAutoCancel(true)"), "shade notice stays when opened");
        check(notice.contains("Notification.CallStyle.forIncomingCall(caller.build(), decline, accept)"), "system call style supplies both actions");
        check(notice.contains("\"Accept\", accept") &&
              notice.contains("\"Decline\", decline"), "fallback supplies both actions");
        check(notice.contains("foreground ? NotificationManager.IMPORTANCE_LOW") &&
              notice.contains("!in.foreground && in.plan.fullScreen"), "the foreground shade notice does not interrupt the card");
        check(!source("AppNotices").contains("CallNotice.clear"), "opening the app clears messages, not the live ring");
        check(source("CallSession").contains("CallNotice.cancel(app, id)") &&
              notice.contains("CallConnectionService.declined(callId)") && notice.contains("in.timeout = () -> end(app, id)"), "accept, decline and timeout close all surfaces");
        check(source("CallPermission").contains("Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT") &&
              source("CallScreen").contains("setTurnScreenOn(true)") && source("CallScreen").contains("setShowWhenLocked(true)"),
              "special permission and locked-screen wake");
        String telecom = source("CallConnectionService");
        check(telecom.contains("CallNotice.active(id) != incoming") && telecom.contains("CallNotice.post(app, incoming); // also covers"),
                "Telecom cannot create an expired ring and a missing UI callback cannot hide it");
        check(!source("AutarkConnection").contains("postDelayed") && notice.contains("CallRinger.stop(callId)"),
                "the native ring lifetime owns terminal cleanup, including Telecom and sound");
        System.out.println("IncomingCallsTest — " + passed + " checks");
    }

    private static void check(boolean yes, String message) {
        if (!yes) throw new AssertionError(message);
        passed++;
    }

    private static String source(String name) throws Exception {
        return Files.readString(Path.of(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/" + name + ".java"));
    }
}
