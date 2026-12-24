// THROWAWAY (branch ci/nap-proof-*, never merged): stands in for the PC in the emulator proof of the nap. While the runner's
// small server (probe/nap.py) listens, the app's one link counts as standing and its calls go over this plain socket as JSON
// lines; when the server is gone the PC is away. No pairing, no company, no account.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

final class TestLink {
    private static final ConcurrentHashMap<String, UseLink.Answer> WAITING = new ConcurrentHashMap<>();
    private static final AtomicInteger IDS = new AtomicInteger();
    private static final ExecutorService WRITER = Executors.newSingleThreadExecutor();
    private static volatile Socket socket;
    private static boolean begun;

    private TestLink() { }

    static synchronized void begin(Runnable changed) {
        if (begun) return;
        begun = true;
        Thread thread = new Thread(() -> run(changed), "test-link");
        thread.setDaemon(true);
        thread.start();
    }

    static boolean up() { return socket != null; }

    static void call(String method, Map<String, Object> params, UseLink.Answer answer) {
        String id = "t" + IDS.incrementAndGet();
        WAITING.put(id, answer);
        String line = Json.write(Json.map("id", id, "method", method, "params", params)) + "\n";
        WRITER.execute(() -> {
            try {
                Socket now = socket;
                if (now == null) throw new java.io.IOException("no server");
                now.getOutputStream().write(line.getBytes(StandardCharsets.UTF_8));
                now.getOutputStream().flush();
            } catch (java.io.IOException gone) {
                if (WAITING.remove(id) != null) answer.error(UseLink.UNLINKED);
            }
        });
    }

    private static void run(Runnable changed) {
        while (true) {
            boolean stood = false;
            try (Socket mine = new Socket()) {
                mine.connect(new InetSocketAddress("10.0.2.2", 8123), 5000);
                BufferedReader in = new BufferedReader(new InputStreamReader(mine.getInputStream(), StandardCharsets.UTF_8));
                if (in.readLine() == null) throw new java.io.IOException("the PC is away"); // the emulator's network may connect to nobody
                socket = mine; stood = true;
                android.util.Log.i("autark", "TestLink: the PC is there");
                changed.run();
                for (String line; (line = in.readLine()) != null; ) heard(line);
            } catch (java.io.IOException gone) { /* the PC is away */ }
            socket = null;
            for (String id : WAITING.keySet()) { UseLink.Answer one = WAITING.remove(id); if (one != null) one.error(UseLink.UNLINKED); }
            if (stood) { android.util.Log.i("autark", "TestLink: the PC is away"); changed.run(); }
            try { Thread.sleep(1000); } catch (InterruptedException stop) { return; }
        }
    }

    private static void heard(String line) {
        try {
            Map<?, ?> said = (Map<?, ?>) Json.parse(line);
            if (said.get("step") instanceof Map) { // the PC's side calls: an agent's step on this phone
                @SuppressWarnings("unchecked") Map<String, Object> step = (Map<String, Object>) said.get("step");
                UseLink.testStep(step);
                return;
            }
            UseLink.Answer answer = WAITING.remove(String.valueOf(said.get("id")));
            if (answer == null) return;
            if (said.get("error") != null) answer.error(String.valueOf(said.get("error")));
            else answer.result(said.get("result"));
        } catch (Exception bad) { android.util.Log.w("autark", "TestLink: line not taken", bad); }
    }
}
