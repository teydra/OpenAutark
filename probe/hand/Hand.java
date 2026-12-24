package com.autark.probe.hand;

// The person's hand for the one case the proof cannot reach: USB debugging off ends adbd, and every tap of the proof goes through adbd.
// Told by a broadcast, it switches debugging off, waits, opens the shade, taps the notice and what is asked after it, and writes each
// tap to the log. Debugging that is still off at the end it switches on again, or the proof would never hear of the phone.

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.util.ArrayList;
import java.util.List;

public final class Hand extends AccessibilityService {
    private static final String TAG = "PROBEHAND", NOTICE = "Full access is waiting for you";
    private long from;

    @Override protected void onServiceConnected() {
        registerReceiver(new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) { new Thread(Hand.this::work).start(); }
        }, new IntentFilter("com.autark.probe.HAND"), Context.RECEIVER_EXPORTED);
        Log.i(TAG, "ready");
    }

    private void work() {
        from = SystemClock.elapsedRealtime();
        try {
            SystemClock.sleep(2_000); // the broadcast's own adb command ends first
            Settings.Global.putInt(getContentResolver(), "adb_wifi_enabled", 0);
            Settings.Global.putInt(getContentResolver(), "adb_enabled", 0);
            say("debugging is off");
            SystemClock.sleep(50_000); // meanwhile an agent asks over the network
            performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS);
            SystemClock.sleep(2_500);
            if (!tap(NOTICE, 20_000)) { say("no notice: " + words()); return; }
            List<String> left = new ArrayList<>(List.of("Allow", "Connect"));
            SystemClock.sleep(4_000); // the notice's tap may be all it takes
            say("the screen then: " + words());
            for (long end = SystemClock.elapsedRealtime() + 50_000; SystemClock.elapsedRealtime() < end; SystemClock.sleep(1_000))
                for (String one : new ArrayList<>(left)) if (tap(one, 0)) { left.remove(one); SystemClock.sleep(3_000); }
            say("the screen at the end: " + words());
        } catch (RuntimeException broken) { say("broke: " + broken); }
        finally {
            // up to 16 an app reads the setting; from 17 on it reads 0 always, and writing 1 again changes nothing
            say("USB debugging read as " + Settings.Global.getInt(getContentResolver(), "adb_enabled", 0));
            SystemClock.sleep(20_000);
            Settings.Global.putInt(getContentResolver(), "adb_enabled", 1);
            say("end");
        }
    }

    private boolean tap(String words, long ms) {
        for (long end = SystemClock.elapsedRealtime() + ms; ; SystemClock.sleep(500)) {
            for (AccessibilityNodeInfo node : nodes()) {
                if (!words.contentEquals(node.getText() == null ? "" : node.getText())) continue;
                Rect box = new Rect();
                node.getBoundsInScreen(box);
                if (box.isEmpty()) continue;
                Path path = new Path();
                path.moveTo(box.exactCenterX(), box.exactCenterY());
                dispatchGesture(new GestureDescription.Builder().addStroke(new GestureDescription.StrokeDescription(path, 0, 60)).build(), null, null);
                say("TAP " + words);
                return true;
            }
            if (SystemClock.elapsedRealtime() >= end) return false;
        }
    }

    private List<AccessibilityNodeInfo> nodes() {
        List<AccessibilityNodeInfo> all = new ArrayList<>();
        for (AccessibilityWindowInfo window : getWindows()) if (window.getRoot() != null) all.add(window.getRoot());
        for (int i = 0; i < all.size(); i++) for (int k = 0; k < all.get(i).getChildCount(); k++) if (all.get(i).getChild(k) != null) all.add(all.get(i).getChild(k));
        return all;
    }

    /** Without numbers of six digits: Android's own page can show a code. */
    private String words() {
        StringBuilder said = new StringBuilder();
        for (AccessibilityNodeInfo node : nodes()) if (node.getText() != null && node.getText().length() > 0) said.append(node.getText()).append(" / ");
        return said.toString().replaceAll("\\b\\d{6}\\b", "……").replaceAll("\\s+", " ");
    }

    private void say(String words) { Log.i(TAG, String.format(java.util.Locale.ROOT, "+%.1fs %s", (SystemClock.elapsedRealtime() - from) / 1000.0, words)); }

    @Override public void onAccessibilityEvent(AccessibilityEvent event) { }
    @Override public void onInterrupt() { }
}
