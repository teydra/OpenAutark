// ServerTalks now owns the direct pipe after an introduction. No server-shaped
// envelope travels on that pipe, and a linked hello still goes to PeerChannel.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DeviceKey;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Pipe;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public final class DirectJoinTest {
    private static void check(boolean ok) { if (!ok) throw new AssertionError(); }
    private static final class Wire implements Pipe {
        Listener ear;
        boolean closed;
        final List<Map<String,Object>> sent = new ArrayList<>();
        @Override public boolean isClosed() { return closed; }
        @Override public void listen(Listener listener) { ear = listener; }
        @Override public void sendText(String text) {
            Map<String,Object> frame = Json.object(text);
            check(!frame.containsKey("id") && !frame.containsKey("from") && !frame.containsKey("to"));
            sent.add(frame);
        }
        @Override public void sendBinary(byte[] data) { throw new AssertionError(); }
        @Override public void close() { closed = true; }
        void receive(Map<String,Object> frame) { ear.message(Crypto.utf8(Json.write(frame)), true); }
    }

    private static final String SRC = "abcd1234abcd1234";
    private static final byte[][] BOX = Crypto.x25519Pair();

    private static JoinRequest.First first(String pub, boolean scanned) {
        JoinSeal.Opened keys = JoinSeal.open(Crypto.b64url(BOX[1]));
        Map<String,Object> ask = Json.map("key",pub);
        if (scanned) ask.put("mark","scan");
        return new JoinRequest.First(keys.e,SealedTalk.sealed(keys.cipher, Json.map("ask",ask)),scanned);
    }

    private static Wire typed(ServerTalks device, String src, String pub) {
        Wire pipe = new Wire();
        device.incoming(pipe, Whom.fingerprintOf(pub), src, BOX, linked -> { throw new AssertionError(); });
        if (!pipe.closed) {
            JoinRequest.First first = first(pub,false);
            pipe.receive(Json.map("t","ask","e",first.e,"c",first.c));
        }
        return pipe;
    }

    public static void main(String[] args) {
        byte[] key = DeviceKey.of(Crypto.random(32)).pub();
        String fp = Crypto.fingerprint(key), pub = Crypto.b64url(key);
        JoinRequest.First first = first(pub,true);
        int[] full = {0};
        Timers timers = new Timers() {
            @Override public Object set(Runnable work, long ms) { return work; }
            @Override public void clear(Object timer) {}
        };
        JoinTalk[] talks = new JoinTalk[2];
        ServerTalks device = new ServerTalks(timers, new ServerTalks.Ear() {
            @Override public void ask(ServerTalks.Knock knock) {
                if (knock.scanned) check(first.e.equals(knock.e) && first.c.equals(knock.c));
                talks[1] = knock.talk;
            }
            @Override public void full() { full[0]++; }
        });
        ServerTalks joining = new ServerTalks(timers, null);
        Wire a = new Wire(), b = new Wire();
        device.incoming(b,fp,SRC,BOX, pipe -> { throw new AssertionError(); });
        joining.ask(a, first, new JoinRequest.Reply() {
            @Override public void talk(JoinTalk talk) { talks[0] = talk; }
            @Override public void no(String code, long wait) { throw new AssertionError(); }
        });
        b.receive(a.sent.get(0));
        check(talks[0] == null && "asked".equals(b.sent.get(0).get("t")));
        a.receive(b.sent.get(0));
        talks[0].say("sealed");
        b.receive(a.sent.get(1));
        List<String> heard = new ArrayList<>();
        talks[1].hear(new JoinTalk.Ear() {
            @Override public void word(String word) { heard.add(word); }
            @Override public void end(String code) { heard.add(code); }
        });
        talks[0].end("done");
        b.receive(a.sent.get(2));
        check(a.closed && b.closed && heard.equals(java.util.Arrays.asList("sealed","done")));

        Wire replay = new Wire();
        device.incoming(replay,fp,SRC,BOX, pipe -> { throw new AssertionError(); });
        replay.receive(a.sent.get(0));
        check(replay.closed && replay.sent.isEmpty());
        Wire forged = new Wire();
        device.incoming(forged,fp,SRC,BOX, pipe -> { throw new AssertionError(); });
        JoinRequest.First fake = first(pub,false);
        forged.receive(Json.map("t","ask","e",fake.e,"c",fake.c,"scanned",true));
        check(forged.closed && forged.sent.isEmpty());

        String other = Crypto.b64url(DeviceKey.of(Crypto.random(32)).pub());
        check(typed(device,null,pub).closed && typed(device,"ABCD1234abcd1234",pub).closed);
        Wire one = typed(device,SRC,pub);
        check(!one.closed && "asked".equals(one.sent.get(0).get("t")));
        Wire same = typed(device,SRC,other);
        check(same.closed && "same_address".equals(same.sent.get(0).get("code")) && full[0] == 0);
        Wire two = typed(device,"0000000000000001",other);
        Wire noRoom = typed(device,"0000000000000002",pub);
        check(!two.closed && noRoom.closed && "full".equals(noRoom.sent.get(0).get("code")) && full[0] == 1);
        for (String code : new String[] {"full","same_address","blocked","rate_limited","other"}) {
            Wire out = new Wire();
            String[] reason = {null};
            joining.ask(out,first,new JoinRequest.Reply() {
                @Override public void talk(JoinTalk talk) { throw new AssertionError(); }
                @Override public void no(String why,long wait) { reason[0] = why; }
            });
            out.receive(Json.map("t","end","code",code));
            check(out.closed && ("other".equals(code) ? JoinWords.UNAVAILABLE : code).equals(reason[0]));
        }
        for (int i = 0; i < 4; i++) one.receive(Json.map("t","say","c","word"));
        check(!one.closed);
        one.receive(Json.map("t","say","c","word"));
        check(one.closed);
        two.receive(Json.map("t","end"));
        Wire sending = new Wire();
        joining.ask(sending,first,new JoinRequest.Reply() {
            @Override public void talk(JoinTalk talk) { talks[0] = talk; }
            @Override public void no(String why,long wait) { throw new AssertionError(); }
        });
        sending.receive(Json.map("t","asked"));
        for (int i=0; i<5; i++) talks[0].say("word");
        check(sending.closed && sending.sent.size() == 5);

        Map<String,Object> hello = Json.map("t","hello","pub",Crypto.b64url(key));
        Wire c = new Wire();
        device.incoming(c,fp,SRC,BOX, pipe -> pipe.listen(new Pipe.Listener() {
            @Override public void message(byte[] bytes, boolean text) {
                check(text && java.util.Arrays.equals(bytes,Crypto.utf8(Json.write(hello))));
                heard.add("hello");
            }
            @Override public void closed() {}
        }));
        c.receive(hello);
        check(heard.size() == 3 && !c.closed);
        Wire d = new Wire();
        device.incoming(d,"wrong",SRC,BOX,pipe -> { throw new AssertionError(); });
        d.receive(hello);
        check(d.closed);
        System.out.println("DirectJoinTest: OK");
    }
}
