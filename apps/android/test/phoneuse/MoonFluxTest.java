// The live line at Deepgram: which words belong to which piece (the cases of the PC's test/unit/voice/live-deepgram.test.ts), the pass
// from the PC, and a real MoonLine with a real ear against a small server in here.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.WebSocketClient;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

public final class MoonFluxTest {
    private static final long NOW = 1_800_000_000_000L;
    private static final int SECOND = 24_000;
    private static final String PLACE = "http://company-1.localhost:4711";
    private static int checks;

    private static void check(boolean ok, String what) { checks++; if (!ok) throw new AssertionError(what); }

    private static boolean until(java.util.function.BooleanSupplier so) throws InterruptedException {
        for (int i = 0; i < 500 && !so.getAsBoolean(); i++) Thread.sleep(10);
        return so.getAsBoolean();
    }

    /** "the@0.9 orders.@1.4" of one turn, as Flux tells it. */
    private static String turn(int index, String words) {
        List<Object> list = new ArrayList<>();
        for (String word : words.isEmpty() ? new String[0] : words.split(" ")) {
            int at = word.indexOf('@');
            list.add(Json.map("word", word.substring(0, at), "end", Double.parseDouble(word.substring(at + 1))));
        }
        return Json.write(Json.map("type", "TurnInfo", "turn_index", index, "words", list));
    }

    private static List<Integer> heard(FluxPieces pieces, int index, String words) { return pieces.heard(Json.object(turn(index, words))); }

    private static void pieces() {
        FluxPieces pieces = new FluxPieces();
        pieces.sound(2 * SECOND);
        check(heard(pieces, 0, "open@0.6 the@0.9").equals(List.of(0)) && "open the".equals(pieces.words(0)), "words while they are spoken");
        check(heard(pieces, 0, "open@0.6 the@0.9").isEmpty(), "told again, nothing is new");
        pieces.end();
        pieces.sound(2 * SECOND);
        check(heard(pieces, 0, "Open@0.6 the@0.9 orders.@1.4 Then@2.5").equals(List.of(0, 1)), "one turn over two pieces");
        check("Open the orders.".equals(pieces.words(0)) && "Then".equals(pieces.words(1)), "each word in the piece its sound lies in");
        check(heard(pieces, 1, "close@3.1").equals(List.of(1)) && "Then close".equals(pieces.words(1)), "two turns in one piece");

        FluxPieces less = new FluxPieces();
        less.sound(SECOND);
        heard(less, 0, "mark@0.3 been@0.6");
        check(heard(less, 0, "mark@0.4").equals(List.of(0)) && "mark".equals(less.words(0)), "a word taken back goes");

        FluxPieces open = new FluxPieces();
        open.sound(SECOND);
        heard(open, 0, "first@0.5");
        open.sound(200 * SECOND);
        heard(open, 1, "second@100");
        heard(open, 2, "third@200");
        check("first second third".equals(open.words(0)), "an open piece keeps its first words, however long it gets");

        check(open.heard(Json.object("{\"type\":\"Connected\"}")).isEmpty(), "another message changes nothing");
        check(open.heard(Json.object("{\"type\":\"TurnInfo\",\"turn_index\":3}")).isEmpty(), "nor a turn without words");
        check(open.heard(Json.object("{\"type\":\"Error\",\"code\":\"X\"}")) == null, "an error ends the line");
    }

    /** The PC: gives a pass for `url`, or refuses. */
    private static final class Pc implements PlanHearing.Pc {
        int asks;
        String url = "wss://api.eu.deepgram.com/v2/listen?model=flux-general-multi", scheme;
        Runnable meanwhile = () -> { };
        @Override public Map<String, Object> login(String language, boolean fresh) throws PlanHearing.Missed { throw new PlanHearing.Missed("no plan here"); }
        @Override public Map<String, Object> live(String language) throws PlanHearing.Missed {
            asks++;
            meanwhile.run();
            if (url == null) throw new PlanHearing.Missed("no key here");
            Map<String, Object> answer = Json.map("url", url, "token", "pass-" + asks, "expiresAt", (double) (NOW + 600_000));
            if (scheme != null) answer.put("scheme", scheme);
            return answer;
        }
        @Override public String place() { return PLACE; }
        @Override public String id() { return "pc-a"; }
    }

