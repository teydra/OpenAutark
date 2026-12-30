// Only lookup and SDP introductions go over the server socket. The host plays
// the native data channels, leaving RtcIntro, RtcPipe and My ID in the path.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Pipe;
import com.teydralab.autark.android.relay.RtcEngine;
import com.teydralab.autark.android.relay.RtcMeet;
import com.teydralab.autark.android.relay.RtcPipe;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

final class PlayedMeeting implements RtcEngine {
    private final Time time;
    final Map<String,Integer> longest = new ConcurrentHashMap<>();
    private final Map<String, End> pending = new ConcurrentHashMap<>();
    private final Map<String, Consumer<String>> replies = new HashMap<>();
    private final AtomicInteger next = new AtomicInteger();

    PlayedMeeting(Time time) {
        this.time = time;
        RtcMeet.use(this);
    }

    private static String sdp(String id, boolean offer) {
        return String.join("\r\n", "v=0", "o=- " + id + " 2 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=group:BUNDLE 0",
            "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0", "a=mid:0",
            "a=ice-ufrag:abcd", "a=ice-pwd:1234567890123456789012",
            "a=fingerprint:sha-256 " + String.join(":", Collections.nCopies(32, "AC")),
            "a=setup:" + (offer ? "actpass" : "active"), "a=sctp-port:5000",
            "a=candidate:1 1 udp 2116026367 192.0.2.1 53000 typ host", "a=end-of-candidates", "");
    }

    private static String id(String sdp) { return sdp.split(" ")[1]; }

    /** One end of an ordered channel. A played device uses a test pipe instead of a native listener. */
    private final class End implements Peer, RtcPipe.Wire {
        final String id;
        final Events events;
        final boolean offers;
        volatile End other;
        volatile boolean closed;
        End(String id, Events events, boolean offers) { this.id = id; this.events = events; this.offers = offers; }
        @Override public String sdp() { return PlayedMeeting.sdp(id, offers); }
        @Override public void accept(String answer) {
            if (other == null || !id.equals(id(answer))) throw new AssertionError("unmatched answer");
            events.open("autark", this);
        }
        @Override public boolean send(byte[] data, boolean text) {
            if (closed || other.closed) return false;
            if (text) {
                Map<String,Object> frame = Json.object(new String(data, StandardCharsets.UTF_8));
                if (frame.containsKey("from") || frame.containsKey("id")) throw new AssertionError("server envelope");
                longest.merge(Json.str(frame,"t"), data.length, Math::max);
            }
            if (!(other.events instanceof Played)) time.expect(1);
            other.events.message(data, text);
            return true;
        }
        @Override public long buffered() { return 0; }
        @Override public void close() {
            if (closed) return;
            closed = true;
            pending.remove(id, this);
            if (other != null && !other.closed) {
                // Both RtcPipe readers post closed(), including the end which
                // initiated the close. Drain both before a new open can start.
                if (!(events instanceof Played)) time.expect(1);
                if (!(other.events instanceof Played)) time.expect(1);
                other.events.closed();
            }
        }
    }

    @Override public End start(String offer, List<String> stun, Events events) {
        if (offer == null) {
            End end = new End(String.valueOf(next.incrementAndGet()), events, true);
            pending.put(end.id, end);
            return end;
        }
        End end = new End(id(offer), events, false);
        end.other = pending.remove(end.id);
        if (end.other == null) throw new AssertionError("unknown offer");
        end.other.other = end;
        events.open("autark", end);
        return end;
    }

    private final class Played implements Events {
        final Time.End[] both = time.pipe();
        End end;
        @Override public void open(String label, RtcPipe.Wire wire) {
            end = (End) wire;
            both[0].listen(new Pipe.Listener() {
                @Override public void message(byte[] data, boolean text) { end.send(data, text); }
                @Override public void closed() { end.close(); }
            });
        }
        @Override public void message(byte[] data, boolean text) {
            if (!text) throw new AssertionError("expected text");
            time.post(() -> both[0].sendText(new String(data, StandardCharsets.UTF_8)));
        }
        @Override public void closed() { time.post(both[0]::close); }
    }

    /** One connection. */
    private static final class Stands {
        final Consumer<Map<String, Object>> back;
        final Object pub, box, boxSig;
        /** Null: it is at no number. */
        String root;
        Object links;
        Stands(Consumer<Map<String, Object>> back, Map<String, Object> hello) {
            this.back = back;
            pub = hello.get("pub");
            box = hello.get("box");
            boxSig = hello.get("boxSig");
        }
        String fp() { return Whom.fingerprintOf((String) pub); }
        String number() { return root == null ? null : PersonProof.numberOf(PersonProof.longOf(root)); }
    }

    private final List<Stands> all = new ArrayList<>();

    // ------------------------------------------------------------------ the phones that run

    void comes(Map<String, Object> hello, Consumer<Map<String, Object>> back) { all.add(new Stands(back, hello)); }

    /** The server said yes to its number. */
    @SuppressWarnings("unchecked")
    void takes(Map<String, Object> frame, Consumer<Map<String, Object>> back) {
        Map<String, Object> person = (Map<String, Object>) frame.get("person");
        for (Stands one : new ArrayList<>(all)) {
            if (one.back != back) continue;
            one.root = (String) person.get("root");
            one.links = person.get("links");
            all.removeIf(other -> other != one && one.pub.equals(other.pub)); // it came back over a new connection
        }
    }

