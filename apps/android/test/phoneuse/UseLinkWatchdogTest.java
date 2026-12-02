// Owns: the real UseLink's silence watchdog (p22, 0.3.27: 120 s) on a host JVM against a loopback stand-in of the PC, with a fake
// clock: no abort at 119 s of silence, an abort at 120 s (the connection ends and the link connects anew), a frame of the PC
// starts the count again, and stop() or a close of the socket ends the watch at once, not at its next 5 s look.
// Never: a phone, a real network, or the PC's protocol – the PC here only sends what a test says.
package com.teydralab.autark.android.phoneuse;

import java.util.concurrent.TimeUnit;

public final class UseLinkWatchdogTest {
    private static int assertions;

    public static void main(String[] args) throws Exception {
        silenceLimit();
        frameStartsTheCountAgain();
        stopEndsTheWatchAtOnce();
        closeEndsTheWatchAtOnce();
        System.out.println(assertions + " UseLink watchdog assertions passed (119 s stays, 120 s ends, a frame resets, stop and close end at once).");
    }

    /** 119 s and 119.999 s of silence leave the link alone; 120 s ends it, and the link connects anew. */
    private static void silenceLimit() throws Exception {
        try (LinkRig rig = new LinkRig(false)) {
            rig.link.start();
            LinkRig.Conn first = rig.pc.next(LinkRig.BOUND_MS);
            check(first != null);
            rig.awaitUp(first);
            rig.awaitReads(1); // the watch read its start
            long start = rig.clock.start();
            rig.clock.set(start + 119_000);
            rig.tick();
            check(!first.ended(300)); // 119 s: still there
            rig.clock.set(start + 119_999);
            rig.tick();
            check(!first.ended(300)); // not yet the 120th second
            rig.clock.set(start + 120_000);
            rig.tick();
            check(first.ended(LinkRig.BOUND_MS)); // 120 s: the link ended the connection itself
            LinkRig.Conn second = rig.pc.next(LinkRig.BOUND_MS); // and connects anew after its first backoff (2 s)
            check(second != null && second != first);
            rig.awaitUp(second);
        }
    }

    /** A frame of the PC is life: the 120 s count starts again from the look that saw it. */
    private static void frameStartsTheCountAgain() throws Exception {
        try (LinkRig rig = new LinkRig(false)) {
            rig.link.start();
            LinkRig.Conn conn = rig.pc.next(LinkRig.BOUND_MS);
            check(conn != null);
            rig.awaitUp(conn);
            rig.awaitReads(1);
            long start = rig.clock.start();
            rig.clock.set(start + 100_000);
            rig.tick();
            check(!conn.ended(200));
            // A frame of the PC (a notice – the link hands it on after it counted the frame).
            int seen = com.teydralab.autark.android.AppNotices.events.size();
            conn.send("{\"event\":\"notify\",\"data\":{\"kind\":\"message\",\"title\":\"x\"}}");
            waitFor(() -> com.teydralab.autark.android.AppNotices.events.size() > seen);
            rig.clock.set(start + 101_000);
            rig.tick(); // this look sees the frame and starts the count at 101 s
            rig.clock.set(start + 101_000 + 119_999);
            rig.tick();
            check(!conn.ended(300)); // 219.999 s after the start, but 119.999 s after the frame
            rig.clock.set(start + 101_000 + 120_000);
            rig.tick();
            check(conn.ended(LinkRig.BOUND_MS));
        }
    }

    /** stop() ends the connection and the worker now – the watch does not wait for its next 5 s look (the fake clock never moves, so no silence ended it). */
    private static void stopEndsTheWatchAtOnce() throws Exception {
        LinkRig rig = new LinkRig(false);
        try {
            rig.link.start();
            LinkRig.Conn conn = rig.pc.next(LinkRig.BOUND_MS);
            check(conn != null);
            rig.awaitUp(conn);
            rig.awaitReads(1);
            Thread worker = rig.worker();
            check(worker != null && worker.isAlive());
            long before = System.nanoTime();
            rig.link.stop();
            check(conn.ended(2_000));
            worker.join(2_000);
            check(!worker.isAlive());
            check(System.nanoTime() - before < TimeUnit.SECONDS.toNanos(3)); // the watch looks every 5 s: this was not its look
            check(rig.pc.next(200) == null); // no new connection after stop
        } finally {
            rig.close();
        }
    }

    /** The PC's close ends the watch at once: the link is down for calls, and it connects anew after its 2 s backoff, not after a 5 s look. */
    private static void closeEndsTheWatchAtOnce() throws Exception {
        try (LinkRig rig = new LinkRig(false)) {
            rig.link.start();
            LinkRig.Conn conn = rig.pc.next(LinkRig.BOUND_MS);
            check(conn != null);
            rig.awaitUp(conn);
            rig.awaitReads(1);
            long closed = System.nanoTime();
            conn.closeClean();
            LinkRig.Conn again = rig.pc.next(4_500); // WATCH_MS is 5 s: a watch that only saw it at its next look needs 5 s + the backoff
            check(again != null && again != conn);
            check(System.nanoTime() - closed < TimeUnit.SECONDS.toNanos(5));
            rig.awaitUp(again);
        }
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
