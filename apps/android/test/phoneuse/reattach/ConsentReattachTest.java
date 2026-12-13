// Run with python3 apps/android/test/phoneuse/reattach/run.py from the repository root.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;
import com.teydralab.autark.android.relay.PeerChannel;
import java.util.Map;
import java.util.concurrent.TimeUnit;

public final class ConsentReattachTest {
    private final PeerChannel peer = new PeerChannel();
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

            page.unlinked();
            page.linked(peer, "pc", false);
            var retry = expectAttach(true);
            check(!UseLink.confirmedFor(page), "reconnecting is not confirmation", retry);
            succeed(retry);
            check(UseLink.confirmedFor(page), "successful ready=true retry must confirm", retry);
            check(!UseLink.confirmedFor(new PageLink(() -> peer, Runnable::run)), "confirmation belongs to this page", retry);
            check(!UseConsent.ready(new UseDisclosure()), "another phone must remain Off", prefs);
            check(prefs.getInt("disclosureAgreed", 0) == ConsentRule.VERSION, "wrong saved version", prefs);
            Map<String, Object> allowed = status(2);
            check("synthetic status".equals(allowed.get("result")) && UseService.steps == 1,
                    "Phone use must serve status after Agree", allowed);
            UseService.notifyChanged();
            var malformed = expectAttach(true);
            check(!UseLink.confirmedFor(page), "new attempt must clear confirmation", malformed);
            page.fromPc(peer, Json.map("id", malformed.get("id")));
            check(!UseLink.confirmedFor(page), "missing result cannot confirm", malformed);

            UseService.notifyChanged();
            var stale = expectAttach(true);
            page.unlinked();
            succeed(stale);
            check(!UseLink.confirmedFor(page), "late success after unlink must be ignored", stale);
        } finally {
            link.stop();
        }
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
        page.fromPc(peer, Json.map("id", frame.get("id"), "result", Json.map("pcs", java.util.List.of())));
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
