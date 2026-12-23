// THROWAWAY (branch ci/hey-autark-app-*, never merged): stands in for the PC in the emulator proof of "Hey Autark" on a locked phone.
// Every UseLink.call goes over one plain socket to the runner's test server (probe/server.mjs) as JSON lines; the server's
// commands (lock switch, close the app's window) come back on it. No pairing, no company, no account.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import com.teydralab.autark.android.relay.Json;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

public final class TestLink {
    private static final ConcurrentHashMap<String, UseLink.Answer> WAITING = new ConcurrentHashMap<>();
    private static final AtomicInteger IDS = new AtomicInteger();
    private static final ExecutorService WRITER = Executors.newSingleThreadExecutor();
    private static volatile Socket socket;
    private static volatile boolean begun;
    private static Runnable finish;
    private static java.lang.ref.WeakReference<android.app.Activity> page = new java.lang.ref.WeakReference<>(null);
    /** The probe's: without WakeLine.again, as the app was before. */
    static volatile boolean still;

    private TestLink() { }

    /** `finish` closes the app's window, as Android may do with one out of sight. */
    public static synchronized void begin(Context context, Runnable finish) {
        TestLink.finish = finish;
        if (context instanceof android.app.Activity) page = new java.lang.ref.WeakReference<>((android.app.Activity) context);
        if (begun) return;
        begun = true;
        Context app = context.getApplicationContext();
        UseConsent.agree(app);
        app.getSharedPreferences("todo_button", Context.MODE_PRIVATE).edit().putBoolean("hotword", true).putBoolean("hotword_locked", true).apply();
        join(app);
        UseLink.stand(app);
        Hotword.follow(app);
    }

    private static boolean joined;

    /** The socket to the probe, once per process: begin (the screen) or the app's own link without a screen (MainActivity.linkBehind). */
    static synchronized void join(Context context) {
        if (joined) return;
        joined = true;
        Context app = context.getApplicationContext();
        android.util.Log.i("heytest", "joins, screen " + begun);
        Thread thread = new Thread(() -> run(app), "test-link");
        thread.setDaemon(true);
        thread.start();
    }

    static boolean up() { Socket now = socket; return now != null && now.isConnected() && !now.isClosed(); }

    static void call(String method, Map<String, Object> params, UseLink.Answer answer) {
        String id = "t" + IDS.incrementAndGet();
        WAITING.put(id, answer);
        write(Json.write(Json.map("id", id, "method", method, "params", params)), () -> {
            if (WAITING.remove(id) != null) answer.error(UseLink.UNLINKED);
        });
    }

    /** What was logged before the socket stood, sent when it does (the writer's thread only). */
    private static final java.util.ArrayDeque<String> LATE = new java.util.ArrayDeque<>();

    public static void log(String line) {
        android.util.Log.i("heytest", line);
        write(Json.write(Json.map("log", line)), () -> { if (LATE.size() < 80) LATE.add(line); });
    }

    private static void write(String line, Runnable failed) {
        WRITER.execute(() -> {
            try {
                Socket now = socket;
                if (now == null) throw new java.io.IOException("no server");
                OutputStream out = now.getOutputStream();
                out.write((line + "\n").getBytes(StandardCharsets.UTF_8));
                out.flush();
            } catch (java.io.IOException gone) { failed.run(); }
        });
    }

    private static void run(Context app) {
        Handler main = new Handler(Looper.getMainLooper());
        while (true) {
            try (Socket mine = new Socket()) {
                mine.connect(new InetSocketAddress("10.0.2.2", 8123), 5000);
                mine.setKeepAlive(true);
                BufferedReader in = new BufferedReader(new InputStreamReader(mine.getInputStream(), StandardCharsets.UTF_8));
                if (in.readLine() == null) throw new java.io.IOException("the PC is away");
                socket = mine;
                WRITER.execute(() -> { for (String line; (line = LATE.poll()) != null; ) { String one = Json.write(Json.map("log", line)); write(one, () -> { }); } });
                main.post(UseLink::testChanged);
                log("linked");
                for (String line; (line = in.readLine()) != null; ) {
                    try { heard(app, main, line); }
                    catch (Exception bad) { android.util.Log.w("heytest", "line not taken", bad); }
                }
            } catch (java.io.IOException gone) { android.util.Log.w("heytest", "link: " + gone.getMessage()); }
            socket = null;
            for (String id : WAITING.keySet()) { UseLink.Answer one = WAITING.remove(id); if (one != null) one.error(UseLink.UNLINKED); }
            try { Thread.sleep(1000); } catch (InterruptedException stop) { return; }
        }
    }

    @SuppressWarnings("unchecked")
    private static void heard(Context app, Handler main, String line) throws Exception {
        Object read = Json.parse(line);
        if (!(read instanceof Map)) return;
        Map<String, Object> said = (Map<String, Object>) read;
        Object cmd = said.get("cmd");
        if ("locked".equals(cmd)) { main.post(() -> { Hotword.setLocked(app, Boolean.TRUE.equals(said.get("on"))); log("locked switch " + said.get("on")); }); return; }
        if ("hotword".equals(cmd)) { main.post(() -> { app.getSharedPreferences("todo_button", Context.MODE_PRIVATE).edit().putBoolean("hotword", Boolean.TRUE.equals(said.get("on"))).putBoolean("hotword_locked", Boolean.TRUE.equals(said.get("on"))).apply(); Hotword.follow(app); log("main switch " + said.get("on")); }); return; }
        if ("page".equals(cmd)) { main.post(() -> { android.app.Activity here = page.get(); log("page switch " + said.get("on") + ", page there " + (here != null)); if (here != null) Hotword.set(here, Boolean.TRUE.equals(said.get("on"))); }); return; }
        if ("bubble".equals(cmd)) { main.post(() -> { UseService.testBubble(Boolean.TRUE.equals(said.get("on"))); log("bubble " + said.get("on")); }); return; }
        if ("fold".equals(cmd)) { main.post(UseService::testFold); return; }
        if ("line".equals(cmd)) { main.post(() -> { still = !Boolean.TRUE.equals(said.get("again")); WakeLine.show(app, String.valueOf(said.get("text"))); log("line shown"); }); return; }
        if ("drop".equals(cmd)) { main.post(() -> app.getSystemService(android.app.NotificationManager.class).cancel(4113)); return; }
        if ("finish".equals(cmd)) { main.post(() -> { if (finish != null) finish.run(); log("app window closed"); }); return; }
        UseLink.Answer answer = WAITING.remove(String.valueOf(said.get("id")));
        if (answer == null) return;
        if (said.containsKey("error")) answer.error(String.valueOf(said.get("error")), "test");
        else answer.result(said.get("result"));
    }
}
