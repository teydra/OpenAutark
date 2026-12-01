// Owns: the Android offline vault message protocol and its ordered worker (never blocks the app's main thread).
// Never: chooses a company based on the payload or delivers to a different page than the caller.
package com.teydralab.autark.android;

import android.content.Context;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

final class OfflinePort {
    private OfflinePort() {}

    private static final ExecutorService OFFLINE = Executors.newSingleThreadExecutor((job) -> {
        Thread worker = new Thread(job, "autark-offline");
        worker.setDaemon(true);
        return worker;
    });

    /** FCMX0UP4 C: company `company`'s encrypted copy and key go (Forget, a new pairing) – queued behind every earlier step. */
    static void clear(Context context, String company) {
        if (company == null) return;
        Context app = context.getApplicationContext();
        OfflineVault.oweClear(app, company);
        OFFLINE.execute(() -> OfflineVault.clear(app, company));
    }

    /** FCMX0UP4 V4/V6: at every start – without a screen lock every copy goes, else expired chats leave the phone. */
    static void sweep(Context context) {
        Context app = context.getApplicationContext();
        OFFLINE.execute(() -> OfflineVault.sweepAll(app));
    }

    static void receive(Context app, String company, String type, String data, Consumer<Map<String, Object>> reply) {
        Map<String, Object> in;
        try { in = Json.object(data); } catch (RuntimeException broken) { return; }
        if (company == null || in == null) return;
        switch (type) {
            case "offline": {
                boolean set = in.get("on") instanceof Boolean;
                boolean on = Boolean.TRUE.equals(in.get("on"));
                OFFLINE.execute(() -> {
                    if (set) OfflineVault.set(app, company, on && OfflineVault.secure(app));
                    reply.accept(Json.map("t", "offline", "on", OfflineVault.on(app, company), "secure", OfflineVault.secure(app)));
                });
                break;
            }
            case "offline.put": {
                String account = Json.str(in, "account");
                List<?> chats = in.get("chats") instanceof List ? (List<?>) in.get("chats") : null;
                List<?> keep = in.get("keep") instanceof List ? (List<?>) in.get("keep") : null;
                if (account != null && chats != null && keep != null) OFFLINE.execute(() -> OfflineVault.put(app, company, account, chats, keep));
                break;
            }
            case "offline.get": {
                String account = Json.str(in, "account");
                if (account == null) break;
                long request = Json.num(in, "request", 0);
                OFFLINE.execute(() -> reply.accept(Json.map("t", "offline.copy", "request", (double) request,
                        "chats", new ArrayList<Object>(OfflineVault.get(app, company, account)))));
                break;
            }
            default: { // offline.drop
                String chat = Json.str(in, "chat");
                boolean reset = in.containsKey("reason");
                OFFLINE.execute(() -> {
                    boolean ok = false;
                    try {
                        if (chat != null) ok = OfflineVault.dropChat(app, company, chat);
                        else if (reset) ok = OfflineVault.clear(app, company);
                        else ok = OfflineVault.drop(app, company);
                    } catch (RuntimeException error) {
                        android.util.Log.w("AutarkOffline", "offline deletion failed", error);
                    }
                    long request = Json.num(in, "request", 0);
                    if (request > 0) reply.accept(Json.map("t", "offline.dropped", "request", (double) request, "ok", ok));
                });
            }
        }
    }

}
