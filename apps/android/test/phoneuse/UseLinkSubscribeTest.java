// Owns: the real UseLink's connect sequence (p22, 0.3.27: the socket is published before the subscription goes out) on a host JVM
// against a loopback stand-in of the PC. The test holds the link's own lock, so the socket cannot be published yet: the
// subscription must not have gone out then (a PC that answers it at once would find a link that drops every frame), and once the
// socket is published and the PC answers the subscription with a notice, a ring and a phone-use request, all three arrive. A
// subscription that fails to write, or a socket that ends, leaves the link closed cleanly: calls hear UNLINKED, nothing hangs, the
// link connects anew. Never: a phone, a real network, or a PC's protocol beyond the frames a test sends.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public final class UseLinkSubscribeTest {
    private static int assertions;

    /** What one call() heard. */
    private static final class Heard implements UseLink.Answer {
        final CountDownLatch done = new CountDownLatch(1);
        volatile String error;
        volatile Object result;
        @Override public void result(Object value) { result = value; done.countDown(); }
        @Override public void error(String message) { error = message; done.countDown(); }
    }

    public static void main(String[] args) throws Exception {
        noSubscriptionBeforePublication();
        failedSubscriptionEndsCleanly();
        endedSocketFailsOpenCalls();
        System.out.println(assertions + " UseLink subscribe-order assertions passed (publish before subscribe; notice, ring and request arrive; a failed subscription ends cleanly).");
    }

    /** The barrier: while the socket cannot be published the subscription is not sent; after it, what the PC sends because of it arrives. */
    private static void noSubscriptionBeforePublication() throws Exception {
        try (LinkRig rig = new LinkRig(true)) {
            rig.link.start();
            check(rig.pc.requested.await(LinkRig.BOUND_MS, TimeUnit.MILLISECONDS)); // the link is in connect(), waiting for the PC's upgrade
            LinkRig.Conn conn;
            synchronized (rig.lock()) { // the socket cannot be published while this thread holds the lock
                rig.pc.release.countDown();
                conn = rig.pc.next(LinkRig.BOUND_MS);
                check(conn != null);
                check(conn.await("\"protocol\":1", LinkRig.BOUND_MS) != null); // the hello goes out first
                Thread.sleep(400);
                check(!conn.has("events.subscribe")); // nothing is asked of the PC before the link can hear what it answers
                check(!conn.has("phoneUse.attach"));
            }
            check(conn.await("events.subscribe", LinkRig.BOUND_MS) != null); // published, then subscribed
            check(conn.await("phoneUse.attach", LinkRig.BOUND_MS) != null);
            // The PC answers the subscription at once: a notice, a ring and a request for this phone, back to back.
            conn.send("{\"event\":\"notify\",\"data\":{\"kind\":\"message\",\"title\":\"Hinweis\",\"body\":\"b\",\"conversationId\":\"c1\"}}");
            conn.send("{\"event\":\"notify\",\"data\":{\"kind\":\"call\",\"title\":\"Anruf\",\"call\":{\"id\":\"call1\"}}}");
            conn.send("{\"event\":\"call.state\",\"data\":{\"id\":\"call1\",\"state\":\"ringing\"}}");
            conn.send("{\"event\":\"phoneUse.request\",\"data\":{\"id\":\"req1\",\"deviceId\":\"" + LinkRig.DEVICE + "\",\"op\":\"ui_tree\",\"args\":{},\"by\":\"Felix\",\"job\":\"job1\"}}");
            String reply = conn.await("\"code\":\"off\"", LinkRig.BOUND_MS); // handled: the step thread answers the request ('off': nobody agreed on this host)
            check(reply != null && reply.contains("phoneUse.reply") && reply.contains("\"id\":\"req1\""));
            check(com.teydralab.autark.android.AppNotices.events.size() == 2);
            check("message".equals(Json.str(com.teydralab.autark.android.AppNotices.events.get(0), "kind"))
                    && "Hinweis".equals(Json.str(com.teydralab.autark.android.AppNotices.events.get(0), "title")));
            check("call".equals(Json.str(com.teydralab.autark.android.AppNotices.events.get(1), "kind")));
            check(rig.heard.size() == 1 && rig.heard.get(0).startsWith("call.state ") && rig.heard.get(0).contains("ringing"));
            check(EnablePrompt.shown.get() >= 1);
        }
    }

    /**
     * The socket dies while its publication is held back, so the subscription is written to a dead socket: the link ends
     * cleanly – calls hear UNLINKED, nothing hangs, the worker is not stuck – and it connects anew and works.
     */
    private static void failedSubscriptionEndsCleanly() throws Exception {
        try (LinkRig rig = new LinkRig(true)) {
            rig.link.start();
            check(rig.pc.requested.await(LinkRig.BOUND_MS, TimeUnit.MILLISECONDS));
            LinkRig.Conn first;
            synchronized (rig.lock()) {
                rig.pc.release.countDown();
                first = rig.pc.next(LinkRig.BOUND_MS);
                check(first != null);
                check(first.await("\"protocol\":1", LinkRig.BOUND_MS) != null);
                first.abort(); // a reset: the phone's reader ends on an error, its next write fails
                long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
                while (!readerBlocked() && System.nanoTime() < end) Thread.sleep(5); // the reader reports it and waits for the lock
            }
            // Whichever of the two comes first after the lock (the end of the socket or the publication and the failing write), the same end.
            Heard down = new Heard();
            rig.link.call("probe.down", Json.map(), down);
            check(down.done.await(LinkRig.BOUND_MS, TimeUnit.MILLISECONDS)); // answered, not hung
            check(UseLink.UNLINKED.equals(down.error));
            check(first.ended(LinkRig.BOUND_MS));
            LinkRig.Conn second = rig.pc.next(LinkRig.BOUND_MS); // connects anew after its first backoff
            check(second != null && second != first);
            rig.awaitUp(second);
            Heard up = new Heard();
            rig.link.call("probe.up", Json.map(), up);
            check(second.await("probe.up", LinkRig.BOUND_MS) != null); // the new socket carries calls again
            Thread worker = rig.worker();
            check(worker != null && worker.isAlive());
            rig.link.stop();
            check(up.done.await(LinkRig.BOUND_MS, TimeUnit.MILLISECONDS) && UseLink.UNLINKED.equals(up.error)); // stop fails what was still open
            worker.join(2_000);
            check(!worker.isAlive());
        }
    }

    /** A call open when the socket ends hears UNLINKED, the service is told the link is down, the bubble's listener hears the end. */
    private static void endedSocketFailsOpenCalls() throws Exception {
        UseService.install(new UseService());
        try (LinkRig rig = new LinkRig(false)) {
            rig.link.start();
            LinkRig.Conn conn = rig.pc.next(LinkRig.BOUND_MS);
            check(conn != null);
            rig.awaitUp(conn);
            Heard open = new Heard();
            rig.link.call("slow.method", Json.map("x", 1), open);
            check(conn.await("slow.method", LinkRig.BOUND_MS) != null);
            check(open.done.getCount() == 1);
            conn.abort();
            check(open.done.await(LinkRig.BOUND_MS, TimeUnit.MILLISECONDS));
            check(UseLink.UNLINKED.equals(open.error));
            waitFor(() -> !rig.listenerClosed.isEmpty());
            waitFor(() -> UseService.links.contains("down"));
            Heard late = new Heard();
            rig.link.call("after.end", Json.map(), late); // no socket: answered at once, nothing sent
            check(late.done.getCount() == 0 && UseLink.UNLINKED.equals(late.error));
        } finally {
            UseService.install(null);
        }
    }

    private static boolean readerBlocked() {
        for (Thread thread : Thread.getAllStackTraces().keySet())
            if (thread.getName().equals("autark-relay-reader") && thread.getState() == Thread.State.BLOCKED) return true;
        return false;
    }

    private static void waitFor(java.util.function.BooleanSupplier condition) throws InterruptedException {
        long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(LinkRig.BOUND_MS);
        while (!condition.getAsBoolean()) {
            if (System.nanoTime() > end) throw new AssertionError("Timed out at assertion " + assertions);
            Thread.sleep(5);
        }
    }

    private static void check(boolean value) { assertions++; if (!value) throw new AssertionError("Unexpected result " + assertions); }

}
