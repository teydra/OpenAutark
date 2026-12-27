package com.teydralab.autark.android;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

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

        declines();

        String notice = source("CallNotice");
        check(!notice.contains("UiLang") && !source("CallCard").contains("UiLang") &&
                !source("CallScreen").contains("UiLang") && !source("CallPermission").contains("UiLang"),
                "the Android incoming-call surfaces are English, independent of profile language");
        check(notice.contains(".setOngoing(true)") && !notice.contains(".setAutoCancel(true)"), "shade notice stays when opened");
        check(notice.contains("Notification.CallStyle.forIncomingCall(caller.build(), decline, accept)"), "system call style supplies both actions");
        check(notice.contains("\"Accept\", accept") &&
              notice.contains("\"Decline\", decline"), "fallback supplies both actions");
        check(notice.contains("foreground ? NotificationManager.IMPORTANCE_LOW") &&
              notice.contains("!inApp && in.plan.fullScreen"), "the foreground shade notice does not interrupt the card");
        check(!source("AppNotices").contains("CallNotice.clear"), "opening the app clears messages, not the live ring");
        // Reconnect: the ring comes from the PC's active rings (calls.live), the page is told what the app owns
        check(source("phoneuse/UseLink").contains("CallNotice.restore(context, UseLink.this)") && notice.contains("link.call(\"calls.live\"")
                && notice.contains("receive(app, notice, link);"), "every link to a PC restores the rings it missed");
        check(source("NativePort").contains("\"call.native\"") && source("NativePort").contains("CallNotice.owned()")
                && source("MainActivity").contains("port.calls()"), "the page hears which rings are the app's");
        check(!source("PhoneWeb").contains("AutarkNativeRing"), "no blanket claim in the user agent");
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
        String notice2 = notice;
        check(notice2.contains("declineUnknown(context, callId)") && notice2.contains("CALLS.declineEarly(callId)") && !notice2.contains("LATE_DECLINES"),
                "Decline on a notice the app no longer holds is remembered and sent after the reconnect");
        check(source("MainActivity").contains("CallRingPlan.isAcceptRoute(route, accepted)") && source("MainActivity").contains("CallNotice.appLeft(this)")
                && source("CallScreen").contains("CallNotice.appLeft(this)"), "Accept for an unknown ring opens the call; leaving the app re-posts a quiet ring");
        // 23.12.2026: a call and an Accept come only with this app's own mark, and the page asks whose call it is
        String main = source("MainActivity"), own = source("OwnIntent"), port = source("NativePort");
        check(main.contains("boolean own = OwnIntent.take(this, intent);") && main.contains("PhoneRoutes.opened(AppNotices.route(intent), own)")
                && main.contains("String accepted = own ? intent.getStringExtra(CallSession.EXTRA_ACCEPT) : null;"), "an intent without the mark opens its chat and accepts nothing");
        check(notice.contains("return OwnIntent.mark(app, new Intent(app, MainActivity.class)"), "a ring's Accept carries the mark");
        check(source("phoneuse/TodoButton").contains("OwnIntent.mark(service, new Intent(service, MainActivity.class).putExtra(PhoneRoutes.EXTRA, callRoute))"), "the bubble's call carries the mark");
        check(own.contains("FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY") && own.contains("intent.removeExtra(EXTRA)") && own.contains("Context.MODE_PRIVATE"), "the mark counts once, never again from Recents");
        check(own.contains("value(context) + \".\" + random(8)") && own.contains("boolean first = first(context, mark.substring(dot + 1));") && own.contains("return !UsedOnce.has(used, one);"), "nor when Android starts a task again with the intent it began with");
        check(own.indexOf("boolean first = first(") > 0 && own.indexOf("boolean first = first(") < own.indexOf("FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY"), "a start from Recents uses the mark up as well");
        check(port.contains(".put(\"callOpened\", true)") && port.contains("case \"call.opened\": sendOpened(); break;"), "the page asks whose call it is");
        check(port.contains("openedCall.put(route,") && port.contains("OpenedCall.Target target = openedCall.take(now);")
                && port.contains("if (target != null && target.chatRef != null) out.put(\"chatRef\", target.chatRef);"), "only the reference from that one opening");
        // 23.12.2026: an intent that came during the start is handled once, by Arrivals alone, and a call keeps the time it came
        check(main.split("arrive\\(", -1).length == 2 && main.split("arrivals\\.came\\(", -1).length == 3 && main.split("arrivals\\.pass\\(", -1).length == 4, "every intent goes through Arrivals: at the start, and once the app is on the screen it was opened for");
        check(main.contains("state == null ? SystemClock.elapsedRealtime() : state.getLong(SINCE)") && main.contains("out.putLong(SINCE, arrivals.since());"), "and it keeps that time over the end of the process");
        check(main.contains("PhoneRoutes.inTime(asked, SystemClock.elapsedRealtime() - since, DotCall.START_MS)") && main.contains("toPage(pendingRoute, pendingSince, true)"), "a call that waited too long opens its chat");
        check(main.split("location.hash=", -1).length == 3 && main.indexOf("port.opening(route);") < main.indexOf("location.hash=")
                && main.indexOf("here.port.opening(route);") > 0 && main.indexOf("here.port.opening(route);") < main.lastIndexOf("location.hash="), "every place the app opens in the page is noted before");
        System.out.println("IncomingCallsTest — " + passed + " checks");
    }

    /** A fake link: keeps each send's answer so a test says what became of it. */
    private static void declines() {
        IncomingCalls<String> rings = new IncomingCalls<>();
        List<IncomingCalls.Answer> sent = new ArrayList<>();
        List<String> seen = new ArrayList<>();
        IncomingCalls.Wire wire = (id, answer) -> sent.add(answer);
        IncomingCalls.Surfaces surfaces = new IncomingCalls.Surfaces() {
            @Override public void changed(String id) { seen.add(rings.declineOf(id).name()); }
            @Override public void over(String id) { seen.add("over"); rings.remove(id); }
        };

        rings.add("ok", "Avery", 0, 45_000);
        check(rings.decline("ok", 1_000, wire, surfaces), "Decline is sent");
        check(seen.equals(List.of("SENDING")) && "Avery".equals(rings.get("ok", 1_000)), "silent and pending, not closed, before the PC answered");
        check(!rings.decline("ok", 1_100, wire, surfaces) && sent.size() == 1, "a second tap sends nothing while the first is on its way");
        sent.get(0).over(true);
        check(seen.equals(List.of("SENDING", "over")) && rings.get("ok", 1_200) == null, "the PC's answer closes the ring");

        sent.clear();
        seen.clear();
        rings.add("lost", "Blake", 0, 45_000);
        rings.decline("lost", 1_000, wire, surfaces);
        sent.get(0).over(false);
        check(seen.equals(List.of("SENDING", "FAILED")) && "Blake".equals(rings.latest(2_000)), "a dropped request leaves the ring there");
        check(rings.left("lost", 2_000) == 43_000, "with its own deadline");
        check(rings.decline("lost", 2_000, wire, surfaces) && sent.size() == 2, "Decline sends again");
        sent.get(0).over(false);
        check(rings.declineOf("lost") == IncomingCalls.Decline.SENDING, "the first send's late failure does not undo the retry");
        sent.get(1).over(false);
        sent.get(1).over(true);
        check("over".equals(seen.get(seen.size() - 1)) && rings.get("lost", 3_000) == null, "an answer after the timeout still closes it");

        sent.clear();
        seen.clear();
        rings.add("gone", "Casey", 0, 45_000);
        rings.decline("gone", 1_000, wire, surfaces);
        rings.remove("gone");
        sent.get(0).over(false);
        check(seen.equals(List.of("SENDING")), "an answer for a ring that ended meanwhile does nothing");
        check(!rings.decline("gone", 2_000, wire, surfaces), "no ring, no send");
        rings.add("late", "Drew", 0, 10);
        check(!rings.decline("late", 10, wire, surfaces), "nothing is sent past the deadline");

        check(IncomingCalls.gone(List.of("a", "b"), List.of("b", "c")).equals(List.of("a")),
                "after a reconnect only a ring known before the question and no longer rung ends");
        // A decline tapped while Android had killed the app: sent once the link is up, for the rings the PC still rings; one that ended is dropped
        IncomingCalls<String> early = new IncomingCalls<>();
        early.declineEarly("b");
        early.declineEarly("x");
        early.forgetEarly("x");
        check(early.add("b", "Blake", 0, 45_000) && early.declineOf("b") == IncomingCalls.Decline.FAILED, "a ring declined while the app was away comes back as a lost decline, which the restore sends");
        check(early.add("x", "Xan", 0, 45_000) && early.declineOf("x") == IncomingCalls.Decline.NONE, "an early decline past its time is forgotten");
        early.remove("b");
        check(early.add("b", "Blake", 0, 45_000) && early.declineOf("b") == IncomingCalls.Decline.NONE, "an early decline is used once");
    }

    private static void check(boolean yes, String message) {
        if (!yes) throw new AssertionError(message);
        passed++;
    }

    private static String source(String name) throws Exception {
        return Files.readString(Path.of(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/" + name + ".java"));
    }
}
