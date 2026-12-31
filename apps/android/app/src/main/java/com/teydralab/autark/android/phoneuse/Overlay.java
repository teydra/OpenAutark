// Owns: where the app's windows over other apps stand. Usually by "Display over other apps". Where Android shows none of those – on the
// lock screen, or without that permission – each stands in a frame of the control add-on (hand/…/Frames, Android 11+), with the
// same view: `look` moves them as the phone locks and opens. A window that lets touches through is a little see-through: Android 12
// and later drop a touch below another app's solid window, the AI's own included. Never: decides what is shown.
package com.teydralab.autark.android.phoneuse;

import android.annotation.TargetApi;
import android.app.KeyguardManager;
import android.content.Context;
import android.graphics.Region;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;
import android.view.AttachedSurfaceControl;
import android.view.Display;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.SurfaceControlViewHost;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.WindowMetrics;
import android.view.accessibility.AccessibilityWindowInfo;
import com.teydralab.autark.hand.HandCode;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.Map;

/** All on the main thread, but `ours`. */
final class Overlay implements WindowManager {
    private static final float THROUGH = 0.8f; // InputManager.getMaximumObscuringOpacityForTouch
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final Map<View, Piece> UP = new IdentityHashMap<>();
    private static final Map<Integer, Framed> FRAMES = new HashMap<>();
    private static int last;

    /** What the add-on tells about one of its frames. */
    interface Framed {
        /** It stands and is so big. */
        void stands(int width, int height, IBinder token);
        void touch(MotionEvent event);
        void key(KeyEvent event);
    }

    private final Context context;
    private final WindowManager windows;

    Overlay(Context context) {
        this.context = context;
        this.windows = context.getSystemService(WindowManager.class);
    }

    @Override public Display getDefaultDisplay() { return windows.getDefaultDisplay(); }
    @TargetApi(30) @Override public WindowMetrics getCurrentWindowMetrics() { return windows.getCurrentWindowMetrics(); }
    @TargetApi(30) @Override public WindowMetrics getMaximumWindowMetrics() { return windows.getMaximumWindowMetrics(); }

    @Override public void addView(View view, ViewGroup.LayoutParams at) {
        Piece piece = new Piece(view, (LayoutParams) at);
        piece.put(piece.wantsFrame());
        UP.put(view, piece);
    }

    @Override public void updateViewLayout(View view, ViewGroup.LayoutParams at) {
        Piece piece = UP.get(view);
        if (piece == null) throw new IllegalArgumentException("not up");
        piece.at = (LayoutParams) at;
        piece.change();
    }

    @Override public void removeView(View view) { removeViewImmediate(view); }

    @Override public void removeViewImmediate(View view) {
        Piece piece = UP.remove(view);
        if (piece == null) throw new IllegalArgumentException("not up");
        piece.drop();
    }

    /** The phone locked or opened, or the add-on came or went. */
    static void look() {
        for (Piece piece : new ArrayList<>(UP.values())) {
            boolean frame = piece.wantsFrame();
            if (frame == (piece.frame != 0)) continue;
            piece.drop();
            try { piece.put(frame); } catch (RuntimeException refused) { Log.w("AutarkHand", "window not moved: " + refused.getClass().getSimpleName()); }
        }
    }

    /** One of the app's own windows, whoever carries it (any thread). */
    static boolean ours(Context context, UiWindow window) {
        int type = window.getType();
        if (type != AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY && type != AccessibilityWindowInfo.TYPE_SYSTEM) return false;
        UiNode root = Build.VERSION.SDK_INT >= 33 ? window.root(0) : window.getRoot();
        return root != null && ours(context, root);
    }

    static boolean ours(Context context, UiNode root) {
        String owner = String.valueOf(root.getPackageName());
        return owner.equals(context.getPackageName()) || framed(context, root);
    }

    /** The add-on's frame: what the app shows in it, where it shows anything, is its child. */
    static boolean framed(Context context, UiNode root) { return HandKit.name(context).contentEquals(String.valueOf(root.getPackageName())); }

    static int frame(Framed by) { FRAMES.put(++last, by); return last; }

    static void unframe(int id) {
        FRAMES.remove(id);
        HandDoor.send(HandCode.UNFRAME, (in) -> in.writeInt(id));
    }

    /** `color` fills the frame below the app's picture; `touchable` null: all of it. False: no add-on. */
    static boolean place(int id, LayoutParams at, int color, Region touchable) {
        return HandDoor.send(HandCode.FRAME, (in) -> { in.writeInt(id); at.writeToParcel(in, 0); in.writeInt(color); in.writeTypedObject(touchable, 0); });
    }

    // HandLink calls these.
    static void stands(int id, int width, int height, IBinder token) { Framed one = FRAMES.get(id); if (one != null) one.stands(width, height, token); }
    static void touch(int id, MotionEvent event) { Framed one = FRAMES.get(id); if (one != null) one.touch(event); }
    static void key(int id, KeyEvent event) { Framed one = FRAMES.get(id); if (one != null) one.key(event); }

