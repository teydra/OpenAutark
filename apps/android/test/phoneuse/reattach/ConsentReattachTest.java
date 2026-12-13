// Run with python3 apps/android/test/phoneuse/reattach/run.py from the repository root.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;
import com.teydralab.autark.android.relay.PeerChannel;
import java.util.Map;
import java.util.concurrent.TimeUnit;

public final class ConsentReattachTest {
    private volatile PeerChannel peer = new PeerChannel();
    private final PageLink page = new PageLink(() -> peer, Runnable::run);

    public static void main(String[] args) throws InterruptedException {
        new ConsentReattachTest().run();
        System.out.println("ConsentReattachTest passed");
    }

    private void run() throws InterruptedException {
        UseDisclosure disclosure = new UseDisclosure();
        var prefs = disclosure.getSharedPreferences("phone-use-disclosure", 0);
        prefs.edit().putInt("disclosureAgreed", ConsentRule.VERSION - 1).apply();
        UseLink link = new UseLink(disclosure, "synthetic", "phone", new byte[32], pcs -> {}, page, () -> {});
        Map<String, Object> stopped;
        try {
            page.linked(peer, "pc", false);
            link.start();
            var initial = expectAttach(false);
            succeed(initial);
            check(!UseLink.confirmedFor(page), "ready=false cannot confirm readiness", initial);
            check(!UseConsent.ready(disclosure), "old agreement must show Off", prefs);
            Map<String, Object> refused = status(1);
            check(refused.get("error") instanceof Map<?, ?> error && "off".equals(error.get("code")),
                    "old agreement must refuse status", refused);
            check(UseService.steps == 0, "step reached service before consent", refused);

            disclosure.clickAgree();
            var failed = expectAttach(true);
            check(!UseLink.confirmedFor(page), "sending is not confirmation", failed);
            page.fromPc(peer, Json.map("id", failed.get("id"), "error", Json.map("message", "refused")));
            check(UseConsent.ready(disclosure), "permission remains on after refusal", prefs);
            check(!UseLink.confirmedFor(page), "refused attach must stay unconfirmed", failed);

            UseService.recoveries.clear();
            page.unlinked();
            page.linked(peer, "pc", false);
            var retry = expectAttach(true);
            check(!UseLink.confirmedFor(page), "reconnecting is not confirmation", retry);
            check(UseService.recoveries.isEmpty(), "reconnecting alone cannot recover the bar", retry);
            succeed(retry);
            check(UseLink.confirmedFor(page), "successful ready=true retry must confirm", retry);
            check(!UseLink.confirmedFor(new PageLink(() -> peer, Runnable::run)), "confirmation belongs to this page", retry);
            check(!UseConsent.ready(new UseDisclosure()), "another phone must remain Off", prefs);
            check(prefs.getInt("disclosureAgreed", 0) == ConsentRule.VERSION, "wrong saved version", prefs);
            Map<String, Object> allowed = status(2);
            check("synthetic status".equals(allowed.get("result")) && UseService.steps == 1,
                    "Phone use must serve status after Agree", allowed);
            Object owner = UseService.stepOwner;
            check(owner != null && UseService.recoveries.equals(java.util.List.of(owner)),
                    "retry recovers the step owner's bar once", retry);
            UseService.recoveries.clear();

            PeerChannel a = peer;
            PeerChannel b = new PeerChannel();
            peer = b;
            page.linked(b, "B", true);
            check(!UseLink.confirmedFor(page), "B cannot inherit A's confirmation", b);
            var pendingB = expectAttach(true);
            succeed(a, pendingB);
            check(!UseLink.confirmedFor(page), "A cannot confirm B's request", pendingB);
            page.fromPc(a, Json.map("id", pendingB.get("id"), "error", Json.map("message", "wrong PC")));
            check(UseService.recoveries.isEmpty(), "A cannot recover the bar for B", pendingB);
            succeed(b, pendingB);
            check(UseLink.confirmedFor(page), "B's request must still be pending", pendingB);
            check(UseService.recoveries.equals(java.util.List.of(owner)), "B recovers the owning bar once", pendingB);
            UseService.recoveries.clear();

            UseService.notifyChanged();
            var lateB = expectAttach(true);
            var answers = new java.util.ArrayList<String>();
            PageLink.Answer answer = new PageLink.Answer() {
                public void result(Object result) { answers.add("result"); }
                public void error(String message, String code) { answers.add(code); }
            };
            page.appCall("synthetic.reply", Json.map(), answer);
            var original = next("B reply probe");
            page.appCall("synthetic.close", Json.map(), answer);
            var closing = next("B close probe");
            peer = a;
            page.linked(a, "A", true);
            var pendingA = expectAttach(true);
            succeed(b, lateB);
            check(!UseLink.confirmedFor(page), "late B success cannot confirm A", lateB);
            check(UseService.recoveries.isEmpty(), "superseded B cannot recover the bar", lateB);
            succeed(a, original);
            succeed(a, closing);
            check(answers.isEmpty(), "current route cannot claim B's calls", answers);
            succeed(b, original);
            succeed(b, original);
            page.channelClosed(b);
            succeed(b, closing);
            check(answers.equals(java.util.List.of("result", "unavailable")),
                    "original channel must settle each call exactly once", answers);
            succeed(a, pendingA);
            check(UseLink.confirmedFor(page), "A must confirm for itself", pendingA);

            UseConsent.revoke(disclosure);
            check(!UseConsent.ready(disclosure) && !UseLink.confirmedFor(page), "revoked while linked", prefs);
            UseService.notifyChanged();
            var revoked = expectAttach(false);
            succeed(revoked);
            check(!UseLink.confirmedFor(page), "revoked attach cannot confirm", revoked);
            var denied = status(3);
            check(denied.get("error") instanceof Map<?, ?> failure && "off".equals(failure.get("code"))
                    && UseService.steps == 1, "revocation must block status", denied);

            disclosure.clickAgree();
            var renewed = expectAttach(true);
            check(!UseLink.confirmedFor(page), "Agree requires fresh confirmation", renewed);
            succeed(renewed);
            check(UseLink.confirmedFor(page), "renewed agreement confirmed", renewed);
            UseService.connected = false;
            check(page.linked() && UseConsent.agreed(disclosure) && !UseConsent.ready(disclosure)
                    && !UseLink.confirmedFor(page), "service lost before change notification", renewed);
            UseService.notifyChanged();
            var offline = expectAttach(false);
            succeed(offline);
            check(page.linked() && !UseLink.confirmedFor(page), "service absent on live link", offline);
            UseService.connected = true;
            UseService.notifyChanged();
            var restored = expectAttach(true);
            check(!UseLink.confirmedFor(page), "service return needs a fresh reply", restored);
            succeed(restored);
            check(UseLink.confirmedFor(page), "service restored and confirmed", restored);

            UseService.notifyChanged();
            var malformed = expectAttach(true);
            check(!UseLink.confirmedFor(page), "new attempt must clear confirmation", malformed);
            page.fromPc(peer, Json.map("id", malformed.get("id")));
            check(!UseLink.confirmedFor(page), "missing result cannot confirm", malformed);

            UseService.notifyChanged();
            var stale = expectAttach(true);
            UseService.recoveries.clear();
            page.unlinked();
            succeed(stale);
            check(!UseLink.confirmedFor(page), "late success after unlink must be ignored", stale);
            check(UseService.recoveries.isEmpty(), "late success after unlink cannot recover the bar", stale);

            page.linked(peer, "A", false);
            stopped = expectAttach(true);
        } finally {
            link.stop();
        }
        succeed(stopped);
        check(UseService.recoveries.isEmpty() && !UseLink.confirmedFor(page),
                "stopped link cannot recover the bar or confirm", stopped);
        UseService.connected = false;
        check(!UseConsent.ready(disclosure), "disconnected service must show Off", prefs);
    }

