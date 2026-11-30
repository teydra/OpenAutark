// Owns: the proof that the phone's port of the link wire is byte-exact with the desktop's link core (identity-sync P3,
// 30.11.2026): it reads apps/desktop/test/link-vectors/link-v1.json – written from the desktop code with fixed keys and
// nonces – and checks the real classes against it: PeerChannel's hello and auth (with the vector's ephemeral key and
// nonce) and its channel frames both ways, Tunnel's sealed text frames and chunked binary frames, the relay seal's keys,
// sealed pairing request and reply, the texts a phone signs for the meeting server, the connect request's SAS values
// (RemotePair) and the Remote IDs. Never: a network test.
package com.teydralab.autark.android.relay;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.bouncycastle.math.ec.rfc7748.X25519;

public final class LinkVectorsTest {
    private static int assertions;

    public static void main(String[] args) throws Exception {
        byte[] file = Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/link-vectors/link-v1.json"));
        Map<String, Object> v = Json.object(new String(file, StandardCharsets.UTF_8));
        handshake(section(v, "handshake"));
        tunnel(section(v, "tunnel"));
        seal(section(v, "seal"), section(v, "tunnel"), section(v, "handshake"));
        sas(section(v, "sas"), section(v, "handshake"));
        ids(section(v, "ids"), section(v, "handshake"));
        System.out.println(assertions + " link vector assertions passed.");
    }

    /** A pipe that answers the hello with the vector's welcome and keeps what the channel sends. */
    private static final class ScriptPipe implements Pipe {
        final List<String> texts = new ArrayList<>();
        final List<byte[]> frames = new ArrayList<>();
        final String welcome;
        Listener listener;
        ScriptPipe(String welcome) { this.welcome = welcome; }
        @Override public void listen(Listener listener) { this.listener = listener; }
        @Override public boolean isClosed() { return false; }
        @Override public void sendText(String text) {
            texts.add(text);
            if (texts.size() == 1) listener.message(welcome.getBytes(StandardCharsets.UTF_8), true);
        }
        @Override public void sendBinary(byte[] data) { frames.add(data); }
        @Override public void close() { throw new AssertionError("the channel closed the pipe"); }
    }

    private static void handshake(Map<String, Object> h) throws Exception {
        byte[] seed = hex(Json.str(h, "phoneSeed"));
        equal(Json.str(h, "phonePublic"), Crypto.hex(Crypto.ed25519Public(seed)));
        byte[] ephPrivate = hex(Json.str(h, "ephPrivate"));
        ScriptPipe pipe = new ScriptPipe(Json.str(h, "welcome"));
        List<Map<String, Object>> got = new ArrayList<>();
        PeerChannel channel = PeerChannel.connect(pipe, seed, Json.str(h, "phoneDeviceId"), hex(Json.str(h, "pcPublic")), new PeerChannel.Listener() {
            @Override public void message(Map<String, Object> message) { got.add(message); }
            @Override public void closed() {}
        }, new byte[][] { ephPrivate, x25519Public(ephPrivate) }, hex(Json.str(h, "nonce")));
        equal(Json.str(h, "hello"), pipe.texts.get(0));
        equal(Json.str(h, "auth"), pipe.texts.get(1));
        List<Object> fromPhone = list(h.get("fromPhone"));
        for (Object item : fromPhone) channel.send(Json.object(Json.str(cast(item), "plain")));
        for (int i = 0; i < fromPhone.size(); i++) equal(Json.str(cast(fromPhone.get(i)), "hex"), Crypto.hex(pipe.frames.get(i)));
        List<Object> fromPc = list(h.get("fromPc"));
        for (Object item : fromPc) pipe.listener.message(hex(Json.str(cast(item), "hex")), false);
        check(got.size() == fromPc.size());
        for (int i = 0; i < fromPc.size(); i++) equal(Json.str(cast(fromPc.get(i)), "plain"), Json.write(got.get(i)));
        // the transcript and keys the vectors name are the ones these frames used
        byte[] okm = Crypto.hkdf(Crypto.x25519(ephPrivate, Crypto.fromB64url(Json.str(Json.object(Json.str(h, "welcome")), "eph"))), hex(Json.str(h, "transcript")), "wf-peer-v1 keys", 64);
        equal(Json.str(h, "clientToServerKey"), Crypto.hex(Arrays.copyOfRange(okm, 0, 32)));
        equal(Json.str(h, "serverToClientKey"), Crypto.hex(Arrays.copyOfRange(okm, 32, 64)));
    }

