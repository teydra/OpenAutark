package com.teydralab.autark.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.TrafficStats;
import android.os.Process;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.WebView;
import com.teydralab.autark.android.phonepc.PhonePc;
import com.teydralab.autark.android.phoneuse.DotCall;
import com.teydralab.autark.android.phoneuse.UseLink;
import com.teydralab.autark.android.phoneuse.UseService;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.io.File;
import java.io.IOException;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * What the emulator tests of the phone's own switch for agents (tools/phonepc/emulator-phone.mjs) cannot do by tapping (build type phonepc; no
 * store and no website carries it): pair with a company behind another meeting server than Autark's, point the phone's runtime to
 * that server too, open the page to the test, hand out the code it shows (the
 * test types it on the PC: `code` answers the 4 or 8 digits without a space, or "none"), say how much the app received, agree to the notice about phone use, press Call and End in
 * the bubble's panel (Android's own reader of the screen ends the app's phone use, and the bubble with it), and – where Android's WebView is
 * too old for Autark's page – flip the switch.
 * One broadcast per step, `do` names it and `no` numbers it; what came of it is a line in logcat under TAG with that number.
 * Never: is reachable for another app (not exported: root's `am` alone), or says a code without being asked for it.
 */
public final class TestPhoneReceiver extends BroadcastReceiver {
    private static final String TAG = "TestPhone";
    /** The code of the pairing that waits; null: none is shown. */
    private static volatile String shown;

    @Override public void onReceive(Context context, Intent intent) {
        Context app = context.getApplicationContext();
        SharedPreferences pairing = app.getSharedPreferences("pairing", Context.MODE_PRIVATE);
        Companies companies = CompanyLink.companies(app, pairing);
        String code = intent.getStringExtra("code"), relay = intent.getStringExtra("relay"), no = String.valueOf(intent.getIntExtra("no", 0));
        switch (String.valueOf(intent.getStringExtra("do"))) {
            case "pair": new Thread(() -> pair(app, companies, relay, code, no), "test-pair").start(); return;
            case "code": { String now = shown; said(no, now == null ? "none" : now); return; }
            case "relay": said(no, relay(app, relay)); return;
            case "devtools": WebView.setWebContentsDebuggingEnabled(true); said(no, "on"); return;
            case "on": PhonePc.on(app, companies.currentId(), companies.current().deviceId, code); said(no, "asked"); return;
            case "off": PhonePc.off(app, companies.currentId()); said(no, "asked"); return;
            case "remove": PhonePc.remove(app, companies.currentId()); said(no, "asked"); return;
            case "state": said(no, Json.write(PhonePc.state(app, companies.currentId()))); return;
            case "agents": said(no, Json.write(AgentsHere.state(app))); return;
            case "received": said(no, String.valueOf(TrafficStats.getUidRxBytes(Process.myUid()))); return;
            case "agree": // as UseConsent stores it; any later version of the notice counts too (ConsentRule)
                app.getSharedPreferences("phone-use-disclosure", Context.MODE_PRIVATE).edit().putInt("disclosureAgreed", Integer.MAX_VALUE).apply();
                said(no, "agreed"); return;
            case "moon-line": said(no, moonLine()); return;
            case "moon-jobs": said(no, moonJobs()); return;
            case "bubble-call": said(no, bubbleCall()); return;
            case "bubble-early": early(no); return;
            case "bubble-end": said(no, bubbleEnd()); return;
            default: said(no, "failed: unknown");
        }
    }

    /** The visible phone-use pill and the centre of its ✕. Android's screen reader would close the pill. */
    private static String moonLine() {
        try {
            UseService service = UseService.current();
            Object pill = service == null ? null : own(service, "bubble").get(service);
            if (pill == null) return "hidden";
            android.widget.TextView line = (android.widget.TextView) own(pill, "line").get(pill);
            android.view.View end = (android.view.View) own(pill, "close").get(pill);
            if (line == null || !line.isShown() || end == null || !end.isShown()) return "hidden";
            int[] at = new int[2];
            end.getLocationOnScreen(at);
            return (at[0] + end.getWidth() / 2) + " " + (at[1] + end.getHeight() / 2) + " " + line.getText();
        } catch (ReflectiveOperationException error) { return "failed: " + error; }
    }

    /** The Moonwalk jobs as each runtime told the app last (MoonWay): `here` the one inside this phone, `pc` the linked PC. Only reads. */
    private static String moonJobs() {
        try {
            UseLink link = UseLink.linked();
            if (link == null) return "failed: no link";
            Object way = own(link, "moon").get(link);
            synchronized (way) {
                Object here = own(way, "phone").get(way), pc = own(way, "pc").get(way);
                return Json.write(Json.map("here", own(here, "jobs").get(here), "pc", own(pc, "jobs").get(pc)));
            }
        } catch (ReflectiveOperationException error) { return "failed: " + error; }
    }

    /** The panel opened and its Call pressed, for the chat the bubble stands for; that chat's id. Without a chat or a bubble yet nothing is pressed. */
    private static String bubbleCall() {
        try {
            Object bubble = bubble();
            if (bubble == null) return "no bubble";
            press(bubble, "open"); // the panel looks up its chat as it opens; an open one stays
            Object chat = own(bubble, "headId").get(bubble);
            if (chat == null) return "no chat";
            own(bubble, "autoOnce").setBoolean(bubble, true); // no question about Auto first
            press(bubble, "call");
            return "calls " + chat;
        } catch (ReflectiveOperationException error) { return "failed: " + error; }
    }

    /** Time the two real button handlers on the phone, not two adb round trips. Only a pending End counts. */
    private static void early(String no) {
        String call = bubbleCall();
        if (!call.startsWith("calls ")) { said(no, call); return; }
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
            try {
                DotCall dot = DotCall.PHONE;
                long ms = android.os.SystemClock.elapsedRealtime() - own(dot, "askedAt").getLong(dot);
                boolean pending = own(dot, "asked").getBoolean(dot) && !own(dot, "pageCall").getBoolean(dot);
                String end = bubbleEnd();
                if (pending && end.equals("ended") && own(dot, "unwanted").getBoolean(dot)) said(no, call + " pending " + ms);
                else said(no, "failed: not a pending End at " + ms + " ms: " + end);
            } catch (ReflectiveOperationException error) { said(no, "failed: " + error); }
        }, 1000);
    }

    /** The bubble's Call pressed while its call runs: End. */
    private static String bubbleEnd() {
        try {
            Object bubble = bubble();
            if (bubble == null) return "no bubble";
            press(bubble, "endCall");
            return "ended";
        } catch (ReflectiveOperationException error) { return "failed: " + error; }
    }

    /** null: no phone use, or no bubble yet. */
    private static Object bubble() throws ReflectiveOperationException {
        UseService service = UseService.current();
        if (service == null) return null;
        Method todo = UseService.class.getDeclaredMethod("todo");
        todo.setAccessible(true);
        return todo.invoke(service);
    }

    private static Field own(Object bubble, String name) throws NoSuchFieldException { Field field = bubble.getClass().getDeclaredField(name); field.setAccessible(true); return field; }
    private static void press(Object bubble, String name) throws ReflectiveOperationException { Method method = bubble.getClass().getDeclaredMethod(name); method.setAccessible(true); method.invoke(bubble); }

    /** As PairRun does it; MainActivity opens the company at its next start. */
    private static void pair(Context app, Companies companies, String relay, String code, String no) {
        shown = null;
        PhoneConnection.Pairing running = new PhoneConnection.Pairing();
        running.clock = SystemClock::elapsedRealtime;
        try {
            PhoneConnection.Paired paired = PhoneConnection.pair(relay, ConnectionAddress.code(code), "Test phone", running, (digits, pcName, joining) -> { shown = digits; said(no, "waits"); });
            shown = null;
            companies.setCurrent(companies.add(paired));
            // the test ends the app next: an empty commit waits until what `add` wrote is on the disk
            boolean kept = app.getSharedPreferences("companies", Context.MODE_PRIVATE).edit().commit();
            said(no, kept ? "paired" : "failed: not on the disk");
        } catch (IOException | RuntimeException error) { shown = null; said(no, "failed: " + error); }
    }

    // SharedPreferences keeps only a weak reference. Both switch paths (WebMessagePort and this receiver)
    // run on the main thread: the listener runs in PhonePc.reserve's first host commit, before HostedPc starts.
    private static SharedPreferences.OnSharedPreferenceChangeListener installRelay;

    /** Fresh emulator only. Creating phonepc/ before the switch would mark host zero as an existing
     * installation and send the new runtime to phonepc-1/, away from its test meeting server. */
    private static String relay(Context app, String relay) {
        SharedPreferences first = app.getSharedPreferences("phonePc", Context.MODE_PRIVATE);
        File host = new File(app.getNoBackupFilesDir(), "phonepc");
        if (host.exists() || !first.getAll().isEmpty() || installRelay != null) return "failed: expected a fresh first host";
        installRelay = (prefs, key) -> {
            if (!"company".equals(key)) return;
            prefs.unregisterOnSharedPreferenceChangeListener(installRelay);
            installRelay = null;
            File data = new File(host, "home/.autark");
            try {
                Files.createDirectories(data.toPath());
                Files.write(new File(data, "settings.json").toPath(), Json.write(Json.map("devices", Json.map("relay", relay))).getBytes(StandardCharsets.UTF_8),
                    java.nio.file.StandardOpenOption.CREATE_NEW);
            } catch (IOException error) { throw new IllegalStateException("Cannot configure the test meeting server", error); }
        };
        first.registerOnSharedPreferenceChangeListener(installRelay);
        return "armed";
    }

    /** Twice: Android drops a line of the log when it is busy, and the test would wait for it in vain (25.12.2026: End was pressed and the call over, its answer in no log). */
    private static void said(String no, String text) {
        Log.i(TAG, no + " " + text);
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> Log.i(TAG, no + " " + text), 1500);
    }
}
