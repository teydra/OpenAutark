package com.autark.trial;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Parcel;
import android.util.Log;
import android.view.Gravity;
import android.view.SurfaceControlViewHost;
import android.view.SurfaceView;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** The bare hands: read the windows, one gesture, and a frame above everything into which the app puts its own picture. */
public final class Hand extends AccessibilityService {
    static volatile Hand now;
    static final Mike MIKE = new Mike();
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile SurfaceView frame;

    @Override protected void onServiceConnected() { now = this; Log.i("TRIAL", "hand accessibility connected"); }
    @Override public void onAccessibilityEvent(AccessibilityEvent event) { }
    @Override public void onInterrupt() { }
    @Override public void onDestroy() { now = null; super.onDestroy(); }

    int read(Parcel out) {
        int count = 0;
        for (AccessibilityWindowInfo window : getWindows()) count += node(window.getRoot(), out);
        return count;
    }

    private int node(AccessibilityNodeInfo node, Parcel out) {
        if (node == null) return 0;
        Rect box = new Rect(); node.getBoundsInScreen(box);
        out.writeString(String.valueOf(node.getText())); out.writeString(String.valueOf(node.getContentDescription()));
        out.writeString(String.valueOf(node.getClassName())); out.writeString(node.getViewIdResourceName());
        box.writeToParcel(out, 0); out.writeInt(node.isClickable() ? 1 : 0);
        int count = 1;
        for (int at = 0; at < node.getChildCount(); at++) count += node(node.getChild(at), out);
        return count;
    }

    boolean tap(int x, int y) throws InterruptedException {
        Path path = new Path(); path.moveTo(x, y);
        CountDownLatch done = new CountDownLatch(1); boolean[] went = {false};
        dispatchGesture(new GestureDescription.Builder().addStroke(new GestureDescription.StrokeDescription(path, 0, 50)).build(), new GestureResultCallback() {
            @Override public void onCompleted(GestureDescription gesture) { went[0] = true; done.countDown(); }
            @Override public void onCancelled(GestureDescription gesture) { done.countDown(); }
        }, main);
        done.await(5, TimeUnit.SECONDS);
        return went[0];
    }

    /** Puts up the empty frame and gives the token the app needs to draw into it. */
    IBinder frame(int size) throws InterruptedException {
        SurfaceView old = frame; frame = null;
        main.post(() -> {
            WindowManager windows = getSystemService(WindowManager.class);
            if (old != null) windows.removeView(old);
            SurfaceView next = new SurfaceView(this); next.setZOrderOnTop(true);
            WindowManager.LayoutParams at = new WindowManager.LayoutParams(size, size, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT);
            at.gravity = Gravity.TOP | Gravity.LEFT; at.x = 200; at.y = 900;
            windows.addView(next, at);
            frame = next;
        });
        for (int look = 0; look < 60; look++) {
            Thread.sleep(50);
            SurfaceView is = frame;
            if (is != null && is.isAttachedToWindow() && is.getHostToken() != null) return is.getHostToken();
        }
        return null;
    }

    void picture(SurfaceControlViewHost.SurfacePackage picture) { main.post(() -> frame.setChildSurfacePackage(picture)); }
}
