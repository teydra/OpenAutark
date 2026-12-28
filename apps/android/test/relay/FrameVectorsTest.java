// Owns: the proof that the phone speaks the one frame set byte for byte as the desktop's link core (identity-sync P8,
// 30.11.2026): it reads apps/desktop/test/link-vectors/frames-v1.json – every frame kind of a phone link, written by the
// desktop with the session keys of link-v1.json's handshake – runs the real PeerChannel through that handshake, sends the
// phone's frames (the exact sealed bytes) and opens the PC's, and hands the PC's frames to PageLink: an answer to the page's
// call goes to the page, one to the app's (negative id) to the app, a live frame to both, the beat to the page, the PC's
// call phoneUse.request to the app's server and sync.have to the page – each answered on the channel it came on. Then the
// routing rules without the vectors: the topics as the union of the page's and the app's, a call with no channel answered
// 'unavailable', a device's call with no page answered 'unavailable', and a page that goes takes only its own topics along.
// Never: a network test.
package com.teydralab.autark.android.relay;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.bouncycastle.math.ec.rfc7748.X25519;

public final class FrameVectorsTest {
    private static int assertions;

    public static void main(String[] args) throws Exception {
        String root = System.getProperty("autark.android");
        Map<String, Object> link = Json.object(new String(Files.readAllBytes(Paths.get(root, "../desktop/test/link-vectors/link-v1.json")), StandardCharsets.UTF_8));
        Map<String, Object> frames = Json.object(new String(Files.readAllBytes(Paths.get(root, "../desktop/test/link-vectors/frames-v1.json")), StandardCharsets.UTF_8));
        vectors(cast(link.get("handshake")), frames);
        topics();
        unlinked();
        System.out.println(assertions + " frame vector assertions passed.");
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

    /** The page's end as a test sees it. */
    private static final class TestPage implements PageLink.Page {
        final List<Map<String, Object>> frames = new ArrayList<>();
        final List<String> states = new ArrayList<>();
        @Override public void frame(Map<String, Object> frame) { frames.add(frame); }
        @Override public void state(boolean up, String pc) { states.add(up + ":" + pc); }
    }

    private static void vectors(Map<String, Object> h, Map<String, Object> v) throws Exception {
        byte[] seed = hex(Json.str(h, "phoneSeed"));
        byte[] ephPrivate = hex(Json.str(h, "ephPrivate"));
        ScriptPipe pipe = new ScriptPipe(Json.str(h, "welcome"));
        PageLink[] holder = new PageLink[1];
        PeerChannel[] channel = new PeerChannel[1];
        channel[0] = PeerChannel.connect(pipe, seed, Json.str(h, "phoneDeviceId"), hex(Json.str(h, "pcPublic")), new PeerChannel.Listener() {
            @Override public void message(Map<String, Object> message) { holder[0].fromPc(channel[0], message); }
            @Override public void closed() {}
        }, new byte[][] { ephPrivate, x25519Public(ephPrivate) }, hex(Json.str(h, "nonce")));
        check(channel[0].peerProtocol() >= PeerChannel.PROTOCOL, "the PC speaks frames (3 or newer)");
        // the phone's frames: exactly the desktop's bytes (Json.write writes them as JSON.stringify does)
        List<Object> fromPhone = list(v.get("fromPhone"));
        for (Object item : fromPhone) channel[0].send(Json.object(Json.str(cast(item), "plain")));
        for (int i = 0; i < fromPhone.size(); i++) equal(Json.str(cast(fromPhone.get(i)), "hex"), Crypto.hex(pipe.frames.get(i)));
        int sentBefore = pipe.frames.size();
        // the PC's frames through PageLink (writes run at once in the test)
        PageLink link = new PageLink(() -> channel[0], Runnable::run);
        holder[0] = link;
        TestPage page = new TestPage();
        link.attach(page);
        List<String> lives = new ArrayList<>();
        link.onLive((event, data) -> lives.add(event));
        List<Object> appAnswers = new ArrayList<>();
        link.appCall("phoneUse.attach", Json.map("model", "Pixel 8"), new PageLink.Answer() {
            @Override public void result(Object result) { appAnswers.add(result); }
            @Override public void error(String message, String code) { appAnswers.add(code + ":" + message); }
        });
        List<Map<String, Object>> served = new ArrayList<>();
        link.serve("phoneUse.request", (params, reply) -> { served.add(params); reply.result(Json.map("ok", true)); });
        for (Object item : list(v.get("fromPc"))) {
            Map<String, Object> row = cast(item);
            int before = page.frames.size();
            pipe.listener.message(hex(Json.str(row, "hex")), false);
            String kind = Json.str(row, "kind");
            String plain = Json.str(row, "plain");
            Map<String, Object> frame = Json.object(plain);
            equal(plain, Json.write(frame));
            if ("answer".equals(kind) || "beat".equals(kind) || "live".equals(kind)) equal(plain, Json.write(page.frames.get(before)));
            if ("call".equals(kind) && "sync.have".equals(frame.get("method"))) equal(plain, Json.write(page.frames.get(before)));
        }
        check(appAnswers.size() == 1 && "forbidden:This device is not allowed to do that.".equals(appAnswers.get(0)), "the PC's error to the app's call (id -1) reached the app: " + appAnswers);
        check(lives.equals(Arrays.asList("notify")), "the live frame reached the app's listener");
        check(served.size() == 1 && "tap".equals(served.get(0).get("op")), "phoneUse.request went to the app's server");
        // the app's attach went out, the answer to phoneUse.request went back on the channel
        check(pipe.frames.size() == sentBefore + 2, "the app's call and its answer to the PC's call went out: " + (pipe.frames.size() - sentBefore));
        // the page answers the PC's sync.have: on the channel it came on
        link.fromPage(Json.map("id", 7, "result", Json.map("seen", Json.map(), "all", Json.map())));
        check(pipe.frames.size() == sentBefore + 3, "the page's answer went out");
        deadline(channel[0], pipe);
    }

    /** Stop waiting with a live channel, both before and after the writer runs. */
    private static void deadline(PeerChannel channel, ScriptPipe pipe) {
        for (boolean written : new boolean[] { false, true }) {
            List<Runnable> writes = new ArrayList<>();
            PageLink link = new PageLink(() -> channel, writes::add);
            int before = pipe.frames.size();
            Runnable[] stop = new Runnable[1];
            link.pinned().call("messages.send", Json.map(), new PageLink.TimedAnswer() {
                @Override public void pending(Runnable cancel) { stop[0] = cancel; }
                @Override public void result(Object result) { throw new AssertionError("late result"); }
                @Override public void error(String message, String code) { throw new AssertionError("late error"); }
            });
            if (written) writes.remove(0).run();
            boolean[] quiet = new boolean[1];
            link.whenQuiet(channel, () -> quiet[0] = true);
            if (written) {
                writes.remove(0).run();
                check(!quiet[0], "waiting for a reply keeps the old channel busy");
            }
            stop[0].run();
            while (!writes.isEmpty()) writes.remove(0).run();
            check(quiet[0], "the abandoned call releases the old channel");
            check(pipe.frames.size() == before + (written ? 1 : 0), "no late write after cancellation");
            link.fromPc(channel, Json.map("id", -1, "result", Json.map()));
        }
    }

    private static void topics() {
        PageLink link = new PageLink(() -> null, Runnable::run);
        // no channel: a call is answered 'unavailable' at once, to the page and to the app
        TestPage page = new TestPage();
        link.attach(page);
        link.fromPage(Json.map("id", 5, "method", "chats.list"));
        Map<String, Object> answer = page.frames.get(0);
        check(Long.valueOf(5).equals(((Number) answer.get("id")).longValue()) && "unavailable".equals(cast(answer.get("error")).get("code")), "no channel: unavailable");
        List<String> errors = new ArrayList<>();
        link.appCall("tasks.addLine", Json.map(), new PageLink.Answer() {
            @Override public void result(Object result) { errors.add("result"); }
            @Override public void error(String message, String code) { errors.add(code); }
        });
        check(errors.equals(Arrays.asList("unavailable")), "the app's call too: " + errors);
        // the union: the page drops 'system' while the app holds it – nothing goes out, the page hears ok
        link.appCall("events.subscribe", Json.map("topics", Arrays.asList("system")), null);
        link.fromPage(Json.map("id", 6, "method", "events.subscribe", "params", Json.map("topics", Arrays.asList("system", "chats"))));
        link.fromPage(Json.map("id", 7, "method", "events.unsubscribe", "params", Json.map("topics", Arrays.asList("system"))));
        Map<String, Object> ok = page.frames.get(page.frames.size() - 1);
        check(Long.valueOf(7).equals(((Number) ok.get("id")).longValue()) && cast(ok.get("result")).get("ok") == Boolean.TRUE, "an unsubscribe of a topic the app holds is answered here: " + ok);
    }

    private static void unlinked() {
        TestPage page = new TestPage();
        PageLink link = new PageLink(() -> null, Runnable::run);
        check(!link.linked(), "no channel: not linked");
        link.attach(page);
        check(page.states.equals(Arrays.asList("false:null")), "a new page hears the state at once: " + page.states);
        link.detach(page);
        link.fromPage(Json.map("id", 1, "method", "x"));
        check(page.frames.isEmpty(), "a page that went hears nothing");
    }

    @SuppressWarnings("unchecked") private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }
    @SuppressWarnings("unchecked") private static List<Object> list(Object value) { return (List<Object>) value; }
    private static byte[] x25519Public(byte[] secret) { byte[] out = new byte[32]; X25519.generatePublicKey(secret, 0, out, 0); return out; }
    private static byte[] hex(String text) {
        byte[] out = new byte[text.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
        return out;
    }
    private static void check(boolean value, String what) { assertions++; if (!value) throw new AssertionError(what); }
    private static void equal(String expected, String actual) { assertions++; if (!expected.equals(actual)) throw new AssertionError("Expected " + expected + ", got " + actual); }
}
