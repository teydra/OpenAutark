// Host-only: fake native channels, real introduction, framing, PeerChannel and device keys.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.relay.find.Finder;
import com.teydralab.autark.android.relay.find.Pass;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

public final class RtcIntroTest {
    static final String SDP = String.join("\r\n",
            "v=0", "o=- 123456 2 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=group:BUNDLE 0",
            "a=extmap-allow-mixed", "a=msid-semantic: WMS",
            "m=application 53000 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 192.0.2.1",
            "a=candidate:123456 1 udp 2116026367 192.0.2.1 53000 typ host generation 0 ufrag abcd network-id 2 network-cost 50",
            "a=ice-ufrag:abcd", "a=ice-pwd:1234567890123456789012", "a=ice-options:trickle",
            "a=fingerprint:sha-256 " + String.join(":", Collections.nCopies(32, "AC")),
            "a=setup:actpass", "a=mid:0", "a=sctp-port:5000", "a=max-message-size:262144", "");
    private static final List<String> STUN = Collections.singletonList("stun:example.invalid:3478");

    private static void check(boolean ok) { if (!ok) throw new AssertionError(); }
    private interface Run { void run() throws IOException; }
    private static void fails(Run run) throws IOException {
        try { run.run(); throw new AssertionError("Should have refused."); }
        catch (IOException expected) { /* good */ }
    }

    private static final class End implements RtcEngine, RtcEngine.Peer, RtcPipe.Wire {
        Events events;
        End other;
        boolean offer;
        volatile boolean closed;
        final CountDownLatch ended = new CountDownLatch(1);
        int pieces;
        Pass pass;

        @Override public Peer start(String remote, List<String> servers, Pass through, Events listen) {
            pass = through;
            return start(remote, servers, listen);
        }
        @Override public Peer start(String remote, List<String> servers, Events listen) {
            check(servers.equals(STUN));
            offer = remote == null;
            events = listen;
            if (!offer) events.open("autark", this);
            return this;
        }
        @Override public String sdp() { return offer ? SDP : SDP.replace("actpass", "active"); }
        @Override public void accept(String answer) {
            check(answer.contains("setup:active") && !answer.contains("network-id"));
            events.open("autark", this);
        }
        @Override public boolean send(byte[] data, boolean text) {
            if (closed) return false;
            if (!text) pieces++;
            other.events.message(data, text);
            return true;
        }
        @Override public long buffered() { return 0; }
        @Override public void close() {
            if (closed) return;
            closed = true;
            ended.countDown();
            if (other != null && other.events != null) other.events.closed();
        }
    }

    private static void roundTrip(boolean correctPin) throws Exception {
        End a = new End(), b = new End();
        a.other = b;
        b.other = a;
        Pipe[] target = new Pipe[1];
        Pipe source = RtcIntro.offer(a, STUN, offer -> {
            check(!offer.contains("trickle") && !offer.contains("network-cost"));
            AtomicReference<String> answer = new AtomicReference<>();
            target[0] = RtcIntro.answer(b, STUN, offer, answer::set);
            return answer.get();
        });
        check(source.direct() && target[0].direct());
        DeviceKey pc = DeviceKey.of(Crypto.random(32));
        byte[] seed = Crypto.random(32);
        CountDownLatch delivered = new CountDownLatch(1);
        String payload = String.join("", Collections.nCopies(40000, "z"));
        PeerChannel.answer(target[0], pc, "pc", key -> Arrays.equals(key, DeviceKey.of(seed).pub()), new PeerChannel.Done() {
            @Override public void failed() { }
            @Override public void open(PeerChannel channel) {
                channel.listen(new PeerChannel.Listener() {
                    @Override public void closed() { }
                    @Override public void message(Map<String,Object> value) {
                        if (payload.equals(value.get("body"))) delivered.countDown();
                    }
                });
            }
        });
        if (!correctPin) {
            fails(() -> PeerChannel.connect(source, seed, "phone", Crypto.random(32), null));
            check(source.isClosed() && a.pieces == 0);
            return;
        }
        PeerChannel channel = PeerChannel.connect(source, seed, "phone", pc.pub(), null);
        channel.send(Json.map("body", payload));
        check(delivered.await(3, TimeUnit.SECONDS) && a.pieces == 3);
        channel.close();
        check(a.closed && b.ended.await(2, TimeUnit.SECONDS));
    }

    /** A room at a company PC as `phone.pass` answers it, with the numbers as relay/Json reads them. */
    private static Map<String, Object> room(String host) {
        List<Object> logins = new ArrayList<>();
        for (String user : Arrays.asList("mine", "theirs")) logins.add(Json.map("urls", Collections.singletonList("turn:" + host + ":47813?transport=tcp"), "user", user, "word", "0123456789abcdef", "until", 1_800_000_600d));
        return Json.map("id", "7", "logins", logins);
    }

    /** Through a company PC (29.12.2026): its addresses count only in such a try, its login reaches the engine, its room is given back once. */
    private static void throughPc() throws IOException {
        String relayed = SDP.replace("typ host", "typ relay raddr 0.0.0.0 rport 0");
        check(RtcSignal.description(relayed, true, true).contains("typ relay"));
        fails(() -> RtcSignal.description(relayed, true));
        fails(() -> RtcSignal.description(relayed.replace("192.0.2.1", "8.8.8.8"), true, true));
        List<Map<String, Object>> asked = new ArrayList<>();
        Finder.Passage[] got = new Finder.Passage[1];
        PcPassage.Ask pc = (params, answer) -> { asked.add(params); answer.accept(asked.size() == 1 ? Json.parse(Json.write(room("198.51.100.7"))) : null); };
        PcPassage.get(pc, passage -> got[0] = passage);
        check(got[0] != null && got[0].mine().user.equals("mine") && got[0].theirs().user.equals("theirs") && got[0].mine().urls.size() == 1);
        End a = new End();
        fails(() -> RtcIntro.offer(a, STUN, got[0].mine(), offer -> null));
        check(a.pass == got[0].mine());
        got[0].end();
        got[0].end();
        check(asked.size() == 2 && asked.get(1).equals(Json.map("id", "7", "end", true)));
        for (Object none : Arrays.asList(null, Json.map(), Json.map("id", "7"), room("name.example"))) {
            got[0] = null;
            PcPassage.get((params, answer) -> answer.accept(none), passage -> got[0] = passage);
            check(got[0] == null);
        }
    }

    public static void main(String[] args) throws Exception {
        throughPc();
        for (String invalid : Arrays.asList("127.0.0.1", "::1", "169.254.1.1", "host.local"))
            fails(() -> RtcSignal.description(SDP.replace("192.0.2.1", invalid), true));
        for (String invalid : Arrays.asList("relay", "prflx"))
            fails(() -> RtcSignal.description(SDP.replace("typ host", "typ " + invalid), true));
        fails(() -> RtcSignal.description(SDP.replace(" udp ", " tcp "), true));
        fails(() -> RtcSignal.description(SDP + "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n", true));
        fails(() -> RtcSignal.description(SDP, false));
        fails(() -> RtcSignal.servers(Collections.singletonList("turn:example.invalid")));
        End rejected = new End();
        fails(() -> RtcIntro.offer(rejected, STUN, offer -> null));
        check(rejected.closed);
        roundTrip(true);
        roundTrip(false);
        RtcMeetTest.run();
        System.out.println("RtcIntroTest: OK");
    }
}