    private static void pass() throws Exception {
        PlanHearing.forgetAll();
        Pc pc = new Pc();
        FluxPass first = FluxPass.of(pc, PLACE, "de", NOW);
        check(first != null && "pass-1".equals(first.token) && first == FluxPass.of(pc, PLACE, "de", NOW + 60_000) && pc.asks == 1, "one pass opens every line while it lasts");
        check("Authorization: Bearer pass-1\r\n".equals(first.header()), "a pass goes as Bearer, also from a PC that names no scheme");
        check("pass-2".equals(FluxPass.of(pc, PLACE, null, NOW).token), "another language is another address");
        check(FluxPass.of(pc, PLACE, null, NOW + 599_000) == null, "one that ends now is not used, nor one that comes so late");

        PlanHearing.forgetAll();
        pc = new Pc();
        pc.url = null;
        check(FluxPass.of(pc, PLACE, "de", NOW) == null && FluxPass.of(pc, PLACE, "de", NOW + 59_000) == null && pc.asks == 1, "a refusal rests");
        pc.url = "ws://api.eu.deepgram.com/v2/listen";
        check(FluxPass.of(pc, PLACE, "de", NOW + 60_000) == null && pc.asks == 2, "never without encryption");

        PlanHearing.forgetAll();
        pc = new Pc();
        pc.scheme = "Token";
        check("Authorization: Token pass-1\r\n".equals(FluxPass.of(pc, PLACE, "de", NOW).header()), "the key itself goes as Token");

        PlanHearing.forgetAll();
        Pc left = new Pc();
        left.meanwhile = () -> FluxPass.forget(PLACE);
        check(FluxPass.of(left, PLACE, "de", NOW) == null, "a pass that comes after the phone left is not used");
        left.meanwhile = () -> { };
        check("pass-2".equals(FluxPass.of(left, PLACE, "de", NOW).token), "and not held either");

        PlanHearing.forgetAll();
        Pc shut = new Pc();
        try (ServerSocket free = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) { shut.url = "wss://127.0.0.1:" + free.getLocalPort() + "/v2/listen"; }
        PlanHearing hearing = new PlanHearing(shut, null, () -> NOW);
        for (int i = 0; i < 2; i++) {
            try { hearing.line("de", null); check(false, "there is no line"); }
            catch (PlanHearing.Missed plan) { check(shut.asks == 1, "not let in: the plan's line at once, and Deepgram rests"); }
        }
        PlanHearing.forgetAll();
    }

    private static void proof() {
        byte[] seed = new byte[32];
        Arrays.fill(seed, (byte) 7);
        check("autark-live-login\ndev_phone\n1800000000000".equals(PlanHearing.proofText("live", "dev_phone", NOW)), "the signed text, as the PC's planProofText");
        Map<String, Object> live = PlanHearing.liveParams(seed, "dev_phone", NOW, "de");
        check("de".equals(live.get("language")) && Long.valueOf(NOW).equals(live.get("at")) && live.size() == 3, "language, at and proof");
        check(!live.get("proof").equals(PlanHearing.loginParams(seed, "dev_phone", NOW, "de", false).get("proof")), "a proof for the plan's login is none for this one");
    }

    /** A line of one connection: says Connected, tells words once a second of voice arrived, more after the piece's silence, then hangs up. */
    private static final class Flux implements AutoCloseable {
        final ServerSocket door = new ServerSocket(0, 1, InetAddress.getLoopbackAddress());
        final AtomicInteger bytes = new AtomicInteger(), texts = new AtomicInteger();
        volatile String asked = "";
        volatile boolean hangUp;

        Flux() throws IOException {
            Thread serves = new Thread(() -> { try (Socket line = door.accept()) { serve(line); } catch (Exception over) { /* the test's checks say what is missing */ } });
            serves.setDaemon(true);
            serves.start();
        }