    void dropped(Consumer<Map<String, Object>> back) { all.removeIf(one -> one.back == back); }

    boolean find(Map<String, Object> frame, Consumer<Map<String, Object>> back) {
        List<Object> entries = new ArrayList<>();
        String root = null;
        for (Stands one : all) {
            if (one.number() == null || !one.number().equals(frame.get("id"))) continue;
            root = one.root;
            entries.add(Json.map("pub", one.pub, "links", one.links, "box", one.box, "boxSig", one.boxSig));
        }
        if (root == null) return false;
        back.accept(Json.map("t", "found", "ref", frame.get("ref"), "root", root, "entries", entries));
        return true;
    }

    void intro(Map<String,Object> frame, Consumer<Map<String,Object>> back, PlayedPlaces places) {
        String op = Json.str(frame,"op"), sdp = Json.str(frame,"sdp");
        if (!"offer".equals(op)) {
            replies.remove(Json.str(frame,"ref")).accept(sdp);
            return;
        }
        time.expect(1); // completion of the outgoing attempt
        Object ref = frame.get("ref");
        String fp = Json.str(frame,"to");
        for (PlayedOld old : places.devices) {
            if (!old.atServer || !old.fp().equals(fp)) continue;
            if (old.refuses != null) {
                back.accept(Json.map("t","error","ref",ref,"code",old.refuses,"wait",old.wait));
                return;
            }
            Played peer = new Played();
            End answer = start(sdp, Collections.emptyList(), peer);
            places.direct(old, peer.both[1]);
            back.accept(answer(ref, old.me(), answer.sdp()));
            return;
        }
        Stands from = all.stream().filter(one -> one.back == back).findFirst().orElseThrow(AssertionError::new);
        for (Stands to : all) if (to.root != null && fp.equals(to.fp())) {
            introduce(to.back, (String) from.pub, sdp, reply -> back.accept(answer(ref, (String) to.pub, reply)));
            return;
        }
        back.accept(Json.map("t","error","ref",ref,"code","unavailable"));
    }

    private Map<String,Object> answer(Object ref, String pub, String sdp) {
        return Json.map("t","intro","ref",ref,"from",Whom.fingerprintOf(pub),"pub",pub,"op","answer","sdp",sdp);
    }

    private void introduce(Consumer<Map<String,Object>> to, String pub, String sdp, Consumer<String> reply) {
        String ref = id(sdp);
        replies.put(ref, reply);
        time.direct = true;
        time.expect(2); // SDP answer and the incoming pipe
        to.accept(Json.map("t","intro","ref",ref,"from",Whom.fingerprintOf(pub),"pub",pub,
                "src",String.format("%016x", Long.parseLong(ref)),"op","offer","sdp",sdp));
    }

    // ------------------------------------------------------------------ a device the test plays

    /** It asks the phone with this key to let it in. */
    PlayedNew.Asks knocks(PlayedNew who, String key, boolean scanned) {
        Stands to = at(key);
        return brings(who, to, who.asks(key, (String) to.box, scanned));
    }

    /** It is in, and asks that phone for the list. */
    PlayedNew.Asks wantsList(PlayedNew who, String key) {
        Stands to = at(key);
        who.knows(key, (String) to.box);
        return brings(who, to, who.again((String) to.box, null));
    }

    void call(Consumer<Map<String,Object>> to, String pub, Consumer<Pipe> opened) {
        Played peer = new Played();
        End offer = start(null, Collections.emptyList(), peer);
        introduce(to, pub, offer.sdp(), reply -> {
            offer.accept(reply);
            opened.accept(peer.both[1]);
        });
    }

    private PlayedNew.Asks brings(PlayedNew who, Stands to, PlayedNew.Asks one) {
        call(to.back, who.key, pipe -> {
            pipe.listen(new Pipe.Listener() {
                @Override public void message(byte[] data, boolean text) {
                    Map<String,Object> frame = Json.object(new String(data, StandardCharsets.UTF_8));
                    if ("asked".equals(frame.get("t"))) return;
                    if ("say".equals(frame.get("t"))) one.there.say((String) frame.get("c"));
                    else one.there.end((String) frame.get("code"));
                }
                @Override public void closed() { one.there.end(null); }
            });
            one.there.hear(new JoinTalk.Ear() {
                @Override public void word(String word) { pipe.sendText(Json.write(Json.map("t","say","c",word))); }
                @Override public void end(String code) {
                    Map<String,Object> end = Json.map("t","end");
                    if (code != null) end.put("code",code);
                    pipe.sendText(Json.write(end));
                    pipe.close();
                }
            });
            Map<String,Object> ask = Json.map("t","ask","e",one.e,"c",one.c);
            if (one.scanned) ask.put("scanned",true);
            pipe.sendText(Json.write(ask));
        });
        return one;
    }

    private Stands at(String key) {
        for (Stands one : all) if (one.root != null && one.pub.equals(key)) return one;
        throw new AssertionError("it does not stand at the server");
    }
}
