// Shared clipboard (30.12.2026), the phone's side; the PC's is apps/desktop/src/runtime/clipboard/. What another device of this
// person copied goes into the phone's own clipboard. Android lets no app read the clipboard from behind, so nothing here watches
// it: from the phone, text leaves only by the "Autark" entry beside Cut/Copy/Select all (SendActivity).
// Owns: the switch, what is taken and what is sent. Never: a list of copies, a text in a log.
package com.teydralab.autark.android.clipboard;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.widget.Toast;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

import com.teydralab.autark.android.KeepAlive;
import com.teydralab.autark.android.person.Start;
import com.teydralab.autark.android.relay.Json;

public final class SharedClipboard {
    /** Longer texts stay where they are, as on the PC. */
    private static final int MOST = 64 * 1024;
    /** How long a phone that was asleep may take to find its other devices. */
    private static final long WAIT_MS = 8_000, STEP_MS = 300;

    private SharedClipboard() {}

    private static SharedPreferences saved(Context context) { return context.getSharedPreferences("clipboard", Context.MODE_PRIVATE); }

    public static boolean on(Context context) { return saved(context).getBoolean("on", true); }

    /** Off also takes "Autark" out of the menu of marked text. */
    public static void set(Context context, boolean on) {
        saved(context).edit().putBoolean("on", on).apply();
        context.getPackageManager().setComponentEnabledSetting(new ComponentName(context, SendActivity.class),
            on ? PackageManager.COMPONENT_ENABLED_STATE_DEFAULT : PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
    }

    private static boolean fits(String text) { return !text.isEmpty() && text.getBytes(StandardCharsets.UTF_8).length <= MOST; }

    /** Another device of this person says what it copied; on My ID's thread. */
    public static void receive(Context app, Object body) {
        if (!(body instanceof Map<?, ?> said) || !"text".equals(said.get("type")) || !(said.get("data") instanceof String text) || !fits(text)) return;
        new Handler(Looper.getMainLooper()).post(() -> {
            ClipboardManager board = app.getSystemService(ClipboardManager.class);
            if (board == null || !on(app)) return;
            try { board.setPrimaryClip(ClipData.newPlainText("Autark", text)); }
            catch (RuntimeException refused) { Log.w("Autark", "clipboard: refused: " + refused.getClass().getName()); }
        });
    }

    /** The person pressed "Autark" on marked text. `done` runs on the main thread, once the text left or nobody could be found. */
    static void send(Context app, String text, Runnable done) {
        Handler main = new Handler(Looper.getMainLooper());
        AtomicBoolean over = new AtomicBoolean();
        Consumer say = words -> { Toast.makeText(app, words, Toast.LENGTH_SHORT).show(); done.run(); };
        if (!fits(text)) { say.accept("Too long to share"); return; }
        Object body = Json.map("id", UUID.randomUUID().toString(), "type", "text", "data", text);
        long until = SystemClock.elapsedRealtime() + WAIT_MS;
        Start.wake();
        new Runnable() {
            @Override public void run() {
                if (over.get()) return;
                if (SystemClock.elapsedRealtime() >= until) { if (over.compareAndSet(false, true)) say.accept("No other device is connected"); return; }
                boolean runs = Start.with(myId -> {
                    if (!over.get() && myId.clip(body) > 0 && over.compareAndSet(false, true)) main.post(() -> say.accept("Copied to your other devices"));
                });
                if (!runs) KeepAlive.start(app); // My ID runs for as long as that service does
                main.postDelayed(this, STEP_MS);
            }
        }.run();
    }

    private interface Consumer { void accept(String words); }
}
