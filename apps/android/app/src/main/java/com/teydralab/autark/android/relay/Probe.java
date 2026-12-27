// Owns: the question whether a socket still lives, asked when the app comes back or the network changed (RelayLink and DirectPipe,
// one each): a ping goes out, and whatever arrives from then on is the answer, also a part of a frame that is still on its way.
// 25.12.2026: a socket without an answer ended after 2 s, and a busy PC, a radio waking up or a weak Wi-Fi takes longer than that:
// a healthy link was ended and built anew. Now it is late after LATE_MS – what may take its place is opened beside it
// (PhoneConnection) and nothing ends yet – and ends after DEAD_MS. Five seconds, because the page gives a silent line up after
// about seven, and the tunnel that may have to take over needs one or two of them.
// Never: opens what takes its place, or ends a socket something arrived from.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.util.concurrent.TimeUnit;

final class Probe {
    static final long LATE_MS = 2_000, DEAD_MS = 5_000;

    private final WebSocketClient ws;
    /** The oldest question still open: when it was asked, and what had been heard until then. */
    private boolean asked;
    private long askedAt, heardThen;

    Probe(WebSocketClient ws) { this.ws = ws; }

    /** Pings now and ends the socket when nothing at all arrives within DEAD_MS; while a question is open, its time goes on. */
    void ask() {
        long now = Door.nowMs(), heard = ws.heard();
        synchronized (this) {
            if (owed() && now - askedAt < DEAD_MS) return;
            asked = true;
            askedAt = now;
            heardThen = heard;
        }
        RelayLink.LATER.schedule(() -> { if (ws.heard() == heard) ws.kill(); }, DEAD_MS, TimeUnit.MILLISECONDS);
        Thread ping = new Thread(() -> { try { ws.ping(); } catch (IOException error) { ws.kill(); } }, "autark-ws-ping");
        ping.setDaemon(true); // on a thread of its own: behind a send stuck in a dead socket it waits until that socket ends
        ping.start();
    }

    /** The answer is owed for LATE_MS, and the socket has not ended. */
    synchronized boolean late() { return owed() && !ws.isClosed() && Door.nowMs() - askedAt >= LATE_MS; }

    private boolean owed() { return asked && ws.heard() == heardThen; }

    /** Asked before anything takes the place of a socket that is late: one that was busy answers in the same moment as it takes a new
     *  socket, so there is a blink to hear it. False: it answered, or ended. */
    static boolean stillLate(java.util.function.BooleanSupplier late) {
        try { for (int i = 0; i < 10 && late.getAsBoolean(); i++) Thread.sleep(10); }
        catch (InterruptedException error) { Thread.currentThread().interrupt(); }
        return late.getAsBoolean();
    }
}