    private Map<String, Object> expectAttach(boolean ready) throws InterruptedException {
        var frame = next("phoneUse.attach ready=" + ready);
        check("phoneUse.attach".equals(frame.get("method")) && frame.get("params") instanceof Map<?, ?> params
                && Boolean.valueOf(ready).equals(params.get("ready")), "expected ready=" + ready, frame);
        return frame;
    }

    private void succeed(Map<String, Object> frame) {
        succeed(peer, frame);
    }

    private void succeed(PeerChannel from, Map<String, Object> frame) {
        page.fromPc(from, Json.map("id", frame.get("id"), "result", Json.map("pcs", java.util.List.of())));
    }

    private Map<String, Object> status(int id) throws InterruptedException {
        page.fromPc(peer, Json.map("id", id, "method", "phoneUse.request", "params", Json.map("op", "status")));
        var reply = next("status reply " + id);
        check(reply.get("id") instanceof Number number && number.longValue() == id, "wrong id", reply);
        return reply;
    }

    private Map<String, Object> next(String expected) throws InterruptedException {
        var frame = peer.sent.poll(3, TimeUnit.SECONDS);
        check(frame != null, "timed out waiting for " + expected, peer.sent);
        return frame;
    }

    private static void check(boolean ok, String message, Object actual) {
        if (!ok) throw new AssertionError(message + " (" + actual + ")");
    }
}
