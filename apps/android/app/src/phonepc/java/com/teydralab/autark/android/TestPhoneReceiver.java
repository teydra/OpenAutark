package com.teydralab.autark.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.TrafficStats;
import android.os.Process;
import android.util.Log;
import android.webkit.WebView;
import com.teydralab.autark.android.phonepc.PhonePc;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * What the emulator tests of the phone's own switch for agents (tools/phonepc/emulator-phone.mjs) cannot do by tapping (build type phonepc; no
 * store and no website carries it): pair with a company behind another meeting server than Autark's, point the phone's runtime to
 * that server too, open the page to the test, say how much the app received, agree to the notice about phone use, and – where
 * Android's WebView is too old for Autark's page – flip the switch.
 * One broadcast per step, `do` names it and `no` numbers it; what came of it is a line in logcat under TAG with that number.
 * Never: is reachable for another app (not exported: root's `am` alone), or writes a code to the log.
 */
public final class TestPhoneReceiver extends BroadcastReceiver {
    private static final String TAG = "TestPhone";

    @Override public void onReceive(Context context, Intent intent) {
        Context app = context.getApplicationContext();
        SharedPreferences pairing = app.getSharedPreferences("pairing", Context.MODE_PRIVATE);
        Companies companies = CompanyLink.companies(app, pairing);
        String code = intent.getStringExtra("code"), relay = intent.getStringExtra("relay"), no = String.valueOf(intent.getIntExtra("no", 0));
        switch (String.valueOf(intent.getStringExtra("do"))) {
            case "pair": new Thread(() -> pair(app, companies, relay, code, no), "test-pair").start(); return;
            case "relay": said(no, relay(app, relay)); return;
            case "devtools": WebView.setWebContentsDebuggingEnabled(true); said(no, "on"); return;
            case "on": PhonePc.on(app, companies.currentId(), companies.current().deviceId, code); said(no, "asked"); return;
            case "off": PhonePc.off(app); said(no, "asked"); return;
            case "remove": PhonePc.remove(app); said(no, "asked"); return;
            case "state": said(no, Json.write(PhonePc.state(app, companies.currentId()))); return;
            case "agents": said(no, Json.write(AgentsHere.state(app))); return;
            case "hear": new Thread(() -> said(no, com.teydralab.autark.android.phoneuse.TestLogin.hear()), "test-hear").start(); return;
            case "login": { String place = intent.getStringExtra("place"); new Thread(() -> said(no, com.teydralab.autark.android.phoneuse.TestLogin.known(app, place)), "test-login").start(); return; }
            case "received":said(no, String.valueOf(TrafficStats.getUidRxBytes(Process.myUid()))); return;
            case "agree": // as UseConsent stores it; any later version of the notice counts too (ConsentRule)
                app.getSharedPreferences("phone-use-disclosure", Context.MODE_PRIVATE).edit().putInt("disclosureAgreed", Integer.MAX_VALUE).apply();
                said(no, "agreed"); return;
            default: said(no, "failed: unknown");
        }
    }

    /** As PairRun does it; MainActivity opens the company at its next start. */
    private static void pair(Context app, Companies companies, String relay, String code, String no) {
        try {
            PhoneConnection.Paired paired = PhoneConnection.pair(relay, code, "Test phone", new PhoneConnection.Pairing(), (digits, pcName, joining) -> said(no, "waits"));
            companies.setCurrent(companies.add(paired));
            // the test ends the app next: an empty commit waits until what `add` wrote is on the disk
            boolean kept = app.getSharedPreferences("companies", Context.MODE_PRIVATE).edit().commit();
            said(no, kept ? "paired" : "failed: not on the disk");
        } catch (IOException | RuntimeException error) { said(no, "failed: " + error); }
    }

    /** settings.json of the phone's runtime before its first start; it adds the rest itself. */
    private static String relay(Context app, String relay) {
        File data = new File(app.getNoBackupFilesDir(), "phonepc/home/.autark");
        try {
            Files.createDirectories(data.toPath());
            Files.write(new File(data, "settings.json").toPath(), Json.write(Json.map("devices", Json.map("relay", relay))).getBytes(StandardCharsets.UTF_8));
            return "written";
        } catch (IOException error) { return "failed: " + error; }
    }

    private static void said(String no, String text) { Log.i(TAG, no + " " + text); }
}