    private static void tunnel(Map<String, Object> t) {
        List<byte[]> sent = new ArrayList<>();
        Tunnel tunnel = new Tunnel((int) Json.num(t, "tid", -1), "pc", new Tunnel.Link() {
            @Override public void send(byte[] frame) { sent.add(frame); }
            @Override public void close(int tid) { throw new AssertionError("the tunnel closed"); }
        }, hex(Json.str(t, "toOwnerKey")), hex(Json.str(t, "toOpenerKey")));
        List<String> texts = new ArrayList<>();
        tunnel.listen(new Pipe.Listener() {
            @Override public void message(byte[] data, boolean text) { if (text) texts.add(new String(data, StandardCharsets.UTF_8)); }
            @Override public void closed() {}
        });
        tunnel.sendText(Json.str(t, "textFromPhonePlain"));
        List<Object> fromPhone = list(t.get("fromPhoneFrames"));
        check(sent.size() == fromPhone.size());
        for (int i = 0; i < fromPhone.size(); i++) equal((String) fromPhone.get(i), Crypto.hex(sent.get(i)));
        for (Object frame : list(t.get("fromPcFrames"))) tunnel.receive(hex((String) frame));
        check(texts.size() == 1);
        equal(Json.str(t, "textFromPcPlain"), texts.get(0));
        sent.clear();
        int length = (int) Json.num(t, "bigLength", -1);
        byte[] big = new byte[length];
        for (int i = 0; i < length; i++) big[i] = (byte) (i * 7);
        tunnel.sendBinary(big);
        List<Object> bigFrames = list(t.get("bigFrames"));
        check(sent.size() == bigFrames.size());
        for (int i = 0; i < bigFrames.size(); i++) {
            Map<String, Object> row = cast(bigFrames.get(i));
            equal(Json.str(row, "head"), Crypto.hex(Arrays.copyOfRange(sent.get(i), 0, 5)));
            check(sent.get(i).length == Json.num(row, "length", -1));
            equal(Json.str(row, "sha256"), Crypto.hex(Crypto.sha256(sent.get(i))));
        }
    }

    private static void seal(Map<String, Object> s, Map<String, Object> t, Map<String, Object> h) {
        equal(RelayLink.PAIR_INFO, Json.str(s, "info"));
        equal(RelayLink.TUNNEL_INFO, Json.str(t, "info"));
        byte[] box = Crypto.fromB64url(Json.str(s, "boxPublic"));
        byte[] opener = hex(Json.str(s, "openerPrivate"));
        equal(Json.str(s, "boxPublic"), Crypto.b64url(x25519Public(hex(Json.str(s, "boxPrivate")))));
        equal(Json.str(s, "openerPublic"), Crypto.b64url(x25519Public(opener)));
        byte[] salt = Crypto.concat(Crypto.fromB64url(Json.str(s, "openerPublic")), box);
        byte[] okm = Crypto.hkdf(Crypto.x25519(opener, box), salt, RelayLink.PAIR_INFO, 64);
        equal(Json.str(s, "toOwnerKey"), Crypto.hex(Arrays.copyOfRange(okm, 0, 32)));
        equal(Json.str(s, "toOpenerKey"), Crypto.hex(Arrays.copyOfRange(okm, 32, 64)));
        equal(Json.str(s, "requestSealed"), Crypto.b64url(Crypto.seal(Arrays.copyOfRange(okm, 0, 32), 0, Crypto.utf8(Json.str(s, "requestPlain")))));
        byte[] reply = Crypto.fromB64url(Json.str(s, "replySealed"));
        equal(Json.str(s, "replyPlain"), new String(Crypto.open(Arrays.copyOfRange(okm, 32, 64), 0, reply, 0, reply.length), StandardCharsets.UTF_8));
        byte[] tunnelKeys = Crypto.hkdf(Crypto.x25519(opener, box), salt, RelayLink.TUNNEL_INFO, 64);
        equal(Json.str(t, "toOwnerKey"), Crypto.hex(Arrays.copyOfRange(tunnelKeys, 0, 32)));
        equal(Json.str(t, "toOpenerKey"), Crypto.hex(Arrays.copyOfRange(tunnelKeys, 32, 64)));
        // what a phone signs for the meeting server (Ed25519 is deterministic: the same bytes as the desktop's)
        byte[] phoneSeed = hex(Json.str(h, "phoneSeed"));
        equal("wf-relay-v1|hello|CHALLENGE", Json.str(s, "helloText"));
        equal("wf-relay-v1|tunnel|" + Json.str(s, "openerPublic") + "|" + Json.str(s, "boxPublic"), Json.str(s, "tunnelText"));
        equal(Json.str(s, "helloSig"), Crypto.b64url(Crypto.sign(phoneSeed, Crypto.utf8(Json.str(s, "helloText")))));
        equal(Json.str(s, "tunnelSig"), Crypto.b64url(Crypto.sign(phoneSeed, Crypto.utf8(Json.str(s, "tunnelText")))));
        check(RelayLink.boxSigned(hex(Json.str(h, "pcPublic")), Json.str(s, "boxPublic"), Json.str(s, "boxSig")));
    }

