// Loopback libwebrtc stand-in. Only an offer and answer cross FakeWs / FakeMeeting.
// Each endpoint uses real RtcPipe framing and owns its own data channel lifetime.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

final class FakeRtc implements RtcEngine.Peer, RtcPipe.Wire {
    private static final AtomicInteger next = new AtomicInteger();
    private static final Map<String, FakeRtc> pending = new ConcurrentHashMap<>();
    private final String offer;
    private final RtcEngine.Events phone;
    private volatile RtcPipe pc;
    /** The other side where that is a phone too (an answer over the public relays), instead of `pc`. */
    private volatile RtcEngine.Events other;
    private Runnable ended;
    private boolean closed;

    private FakeRtc(RtcEngine.Events events) throws IOException {
        phone = events;
        offer = RtcSignal.description(RtcIntroTest.SDP.replace("o=- 123456 ", "o=- " + next.incrementAndGet() + " "), true);
    }

    static void install() {
        RtcMeet.use((offer, stun, events) -> {
            if (stun.isEmpty() || !stun.stream().allMatch(each -> each.startsWith("stun:"))) throw new AssertionError();
            if (offer != null) return answering(offer, events);
            FakeRtc rtc = new FakeRtc(events);
            pending.put(rtc.offer, rtc);
            return rtc;
        });
    }

    private static RtcEngine.Peer answering(String offer, RtcEngine.Events events) throws IOException {
        FakeRtc rtc = pending.remove(offer);
        if (rtc == null) throw new IOException("This offer is over.");
        rtc.other = events;
        return new RtcEngine.Peer() {
            @Override public String sdp() { return offer.replace("actpass", "active"); }
            @Override public void accept(String answer) { throw new AssertionError("It answers itself"); }
            @Override public void close() { rtc.phone.closed(); }
        };
    }

    static FakeRtc find(Map<String, Object> frame) {
        if (!"intro".equals(frame.get("t")) || !"offer".equals(frame.get("op")) || frame.size() != 5)
            throw new AssertionError("Expected only an introduction");
        return find(Json.str(frame, "sdp"));
    }

    static FakeRtc find(String offer) { return pending.remove(offer); }

    synchronized Pipe connect(Runnable onClose) {
        ended = onClose;
        pc = new RtcPipe(new RtcPipe.Wire() {
            @Override public boolean send(byte[] data, boolean text) { phone.message(data, text); return true; }
            @Override public long buffered() { return 0; }
            @Override public void close() { phone.closed(); }
        });
        if (closed) pc.close();
        return pc;
    }

    Map<String, Object> answer(Map<String, Object> frame, String pub) {
        return Json.map("t", "intro", "op", "answer", "ref", frame.get("ref"), "from", frame.get("to"),
                "pub", pub, "sdp", offer.replace("actpass", "active"));
    }

    @Override public String sdp() { return offer; }
    @Override public void accept(String answer) throws IOException {
        if (!answer.equals(offer.replace("actpass", "active"))) throw new IOException("Wrong answer");
        RtcEngine.Events there = other;
        if (there != null) there.open("autark", new RtcPipe.Wire() {
            @Override public boolean send(byte[] data, boolean text) { phone.message(data, text); return true; }
            @Override public long buffered() { return 0; }
            @Override public void close() { phone.closed(); }
        });
        phone.open("autark", this);
    }

    @Override public boolean send(byte[] data, boolean text) {
        if (other != null) other.message(data, text);
        else pc.enqueue(data, text);
        return true;
    }
    @Override public long buffered() { return 0; }
    @Override public synchronized void close() {
        pending.remove(offer);
        if (closed) return;
        closed = true;
        if (other != null) other.closed();
        if (pc != null) { pc.finish(); ended.run(); }
    }
}
