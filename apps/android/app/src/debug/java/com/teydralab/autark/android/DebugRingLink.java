// Owns: the debug build's link into DebugRing (phone.open http://ring-test.invalid/ring?alert=&volume=&vibrate=&ms=&id=&devices=): the same fake
// ring an `am broadcast` would feed, for a phone an agent may not reach by adb. Asks for the notification permission once. Debug builds only.
package com.teydralab.autark.android;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;

public final class DebugRingLink extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) { requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 19); return; }
        ring();
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] result) {
        if (result.length > 0 && result[0] == PackageManager.PERMISSION_GRANTED) ring(); else finish();
    }

    /** Opened from the launcher (no link): one button per way an agent may ring – chat.call's volume and vibrate, a display ring, and the time-up that stops one. */
    private void buttons() {
        android.widget.LinearLayout root = new android.widget.LinearLayout(this);
        root.setOrientation(android.widget.LinearLayout.VERTICAL);
        String[][] rows = {
            {"Sound 100 + vibrate (no choice, today)", "alert=sound&id=a1"},
            {"Sound 30, no vibrate", "alert=sound&volume=30&vibrate=false&id=a2"},
            {"Sound 0, vibrate only", "alert=sound&volume=0&vibrate=true&id=a3"},
            {"Sound 80, vibrate", "alert=sound&volume=80&vibrate=true&id=a4"},
            {"Display only, volume 100 vibrate", "alert=display&volume=100&vibrate=true&id=a5"},
            {"Stop (time up) a1-a5", "ms=0"},
        };
        for (String[] row : rows) {
            android.widget.Button button = new android.widget.Button(this);
            button.setText(row[0]);
            button.setOnClickListener(v -> {
                if (row[1].equals("ms=0")) { for (String id : new String[] {"a1", "a2", "a3", "a4", "a5"}) feed("ms=0&id=" + id); }
                else feed(row[1] + "&ms=40000");
            });
            root.addView(button);
        }
        setContentView(root);
    }

    private void feed(String query) {
        Intent feed = new Intent();
        for (String pair : query.split("&")) {
            String[] kv = pair.split("=", 2);
            if ("ms".equals(kv[0])) feed.putExtra("ms", Long.parseLong(kv[1])); else feed.putExtra(kv[0], kv[1]);
        }
        new DebugRing().onReceive(getApplicationContext(), feed);
    }

    private void ring() {
        Uri link = getIntent().getData();
        if (link == null) { buttons(); return; }
        Intent feed = new Intent();
        if (link != null) for (String key : new String[] {"id", "ms", "alert", "title", "why", "with", "conv", "devices", "volume", "vibrate"}) {
            String value = link.getQueryParameter(key);
            if (value == null) continue;
            if ("ms".equals(key)) feed.putExtra(key, Long.parseLong(value)); else feed.putExtra(key, value);
        }
        new DebugRing().onReceive(getApplicationContext(), feed);
        finish();
    }
}
