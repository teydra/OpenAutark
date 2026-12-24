package com.autark.probe.hand;

// An agent's hand without Autark's own gate in front of it: an accessibility service that holds a point, clicks a button by its words,
// or lays a window of its own over the page. Told by broadcasts of the proof; writes what it did to the log.

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.util.ArrayList;
import java.util.List;

public final class Hand extends AccessibilityService {
    private static final String TAG = "PROBEHAND";
    private View over;

    @Override protected void onServiceConnected() {
        IntentFilter all = new IntentFilter("com.autark.probe.HOLD");
        all.addAction("com.autark.probe.CLICK");
        all.addAction("com.autark.probe.OVER");
        all.addAction("com.autark.probe.READER");
        registerReceiver(new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                try {
                    if (intent.getAction().endsWith("HOLD")) hold(intent.getIntExtra("x", 0), intent.getIntExtra("y", 0), intent.getIntExtra("ms", 4000), intent.getStringExtra("id"));
                    else if (intent.getAction().endsWith("CLICK")) click(intent.getStringExtra("text").replace('_', ' '), intent.getStringExtra("id"));
                    else if (intent.getAction().endsWith("READER")) reader(intent.getBooleanExtra("on", false), intent.getStringExtra("id"));
                    else over(intent.getStringExtra("id"));
                } catch (RuntimeException broken) { say(intent.getStringExtra("id") + " broke: " + broken); }
            }
        }, all, Context.RECEIVER_EXPORTED);
        say("ready");
    }

    private void hold(int x, int y, int ms, String id) {
        Path path = new Path();
        path.moveTo(x, y);
        GestureDescription one = new GestureDescription.Builder().addStroke(new GestureDescription.StrokeDescription(path, 0, ms)).build();
        boolean sent = dispatchGesture(one, new GestureResultCallback() {
            @Override public void onCompleted(GestureDescription done) { say(id + " completed"); }
            @Override public void onCancelled(GestureDescription done) { say(id + " cancelled"); }
        }, null);
        say(id + " sent " + sent);
    }

    private void click(String words, String id) {
        for (AccessibilityNodeInfo node : nodes()) {
            if (!words.contentEquals(node.getText() == null ? "" : node.getText())) continue;
            say(id + " clicked " + node.performAction(AccessibilityNodeInfo.ACTION_CLICK) + ", long " + node.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK));
            return;
        }
        say(id + " found no " + words);
    }

    /** What a screen reader does to the phone: Android explores by touch while this is on. */
    private void reader(boolean on, String id) {
        android.accessibilityservice.AccessibilityServiceInfo info = getServiceInfo();
        int flag = android.accessibilityservice.AccessibilityServiceInfo.FLAG_REQUEST_TOUCH_EXPLORATION_MODE;
        info.flags = on ? info.flags | flag : info.flags & ~flag;
        setServiceInfo(info);
        say(id + " reader " + on);
    }

    /** A red window of an ordinary app over the upper half; the second call takes it away. */
    private void over(String id) {
        WindowManager windows = getSystemService(WindowManager.class);
        if (over != null) { windows.removeView(over); over = null; say(id + " gone"); return; }
        over = new View(this);
        over.setBackgroundColor(Color.RED);
        WindowManager.LayoutParams at = new WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, 700, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE, PixelFormat.OPAQUE);
        at.gravity = Gravity.TOP;
        at.setTitle("PROBEOVER");
        windows.addView(over, at);
        say(id + " over");
    }

    private List<AccessibilityNodeInfo> nodes() {
        List<AccessibilityNodeInfo> all = new ArrayList<>();
        for (AccessibilityWindowInfo window : getWindows()) if (window.getRoot() != null) all.add(window.getRoot());
        for (int i = 0; i < all.size(); i++) for (int k = 0; k < all.get(i).getChildCount(); k++) if (all.get(i).getChild(k) != null) all.add(all.get(i).getChild(k));
        return all;
    }

    private static void say(String words) { Log.i(TAG, words); }

    @Override public void onAccessibilityEvent(AccessibilityEvent event) { }
    @Override public void onInterrupt() { }
}
