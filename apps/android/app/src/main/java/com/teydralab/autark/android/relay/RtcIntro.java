// One direct attempt, on a connection worker (never the main thread or the signalling reader).
// The introduction exchanges only SDP. The returned Pipe is untrusted: run PeerChannel with
// the stored key, never a key supplied by the introduction.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.relay.find.Pass;
import java.io.IOException;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public final class RtcIntro {
    /** Send this offer; return the matching answer (null for no), with the caller's signalling deadline. */
    public interface Offer { String exchange(String offer) throws IOException; }
    /** Send this answer on the incoming introduction's reference. */
    public interface Answer { void send(String answer) throws IOException; }

    private RtcIntro() {}

    public static Pipe offer(RtcEngine engine, List<String> stun, Offer send) throws IOException {
        return offer(engine, stun, null, send);
    }

    /** `pass`: the login to a company PC that passes on, for two whose networks block each other; null: straight only. */
    static Pipe offer(RtcEngine engine, List<String> stun, Pass pass, Offer send) throws IOException {
        return open(engine, stun, pass, null, send, null);
    }

    public static Pipe answer(RtcEngine engine, List<String> stun, String offer, Answer send) throws IOException {
        return answer(engine, stun, null, offer, send);
    }

    static Pipe answer(RtcEngine engine, List<String> stun, Pass pass, String offer, Answer send) throws IOException {
        return open(engine, stun, pass, RtcSignal.description(offer, true, pass != null), null, send);
    }

    private static Pipe open(RtcEngine engine, List<String> stun, Pass pass, String offer, Offer ask, Answer reply) throws IOException {
        Attempt attempt = new Attempt();
        RtcEngine.Peer peer = engine.start(offer, RtcSignal.servers(stun), pass, attempt);
        boolean handed = false;
        try {
            String local = RtcSignal.description(peer.sdp(), offer == null, pass != null);
            if (offer == null) peer.accept(RtcSignal.description(ask.exchange(local), false, pass != null));
            else reply.send(local);
            if (!attempt.ready.await(12, TimeUnit.SECONDS) || attempt.ended || attempt.pipe == null || attempt.pipe.isClosed())
                throw new IOException("No direct data channel.");
            handed = true;
            return attempt.pipe;
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
            throw new IOException("Interrupted.");
        } finally {
            if (!handed) {
                attempt.closed();
                peer.close();
            }
        }
    }

    private static final class Attempt implements RtcEngine.Events {
        final CountDownLatch ready = new CountDownLatch(1);
        volatile RtcPipe pipe;
        private volatile boolean ended;

        @Override public synchronized void open(String label, RtcPipe.Wire wire) {
            if (ended || pipe != null || !"autark".equals(label)) {
                closed();
                wire.close();
                return;
            }
            pipe = new RtcPipe(wire);
            ready.countDown();
        }

        @Override public void message(byte[] data, boolean text) {
            RtcPipe p = pipe;
            if (p == null) closed();
            else p.enqueue(data, text);
        }

        @Override public synchronized void closed() {
            ended = true;
            if (pipe != null) pipe.finish();
            ready.countDown();
        }
    }
}
