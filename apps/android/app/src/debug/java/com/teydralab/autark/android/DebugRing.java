// Owns: a test hook for an agent's ring in the DEBUG build only (calls rebuild P3, 07.12.2026): an emulator has no paired PC, so
// `adb shell am broadcast -a com.teydralab.autark.android.DEBUG_RING -n <package>/com.teydralab.autark.android.DebugRing --es alert display …`
// feeds a fake 'notify' event of kind 'call' into the same code path the PC's event takes (AppNotices.event → CallNotice.show).
// Extras (all optional): id (default dbg1), ms (the ring lasts this long from now, default 45000; 0 = the time-up event, the notice goes),
// alert ('sound' | 'display'; absent = absent in the event, like an older PC), title (Konrad · Autark), why, with (comma list), conv (chat id,
// default ch_demo), devices (a JSON array text as the PC's `devices`), volume (0–100) and vibrate (true|false) as the agent chose them in call.ring.
// The same from a link (phones without adb for agents): DebugRingLink, http://ring-test.invalid/ring?alert=sound&volume=30&vibrate=false&ms=20000&id=x. Never: exists in a release build, or reaches a PC.
package com.teydralab.autark.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Map;

public final class DebugRing extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        long ms = intent.getLongExtra("ms", 45_000);
        Map<String, Object> call = Json.map("id", orElse(intent.getStringExtra("id"), "dbg1"), "until", (double) (ms == 0 ? 0 : System.currentTimeMillis() + ms));
        if (intent.hasExtra("alert")) call.put("alert", intent.getStringExtra("alert"));
        if (intent.hasExtra("volume")) call.put("volume", Double.parseDouble(intent.getStringExtra("volume"))); // --es volume 40
        if (intent.hasExtra("vibrate")) call.put("vibrate", Boolean.parseBoolean(intent.getStringExtra("vibrate"))); // --es vibrate false
        String with = intent.getStringExtra("with");
        if (with != null) { ArrayList<Object> names = new ArrayList<>(); for (String name : with.split(",")) names.add(name.trim()); call.put("with", names); }
        String devices = intent.getStringExtra("devices");
        if (devices != null) call.put("devices", Json.parse(devices));
        Map<String, Object> data = Json.map("kind", "call", "title", orElse(intent.getStringExtra("title"), "Konrad · Autark"),
                "body", orElse(intent.getStringExtra("why"), "Your build is green – a minute?"),
                "conversationId", orElse(intent.getStringExtra("conv"), "ch_demo"), "call", call);
        AppNotices.event(context, null, data); // the company on screen
    }

    private static String orElse(String value, String fallback) { return value == null || value.isEmpty() ? fallback : value; }
}