    private final class Piece implements Framed {
        private final View view;
        private LayoutParams at;
        private int frame; // 0: by permission
        private Stage stage;
        private SurfaceControlViewHost host;

        Piece(View view, LayoutParams at) { this.view = view; this.at = at; }

        boolean wantsFrame() {
            if (Build.VERSION.SDK_INT < 30 || !HandDoor.there()) return false;
            return !Settings.canDrawOverlays(context) || !context.getSystemService(PowerManager.class).isInteractive()
                    || context.getSystemService(KeyguardManager.class).isKeyguardLocked();
        }

        void put(boolean framed) {
            if (!framed) { windows.addView(view, free()); return; }
            stage = new Stage(this);
            stage.addView(view, at);
            frame = Overlay.frame(this);
            stage.wish();
            if (sent()) return;
            drop();
            throw new IllegalStateException("no frame");
        }

        void change() {
            if (frame == 0) { windows.updateViewLayout(view, free()); return; }
            view.setLayoutParams(at);
            stage.wish();
            sent();
            touchable();
        }

        void drop() {
            if (frame == 0) {
                try { windows.removeViewImmediate(view); } catch (RuntimeException gone) { /* Android refused it on its way here */ }
                return;
            }
            Overlay.unframe(frame);
            frame = 0;
            if (Build.VERSION.SDK_INT >= 30 && host != null) host.release();
            host = null;
            stage.removeAllViews();
            stage = null;
        }

        private LayoutParams free() {
            LayoutParams free = copy();
            free.type = LayoutParams.TYPE_APPLICATION_OVERLAY;
            if (Build.VERSION.SDK_INT >= 31 && (at.flags & LayoutParams.FLAG_NOT_TOUCHABLE) != 0) free.alpha = Math.min(at.alpha, THROUGH);
            return free;
        }

        private LayoutParams copy() { LayoutParams copy = new LayoutParams(); copy.copyFrom(at); return copy; }

        private boolean sent() {
            LayoutParams there = copy();
            if (at.width == LayoutParams.WRAP_CONTENT) there.width = Math.max(1, stage.wide);
            if (at.height == LayoutParams.WRAP_CONTENT) there.height = Math.max(1, stage.high);
            return Overlay.place(frame, there, 0, null);
        }

        /** The add-on's window lets touches through by its flag; the picture in it needs its own word. */
        private void touchable() {
            if (Build.VERSION.SDK_INT < 33 || stage == null) return;
            AttachedSurfaceControl surface = stage.getRootSurfaceControl();
            if (surface != null) surface.setTouchableRegion((at.flags & LayoutParams.FLAG_NOT_TOUCHABLE) != 0 ? new Region() : null);
        }

        @TargetApi(30) @Override public void stands(int width, int height, IBinder token) {
            if (stage == null || width < 1 || height < 1) return;
            if (host != null) { host.relayout(width, height); return; }
            host = new SurfaceControlViewHost(context, context.getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY), token);
            host.setView(stage, width, height);
            HandDoor.send(HandCode.PICTURE, (in) -> { in.writeInt(frame); host.getSurfacePackage().writeToParcel(in, 0); });
            touchable();
        }

        @Override public void touch(MotionEvent event) { view.dispatchTouchEvent(event); }
        @Override public void key(KeyEvent event) { view.dispatchKeyEvent(event); }
    }

    /** Holds the view in a frame and asks for another size as its content grows or shrinks: the frame itself cannot wrap it. */
    private static final class Stage extends ViewGroup {
        private final Piece piece;
        private int wide, high;

        Stage(Piece piece) { super(piece.view.getContext()); this.piece = piece; }

        /** True: the content wants another size than the frame was given. */
        boolean wish() {
            android.util.DisplayMetrics screen = getResources().getDisplayMetrics();
            LayoutParams at = piece.view.getLayoutParams();
            piece.view.measure(getChildMeasureSpec(MeasureSpec.makeMeasureSpec(screen.widthPixels, MeasureSpec.AT_MOST), 0, at.width),
                    getChildMeasureSpec(MeasureSpec.makeMeasureSpec(screen.heightPixels, MeasureSpec.AT_MOST), 0, at.height));
            int width = piece.view.getMeasuredWidth(), height = piece.view.getMeasuredHeight();
            boolean other = at.width == LayoutParams.WRAP_CONTENT && width != wide || at.height == LayoutParams.WRAP_CONTENT && height != high;
            wide = width;
            high = height;
            return other;
        }

        @Override protected void onMeasure(int width, int height) {
            if (getChildCount() > 0) {
                if (wish()) MAIN.post(() -> { if (piece.stage == this) piece.sent(); });
                piece.view.measure(width, height);
            }
            setMeasuredDimension(MeasureSpec.getSize(width), MeasureSpec.getSize(height));
        }

        @Override protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
            if (getChildCount() > 0) getChildAt(0).layout(0, 0, right - left, bottom - top);
        }
    }
}
