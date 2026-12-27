// Run with python3 apps/android/test/phoneuse/reattach/run.py --java <java> --javac <javac> from the repository root.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.AgentsHere;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;
import com.teydralab.autark.android.relay.PeerChannel;
import java.util.Map;
import java.util.concurrent.TimeUnit;

public final class ConsentReattachTest {
    private static int checks;
    private final PeerChannel peer = new PeerChannel();
    private PeerChannel current = peer;
    private final PageLink page = new PageLink(() -> current, Runnable::run);

    public static void main(String[] args) throws InterruptedException {
        new ConsentReattachTest().run();
        System.out.println("ConsentReattachTest PASS (1 test, " + checks + " checks)");
    }

    private void run() throws InterruptedException {
        UseDisclosure disclosure = new UseDisclosure();
        var prefs = disclosure.getSharedPreferences("phone-use-disclosure", 0);
        prefs.edit().putInt("disclosureAgreed", ConsentRule.VERSION - 1).apply();
        UseLink link = new UseLink(disclosure, "synthetic", "phone", new byte[32], pcs -> {}, page, () -> {}, () -> null);
        try {
            UseService.notifyChanged(); // a connected service, but consent is stale
            link.start();
            expectAttach(false);
            Map<String, Object> refused = status(1);
            check(refused.get("error") instanceof Map<?, ?> error && "off".equals(error.get("code")),
                    "old agreement must refuse status", refused);
            check(UseService.steps == 0 && TodoButton.starts == 0, "step or Bubble before consent", refused);

            disclosure.clickAgree();
            expectAttach(true);
            check(prefs.getInt("disclosureAgreed", 0) == ConsentRule.VERSION, "wrong saved version", prefs);
            Map<String, Object> allowed = status(2);
            check("synthetic status".equals(allowed.get("result")) && UseService.steps == 1 && TodoButton.starts == 1,
                    "Phone use must serve status and start the Bubble after Agree", allowed);

            // The phone's own switch goes off: Android's service and the agreement stand, and the PC asks all the same.
            AgentsHere.said = false;
            UseService.notifyChanged();
            expectAttach(false);
            var told = next("phoneUse.agents");
            check("phoneUse.agents".equals(told.get("method")) && Json.map("on", false, "news", true).equals(told.get("params")),
                    "the PC must hear that the switch is off", told);
            page.fromPc(peer, Json.map("id", told.get("id"), "result", Json.map("on", false)));
            check(Boolean.FALSE.equals(AgentsHere.heard), "the PC's answer must be kept", AgentsHere.heard);
            Map<String, Object> off = status(3);
            check(off.get("error") instanceof Map<?, ?> error && AgentsHere.refusal(null).equals(error.get("message")),
                    "the phone must refuse by itself, in its own words", off);
            check(UseService.steps == 1, "a refused step ran", UseService.steps);

            // A second PC cannot take over a checked round. Switch before the answer.
            UseLink.Pinned pinned = link.pinned();
            java.util.List<String> errors = new java.util.ArrayList<>();
            pinned.call("session.info", Json.map(), new PageLink.Answer() {
                @Override public void result(Object value) {
                    try { pinned.request("messages.send", Json.map("conversationId", "a", "chatRef", "r_a"), 100); }
                    catch (UseLink.Refused e) {
                        check(e.code == null, "link loss is not a PC rejecting the address", e.code);
                        errors.add(e.getMessage());
                    }
                    catch (InterruptedException e) { throw new AssertionError(e); }
                }
                @Override public void error(String message, String code) { throw new AssertionError(message); }
            });
            var info = next("session.info");
            current = new PeerChannel();
            page.fromPc(peer, Json.map("id", info.get("id"), "result", Json.map()));
            check(java.util.List.of(PageLink.UNLINKED).equals(errors), "a changed channel must fail the next call", errors);
            check(current.sent.isEmpty() && peer.sent.isEmpty(), "nothing sent on either channel", current.sent);
        } finally {
            link.stop();
        }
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
        checks++;
    }
}
