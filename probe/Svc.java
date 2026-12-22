package com.autark.lockprobe;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.io.File;
import java.io.FileOutputStream;

/** Stands in for Autark's phone-use service (the same declaration): on a broadcast it does one thing and says in the log how it went. */
public class Svc extends AccessibilityService {
    static void log(String s) { Main.log(s); }
    private View cover;
    private WindowManager.LayoutParams coverParams;
    private PowerManager.WakeLock lit;

    private boolean locked() { return getSystemService(KeyguardManager.class).isKeyguardLocked(); }
    private boolean on() { return getSystemService(PowerManager.class).isInteractive(); }

    private final BroadcastReceiver commands = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) {
            String action = String.valueOf(i.getAction());
            if (!action.equals("probe.cmd")) { log("BROADCAST " + action + " locked=" + locked() + " on=" + on()); return; }
            String cmd = String.valueOf(i.getStringExtra("cmd")), name = String.valueOf(i.getStringExtra("name"));
            try {
                switch (cmd) {
                    case "state": log("STATE on=" + on() + " locked=" + locked() + " device=" + getSystemService(KeyguardManager.class).isDeviceLocked()); break;
                    case "tree": tree(); break;
                    case "shot": shot(name); break;
                    case "wshot": wshot(name); break;
                    case "draw": draw(i.getStringExtra("points"), i.getIntExtra("ms", 1500)); break;
                    case "global": log("GLOBAL " + i.getIntExtra("n", 0) + " " + performGlobalAction(i.getIntExtra("n", 0)) + " on=" + on() + " locked=" + locked()); break;
                    case "open": open(i.getStringExtra("pkg")); break;
                    case "wake": wake(); break;
                    case "text": text(i.getStringExtra("value")); break;
                    case "cover": cover(); break;
                    case "uncover": uncover(); break;
                    default: log("UNKNOWN " + cmd);
                }
            } catch (Throwable e) { log("FAILED " + cmd + " " + e); }
        }
    };

    @Override public void onServiceConnected() {
        IntentFilter f = new IntentFilter("probe.cmd");
        f.addAction(Intent.ACTION_USER_PRESENT); f.addAction(Intent.ACTION_SCREEN_OFF); f.addAction(Intent.ACTION_SCREEN_ON);
        registerReceiver(commands, f, Context.RECEIVER_EXPORTED);
        log("SERVICE sdk=" + Build.VERSION.SDK_INT + " on=" + on() + " locked=" + locked());
    }

    @Override public boolean onUnbind(Intent intent) {
        log("UNBIND lock=" + performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN));
        return super.onUnbind(intent);
    }

    private void tree() {
        AccessibilityNodeInfo active = getRootInActiveWindow();
        int[] n = new int[2]; StringBuilder some = new StringBuilder();
        if (active != null) count(active, n, some);
        log("TREE active=" + (active == null ? "none" : active.getPackageName()) + " nodes=" + n[0] + " texts=" + n[1] + " | " + some);
        for (AccessibilityWindowInfo w : getWindows()) {
            Rect r = new Rect(); w.getBoundsInScreen(r); AccessibilityNodeInfo root = w.getRoot();
            log("WINDOW type=" + w.getType() + " layer=" + w.getLayer() + " title=" + w.getTitle() + " " + r.toShortString() + " active=" + w.isActive() + " root=" + (root == null ? "none" : root.getPackageName()));
        }
        log("DONE tree");
    }

    private void count(AccessibilityNodeInfo node, int[] n, StringBuilder some) {
        if (node.isVisibleToUser()) {
            n[0]++;
            CharSequence t = node.getText() != null ? node.getText() : node.getContentDescription();
            if (t != null) { n[1]++; if (some.length() < 220) some.append(t).append(" / "); }
            String id = node.getViewIdResourceName();
            if (id != null && id.toLowerCase().contains("lockpattern")) { Rect r = new Rect(); node.getBoundsInScreen(r); log("PATTERN " + r.left + " " + r.top + " " + r.right + " " + r.bottom); }
        }
        for (int i = 0; i < node.getChildCount(); i++) { AccessibilityNodeInfo k = node.getChild(i); if (k != null) count(k, n, some); }
    }

    private void shot(String name) {
        long t = SystemClock.elapsedRealtime();
        takeScreenshot(0, getMainExecutor(), back("SHOT", name, t));
    }

    private void wshot(String name) {
        if (Build.VERSION.SDK_INT < 34) { log("WSHOT none below 34"); return; }
        AccessibilityNodeInfo active = getRootInActiveWindow();
        if (active == null) { log("WSHOT no active window"); return; }
        takeScreenshotOfWindow(active.getWindowId(), getMainExecutor(), back("WSHOT", name, SystemClock.elapsedRealtime()));
    }

    private TakeScreenshotCallback back(String what, String name, long t) {
        return new TakeScreenshotCallback() {
            @Override public void onSuccess(ScreenshotResult r) {
                Bitmap b = Bitmap.wrapHardwareBuffer(r.getHardwareBuffer(), r.getColorSpace()).copy(Bitmap.Config.ARGB_8888, false);
                int lit = 0, all = 0;
                for (int y = 0; y < b.getHeight(); y += 16) for (int x = 0; x < b.getWidth(); x += 16) { all++; int p = b.getPixel(x, y); if (Color.red(p) + Color.green(p) + Color.blue(p) > 60) lit++; }
                log(what + " ok " + b.getWidth() + "x" + b.getHeight() + " lit=" + (100 * lit / all) + "% ms=" + (SystemClock.elapsedRealtime() - t));
                try (FileOutputStream out = new FileOutputStream(new File(getExternalFilesDir(null), name + ".png"))) { b.compress(Bitmap.CompressFormat.PNG, 90, out); } catch (Exception e) { log("SAVE " + e); }
            }
            @Override public void onFailure(int code) { log(what + " failed code=" + code); }
        };
    }

    private void draw(String points, int ms) {
        String[] all = points.split("_"); Path path = new Path();
        for (int i = 0; i < all.length; i++) {
            String[] p = all[i].split("x"); float x = Float.parseFloat(p[0]), y = Float.parseFloat(p[1]);
            if (i == 0) path.moveTo(x, y); else path.lineTo(x, y);
        }
        if (cover != null) through(true);
        boolean taken = dispatchGesture(new GestureDescription.Builder().addStroke(new GestureDescription.StrokeDescription(path, 0, ms)).build(), new GestureResultCallback() {
            @Override public void onCompleted(GestureDescription g) { log("GESTURE completed locked=" + locked()); if (cover != null) through(false); }
            @Override public void onCancelled(GestureDescription g) { log("GESTURE cancelled locked=" + locked()); if (cover != null) through(false); }
        }, null);
        if (!taken) log("GESTURE refused");
    }

    private void open(String pkg) {
        Intent i = getPackageManager().getLaunchIntentForPackage(pkg);
        if (i == null) { log("OPEN not installed"); return; }
        startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); log("OPEN sent on=" + on() + " locked=" + locked());
    }

    private void wake() { startActivity(new Intent(this, Wake.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION)); if (lit != null && !lit.isHeld()) lit.acquire(180_000); log("WAKE sent"); }

    private void text(String value) {
        AccessibilityNodeInfo root = getRootInActiveWindow(), field = root == null ? null : root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (field == null) { log("TEXT no field"); return; }
        Bundle b = new Bundle(); b.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value);
        log("TEXT editable=" + field.isEditable() + " password=" + field.isPassword() + " set=" + field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, b)
            + " enter=" + (Build.VERSION.SDK_INT >= 30 && field.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.getId())));
    }

    /** Black, brightness 0, over everything; a finger on it locks the phone. */
    private void cover() {
        if (cover != null) return;
        cover = new View(this); cover.setBackgroundColor(Color.BLACK);
        cover.setOnTouchListener((v, e) -> { if (e.getActionMasked() == MotionEvent.ACTION_DOWN) { log("COVER touched lock=" + performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)); uncover(); } return true; });
        coverParams = new WindowManager.LayoutParams(-1, -1, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON, PixelFormat.OPAQUE);
        coverParams.gravity = Gravity.TOP | Gravity.START; coverParams.screenBrightness = 0f; coverParams.setTitle("probe cover");
        if (Build.VERSION.SDK_INT >= 30) { coverParams.setFitInsetsTypes(0); coverParams.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS; }
        lit = getSystemService(PowerManager.class).newWakeLock(PowerManager.SCREEN_DIM_WAKE_LOCK, "probe:lit");
        getSystemService(WindowManager.class).addView(cover, coverParams); log("COVER up on=" + on() + " locked=" + locked());
    }

    private void through(boolean yes) {
        if (yes) coverParams.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE; else coverParams.flags &= ~WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
        if (cover != null) getSystemService(WindowManager.class).updateViewLayout(cover, coverParams);
    }

    private void uncover() {
        if (cover != null) getSystemService(WindowManager.class).removeView(cover);
        if (lit != null && lit.isHeld()) lit.release();
        cover = null; log("COVER down");
    }

    @Override public void onAccessibilityEvent(AccessibilityEvent e) { }
    @Override public void onInterrupt() { }
}
