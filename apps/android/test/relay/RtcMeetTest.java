// Real RelayLink, one synthetic signalling socket and a stand-in libwebrtc data channel.
// The socket sees only registration and introductions, never the sealed pairing frames.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

final class RtcMeetTest implements Pipe, RelayLink.Person, RtcEngine, RtcEngine.Peer, RtcPipe.Wire {
    private final DeviceKey pc = DeviceKey.of(Crypto.random(32));
    private final String fp = Crypto.fingerprint(pc.pub());
    private final byte[][] box = Crypto.x25519Pair();
    private final String boxPub = Crypto.b64url(box[1]);
    private int ref, offers, data;
    private Pipe.Listener server;
    private RtcEngine.Events channel;
    private boolean wrong, blocked, full;

    private static void check(boolean ok) { if (!ok) throw new AssertionError(); }
    static void run() throws IOException { new RtcMeetTest().exercise(); }

    private void exercise() throws IOException {
        RtcMeet.use(this);
        RelayLink link = new RelayLink(DeviceKey.of(Crypto.random(32)), Crypto.x25519Pair(), this, this);
        receive(Json.map("t","challenge","numbers",1,"max",2,"n","abcd"));
        Map<String,Object> entry = Json.map("fp",fp,"box",boxPub,"boxSig",
                Crypto.b64url(pc.sign(Crypto.utf8("wf-relay-v1|box|" + boxPub))));
        receive(Json.map("t","ready","online",Collections.singletonList(entry)));
        check(!link.isUp() && !link.online(fp));
        try { link.open(fp); throw new AssertionError("Legacy server used"); }
        catch (IOException expected) { check(offers == 0); }
        link = new RelayLink(DeviceKey.of(Crypto.random(32)), Crypto.x25519Pair(), this, this);
        receive(Json.map("t","challenge","numbers",1,"max",2,"n","abcd"));
        receive(Json.map("t","ready","directOnly",true,"online",Collections.singletonList(entry)));
        Pipe direct = link.open(fp);
        check(direct.direct());
        direct.close();
        Map<String,Object> reply = link.request(new RelayLink.Found(fp,pc.pub(),boxPub,null), Json.map("op","pair"), 1000);
        check(Boolean.TRUE.equals(reply.get("ok")) && offers == 2 && data == 1);
        wrong = true;
        try { link.open(fp); throw new AssertionError("Answer from wrong peer accepted"); }
        catch (IOException expected) { check(offers == 3 && data == 1); }
        blocked = true;
        receive(Json.map("t","full"));
        check(full);
        java.util.concurrent.CountDownLatch got = new java.util.concurrent.CountDownLatch(1);
        link.openJoin(fp, pipe -> { throw new AssertionError(); }, (code,wait) -> {
            check("blocked".equals(code) && wait == 13L);
            got.countDown();
        });
        try { check(got.await(3,java.util.concurrent.TimeUnit.SECONDS)); }
        catch (InterruptedException stopped) { throw new AssertionError(stopped); }
        check(offers == 4 && data == 1);
        link.close();
        RtcMeet.use(null);
    }

    private void receive(Map<String,Object> frame) { server.message(Crypto.utf8(Json.write(frame)), true); }
    @Override public void listen(Pipe.Listener listener) { server = listener; }
    @Override public boolean isClosed() { return false; }
    @Override public void sendBinary(byte[] data) { throw new AssertionError("Server received binary"); }
    @Override public void sendText(String text) {
        Map<String,Object> f = Json.object(text);
        if ("hello".equals(f.get("t"))) { check(Boolean.TRUE.equals(f.get("directOnly"))); return; }
        check("intro".equals(f.get("t")) && "offer".equals(f.get("op")) && fp.equals(f.get("to")) && f.size() == 5);
        offers++;
        if (blocked) {
            receive(Json.map("t","error","ref",f.get("ref"),"code","blocked","wait",13));
            return;
        }
        receive(Json.map("t","intro","ref",f.get("ref"),"from",fp,"pub",Crypto.b64url(wrong ? Crypto.random(32) : pc.pub()),
                "op","answer","sdp",RtcIntroTest.SDP.replace("actpass","active")));
    }
    @Override public void close() {}
    @Override public int ref() { return ++ref; }
    @Override public Map<String,byte[]> pins() { return Collections.singletonMap(fp, pc.pub()); }
    @Override public void incoming(Pipe pipe) { throw new AssertionError(); }
    @Override public void joinFull() { full = true; }
    @Override public void ready() {}
    @Override public boolean post(Runnable work) { work.run(); return true; }
    @Override public void presence(boolean value) {}
    @Override public void down(String why) {}

    @Override public Peer start(String offer, List<String> stun, RtcEngine.Events events) {
        check(offer == null && !stun.isEmpty() && stun.stream().allMatch(one -> one.startsWith("stun:")));
        channel = events;
        return this;
    }
    @Override public String sdp() { return RtcIntroTest.SDP; }
    @Override public void accept(String answer) { channel.open("autark",this); }
    @Override public long buffered() { return 0; }
    @Override public boolean send(byte[] bytes, boolean text) {
        Map<String,Object> frame = Json.object(new String(bytes,StandardCharsets.UTF_8));
        check(text && "pair".equals(frame.get("t")) && frame.size() == 3);
        byte[] eph = Crypto.fromB64url(Json.str(frame,"e"));
        byte[] keys = Crypto.hkdf(Crypto.x25519(box[0],eph), Crypto.concat(eph,box[1]), RelayLink.PAIR_INFO,64);
        byte[] c = Crypto.fromB64url(Json.str(frame,"c"));
        byte[] plain = Crypto.open(Arrays.copyOfRange(keys,0,32),0,c,0,c.length);
        check("pair".equals(Json.object(new String(plain,StandardCharsets.UTF_8)).get("op")));
        data++;
        String reply = Crypto.b64url(Crypto.seal(Arrays.copyOfRange(keys,32,64),0,Crypto.utf8("{\"ok\":true}")));
        channel.message(Crypto.utf8(Json.write(Json.map("t","pairReply","c",reply))),true);
        channel.closed();
        return true;
    }
}