        private void serve(Socket line) throws Exception {
            DataInputStream in = new DataInputStream(line.getInputStream());
            StringBuilder head = new StringBuilder();
            while (head.indexOf("\r\n\r\n") < 0) head.append((char) in.readUnsignedByte());
            asked = head.toString();
            String key = "";
            for (String each : asked.split("\r\n")) if (each.toLowerCase(java.util.Locale.ROOT).startsWith("sec-websocket-key:")) key = each.substring(18).trim();
            byte[] accept = MessageDigest.getInstance("SHA-1").digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII));
            OutputStream out = line.getOutputStream();
            out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + Crypto.b64urlStd(accept) + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            say(out, "{\"type\":\"Connected\"}");
            boolean told = false;
            while (true) {
                int kind = in.readUnsignedByte() & 15, length = in.readUnsignedByte() & 127;
                if (length == 126) length = in.readUnsignedShort(); else if (length == 127) length = (int) in.readLong();
                in.readFully(new byte[4 + length]);
                if (kind == 1) texts.incrementAndGet();
                if (kind == 2) bytes.addAndGet(length);
                if (!told && bytes.get() >= SECOND * 2 * 9 / 10) { told = true; say(out, turn(0, "Open@0.4 the@0.6 shop.@0.8")); }
                if (hangUp) return;
            }
        }

        private static void say(OutputStream out, String text) throws IOException {
            byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
            out.write(0x81);
            if (bytes.length < 126) out.write(bytes.length); else { out.write(126); out.write(bytes.length >> 8); out.write(bytes.length); }
            out.write(bytes);
            out.flush();
        }

        @Override public void close() throws IOException { door.close(); }
    }

    private static void line() throws Exception {
        List<String> live = Collections.synchronizedList(new ArrayList<>()), parts = Collections.synchronizedList(new ArrayList<>());
        AtomicInteger lost = new AtomicInteger();
        try (Flux flux = new Flux()) {
            MoonLine line = new MoonLine(listener -> {
                try { return new MoonLine.Open(WebSocketClient.connect("ws://127.0.0.1:" + flux.door.getLocalPort() + "/v2/listen", listener, "Authorization: Bearer pass-1\r\n"), lost::incrementAndGet); }
                catch (IOException failed) { throw new PlanHearing.Missed("not reached"); }
            });
            MoonEar ear = new MoonEar((block, count) -> block[0] != 0, (wav, before) -> "Open the shop.", new MoonEar.Words() {
                @Override public void live(String words) { live.add(words); }
                @Override public void part(String words, MoonEar.How how) { parts.add(words + " " + how.way); }
                @Override public void unheard() { parts.add("?"); }
            }, line, new MoonEar.Lags());
            ear.start();
            check(until(line::up), "Connected opens it");
            check(flux.asked.contains("Authorization: Bearer pass-1"), "with the pass");
            short[] voice = new short[SpokenAudio.samples(100)], quiet = new short[voice.length];
            Arrays.fill(voice, (short) 5000);
            for (int i = 0; i < 10; i++) { ear.sound(voice, voice.length); Thread.sleep(3); }
            check(until(() -> live.contains("Open the shop.")), "the words are there while the voice still speaks: " + live + ", " + flux.bytes + " bytes");
            for (int i = 0; i < 10; i++) { ear.sound(quiet, quiet.length); Thread.sleep(3); }
            check(until(() -> parts.size() == 1) && "Open the shop. line".equals(parts.get(0)), "the pause ends the sentence: " + parts);
            check(flux.texts.get() == 0 && lost.get() == 0, "sound only, as bytes, and the line stays open");
            flux.hangUp = true;
            for (int i = 0; i < 10; i++) { ear.sound(voice, voice.length); Thread.sleep(3); }
            check(until(() -> lost.get() == 1) && !line.up(), "a line that ends by itself lets Deepgram rest");
            ear.close();
        }

        AtomicInteger closed = new AtomicInteger();
        try (Flux flux = new Flux()) {
            MoonLine line = new MoonLine(listener -> {
                try { return new MoonLine.Open(WebSocketClient.connect("ws://127.0.0.1:" + flux.door.getLocalPort() + "/", listener, ""), closed::incrementAndGet); }
                catch (IOException failed) { throw new PlanHearing.Missed("not reached"); }
            });
            MoonEar ear = new MoonEar((block, count) -> block[0] != 0, (wav, before) -> "", new MoonEar.Words() {
                @Override public void live(String words) { }
                @Override public void part(String words, MoonEar.How how) { }
                @Override public void unheard() { }
            }, line, new MoonEar.Lags());
            ear.start();
            check(until(line::up), "it opens");
            ear.close();
            Thread.sleep(200);
            check(closed.get() == 0, "closed by the person, Deepgram does not rest");
        }
    }

    public static void main(String[] args) throws Exception {
        pieces();
        pass();
        proof();
        line();
        System.out.println("MoonFluxTest PASS (" + checks + " checks)");
    }
}
