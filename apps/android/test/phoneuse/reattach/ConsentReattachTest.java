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
            link.start();
            expectAttach(false);
            check(!UseConsent.ready(disclosure), "old agreement must show Off", prefs);
            Map<String, Object> refused = status(1);
            check(refused.get("error") instanceof Map<?, ?> error && "off".equals(error.get("code")),
                    "old agreement must refuse status", refused);
            check(UseService.steps == 0, "step reached service before consent", refused);

            disclosure.clickAgree();
            expectAttach(true);
            check(UseConsent.ready(disclosure), "Agree must show On", prefs);
            check(!UseConsent.ready(new UseDisclosure()), "another phone must remain Off", prefs);
            check(prefs.getInt("disclosureAgreed", 0) == ConsentRule.VERSION, "wrong saved version", prefs);
            Map<String, Object> allowed = status(2);
            check("synthetic status".equals(allowed.get("result")) && UseService.steps == 1,
                    "Phone use must serve status after Agree", allowed);
        } finally {
            link.stop();
        }
        UseService.connected = false;
        check(!UseConsent.ready(disclosure), "disconnected service must show Off", prefs);
    }

    private void expectAttach(boolean ready) throws InterruptedException {
        var frame = next("phoneUse.attach ready=" + ready);
        check("phoneUse.attach".equals(frame.get("method")) && frame.get("params") instanceof Map<?, ?> params
                && Boolean.valueOf(ready).equals(params.get("ready")), "expected ready=" + ready, frame);
        page.fromPc(peer, Json.map("id", frame.get("id"), "result", Json.map()));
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
