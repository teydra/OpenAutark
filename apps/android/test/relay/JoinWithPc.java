// The phone in with-pc-company.mjs (29.12.2026): the app's own PairLanes with a code somebody typed, scanned or pasted, over small
// relays in this process and, where a scene has one, a stand-in for our server that hands each request to the PC's real handler.
// One command a line on stdin, one answer a line on stdout. Several phones, each on the same relays.
// Owns: what a person would do on the phone, and what stood on its screen. Never: a check; that is the driver's.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.relay.find.JoinAir;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

public final class JoinWithPc {
    /** Nobody listens there: our server is gone for good. */
    private static final String NO_SERVER = "ws://127.0.0.1:9/relay";
    private static final Map<String, Phone> PHONES = new ConcurrentHashMap<>();
    private static JoinAir air;
    private static FakeWs server;

    private JoinWithPc() {}

    public static void main(String[] args) throws Exception {
        PrintStream out = new PrintStream(System.out, true, "UTF-8");
        air = new JoinAir();
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = in.readLine()) != null;) {
            Map<String, Object> ask = Json.object(line);
            Map<String, Object> answer = Json.map();
            try { answer.putAll(does(ask)); } catch (Exception | AssertionError broken) { answer.put("broken", String.valueOf(broken)); }
            answer.put("n", ask.get("n"));
            out.println(Json.write(answer));
        }
        System.exit(0); // the driver is gone
    }

    private static Map<String, Object> does(Map<String, Object> ask) throws Exception {
        String name = Json.str(ask, "phone");
        switch (Json.str(ask, "do")) {
            case "hosts": return Json.map("hosts", air.hosts());
            // Our server: `at` is where the PC's handler takes a request; the entry follows once the PC signed the box key.
            case "server": {
                if (server != null) server.close();
                server = new FakeWs(FakeWs.Mode.RELAY_ANSWERS);
                String at = Json.str(ask, "at");
                server.device = body -> {
                    try { return post(at, body); } catch (IOException gone) { return null; }
                };
                return Json.map("box", Crypto.b64url(server.box[1]));
            }
            case "found": server.foundEntries = Json.str(ask, "entries"); return Json.map();
            case "join": PHONES.put(name, new Phone(Json.str(ask, "code"), Boolean.TRUE.equals(ask.get("server")) ? server.url() : NO_SERVER)); return Json.map();
            case "state": return PHONES.get(name).state();
            case "stored": PHONES.get(name).pairing.stored(Boolean.TRUE.equals(ask.get("yes"))); return Json.map();
            case "cancel": PHONES.get(name).pairing.cancel(); return Json.map();
            default: throw new AssertionError(ask.get("do"));
        }
    }

    private static Map<String, Object> post(String at, Map<String, Object> body) throws IOException {
        HttpURLConnection http = (HttpURLConnection) new URL(at).openConnection();
        http.setDoOutput(true);
        http.setReadTimeout(60_000);
        http.getOutputStream().write(Crypto.utf8(Json.write(body)));
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        try (InputStream in = http.getInputStream()) {
            byte[] part = new byte[8192];
            for (int n; (n = in.read(part)) > 0;) all.write(part, 0, n);
        }
        return Json.object(new String(all.toByteArray(), StandardCharsets.UTF_8));
    }

    private static final class Phone {
        final PhoneConnection.Pairing pairing = new PhoneConnection.Pairing();
        final List<Object> shown = new CopyOnWriteArrayList<>();
        final PairLanes lanes;
        volatile boolean asked;
        volatile PhoneConnection.Paired paired;
        volatile String why;

        Phone(String code, String relay) {
            pairing.whoJoins = () -> { asked = true; pairing.choose("Isa", true); };
            lanes = new PairLanes(relay, PairTarget.of(code), "Pixel 8", pairing, new PhoneConnection.Codes() {
                @Override public void code(String digits, String pcName, String joining) { shown.add("code " + digits); }
                @Override public void type(String digits, String pcName, String joining) { shown.add("type " + digits); }
                @Override public void check(CodeCheck of) { shown.add("check"); }
                @Override public void digits(String four) { shown.add("digits " + four); }
                @Override public void older(String eight) { shown.add("older " + eight); }
                @Override public void right(boolean scanned) { shown.add("right " + scanned); }
            }, PairLanes.door(air.pairing));
            Thread thread = new Thread(() -> {
                try { paired = lanes.run(); } catch (IOException | RuntimeException failed) { why = String.valueOf(failed.getMessage()); }
            }, "join-with-pc");
            thread.setDaemon(true);
            thread.start();
        }

        Map<String, Object> state() {
            Map<String, Object> out = Json.map("shown", new ArrayList<>(shown), "asked", asked, "key", Crypto.b64url(Crypto.ed25519Public(lanes.seed)));
            if (why != null) out.put("why", why);
            if (paired != null) {
                out.put("paired", Json.map("deviceId", paired.deviceId, "company", paired.company.companyPub, "answered", paired.answered,
                        "sameKey", paired.seed.equals(Crypto.b64url(lanes.seed)), "pcs", paired.pcs.size()));
            }
            return out;
        }
    }
}