    private static void sas(Map<String, Object> v, Map<String, Object> h) {
        Map<String, Object> a = cast(v.get("a"));
        Map<String, Object> b = cast(v.get("b"));
        equal(Json.str(v, "stableA"), RemotePair.stable(a));
        byte[] ephA = hex(Json.str(v, "ephA")), ephB = hex(Json.str(v, "ephB")), na = hex(Json.str(v, "na")), nb = hex(Json.str(v, "nb"));
        String commit = RemotePair.commitment(ephA, ephB, na);
        equal(Json.str(v, "commit"), commit);
        byte[] t = RemotePair.transcript(a, b, ephA, ephB, commit, Json.str(v, "role"));
        equal(Json.str(v, "transcript"), Crypto.hex(t));
        equal(Json.str(v, "code"), RemotePair.code(t, na, nb));
        byte[] macKey = hex(Json.str(v, "macKey"));
        equal(Json.str(v, "macAccept"), RemotePair.mac(macKey, "remote-accept", a, Crypto.b64url(t)));
        equal(Json.str(v, "macWait"), RemotePair.mac(macKey, "remote-wait", "sess"));
        equal(Json.str(v, "signedA"), Crypto.hex(RemotePair.signed("A", t)));
        equal(Json.str(v, "sigA"), Crypto.b64url(Crypto.sign(hex(Json.str(h, "pcSeed")), RemotePair.signed("A", t))));
        equal(Json.str(v, "sigB"), Crypto.b64url(Crypto.sign(hex(Json.str(h, "phoneSeed")), RemotePair.signed("B", t))));
        byte[] key = Crypto.hkdf(Crypto.x25519(hex(Json.str(v, "sessionPrivate")), hex(Json.str(v, "sessionPeerPublic"))), t, "wf-remote-v1 key", 32);
        equal(Json.str(v, "sessionKey"), Crypto.hex(key));
    }

    private static void ids(Map<String, Object> v, Map<String, Object> h) {
        equal(Json.str(v, "zero"), Crypto.remoteId("0000000000000000000000000000000000000000000000000000000000000000"));
        equal(Json.str(v, "other"), Crypto.remoteId("81f39bf2061bf1c90aa791641ecf949f794ec5eae41a1185ab04e58ca2e6e9a5"));
        String fp = Crypto.fingerprint(hex(Json.str(h, "phonePublic")));
        equal(Json.str(v, "phoneFingerprint"), fp);
        equal(Json.str(v, "phone"), Crypto.remoteId(fp));
    }

    private static byte[] x25519Public(byte[] secret) {
        byte[] out = new byte[32];
        X25519.generatePublicKey(secret, 0, out, 0);
        return out;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }
    @SuppressWarnings("unchecked")
    private static List<Object> list(Object value) { return (List<Object>) value; }
    private static Map<String, Object> section(Map<String, Object> v, String key) { return cast(v.get(key)); }

    private static byte[] hex(String text) {
        byte[] out = new byte[text.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    private static void check(boolean value) { assertions++; if (!value) throw new AssertionError("check failed"); }
    private static void equal(String expected, String actual) { assertions++; if (!expected.equals(actual)) throw new AssertionError("Expected " + expected + ", got " + actual); }
}
