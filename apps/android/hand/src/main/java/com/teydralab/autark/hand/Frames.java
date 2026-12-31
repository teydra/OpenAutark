// Owns: the empty windows above everything, also above the lock screen, into which the app draws its own picture and takes its own
// touches (SurfaceControlViewHost, Android 11+); one color below it, all of it on older Androids. Never: draws anything else. A frame goes when the app does.
package com.teydralab.autark.hand;

import android.annotation.TargetApi;
import android.content.Context;
import android.graphics.PixelFormat;
import android.graphics.Region;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;
import android.view.AttachedSurfaceControl;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.SurfaceControlViewHost;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.WindowManager;
import java.util.HashMap;
import java.util.Map;

final class Frames {
    private static final Map<Integer, Frame> UP = new HashMap<>(); // main thread

    private Frames() { }

    private static final class Frame extends SurfaceView implements SurfaceHolder.Callback {
        private final int id;
        private final WindowManager windows;
        private Region touchable;

        Frame(Context context, int id) {
            super(context);
            this.id = id;
            this.windows = context.getSystemService(WindowManager.class);
            setZOrderOnTop(true);
            getHolder().setFormat(PixelFormat.TRANSLUCENT);
            getHolder().addCallback(this);
        }

        /** Null: all of it. */
        void touchable(Region region) {
            touchable = region;
            if (Build.VERSION.SDK_INT < 33) return;
            AttachedSurfaceControl root = getRootSurfaceControl();
            if (root != null) root.setTouchableRegion(region);
        }

        @Override public void surfaceCreated(SurfaceHolder holder) { if (touchable != null) touchable(touchable); }

        @Override public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
            IBinder token = Build.VERSION.SDK_INT >= 30 ? getHostToken() : null;
            AttachedSurfaceControl root = Build.VERSION.SDK_INT >= 35 ? getRootSurfaceControl() : null;
            Line.tell(HandCode.TOKEN, (out) -> {
                out.writeInt(id);
                out.writeInt(width);
                out.writeInt(height);
                out.writeStrongBinder(token);
                if (Build.VERSION.SDK_INT >= 35 && root != null) out.writeTypedObject(root.getInputTransferToken(), 0);
                else out.writeTypedObject(null, 0);
            });
        }

        @Override public void surfaceDestroyed(SurfaceHolder holder) { }

        /** What does not land on the app's picture: a touch beside the frame (FLAG_WATCH_OUTSIDE_TOUCH). */
        @Override public boolean onTouchEvent(MotionEvent event) {
            Line.tell(HandCode.TOUCH, (out) -> { out.writeInt(id); event.writeToParcel(out, 0); });
            return true;
        }

        @Override public boolean dispatchKeyEvent(KeyEvent event) {
            Line.tell(HandCode.KEY, (out) -> { out.writeInt(id); event.writeToParcel(out, 0); });
            return true;
        }
    }

    static void put(int id, WindowManager.LayoutParams at, int color, Region touchable) {
        Line.MAIN.post(() -> {
            Hand hand = Hand.now;
            if (hand == null) return;
            at.token = null;
            at.packageName = null;
            at.windowAnimations = 0; // a number from the app's own resources
            at.type = WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY;
            Frame frame = UP.get(id);
            try {
                if (frame != null) {
                    frame.setBackgroundColor(color);
                    frame.touchable(touchable);
                    frame.windows.updateViewLayout(frame, at);
                    return;
                }
                frame = new Frame(hand, id);
                frame.setBackgroundColor(color);
                frame.touchable(touchable);
                frame.windows.addView(frame, at);
                UP.put(id, frame);
            } catch (RuntimeException refused) { Log.w(Line.TAG, "no frame: " + refused.getClass().getSimpleName()); }
        });
    }

    @TargetApi(30) static void picture(int id, SurfaceControlViewHost.SurfacePackage picture) {
        Line.MAIN.post(() -> {
            Frame frame = UP.get(id);
            if (frame != null) frame.setChildSurfacePackage(picture);
            else picture.release();
        });
    }

    static void drop(int id) {
        Line.MAIN.post(() -> remove(UP.remove(id)));
    }

    static void clear() {
        Line.MAIN.post(() -> {
            for (Frame frame : UP.values()) remove(frame);
            UP.clear();
        });
    }

    private static void remove(Frame frame) {
        if (frame == null) return;
        try { frame.windows.removeViewImmediate(frame); }
        catch (RuntimeException gone) { Log.w(Line.TAG, "the frame was gone: " + gone.getClass().getSimpleName()); }
    }
}
