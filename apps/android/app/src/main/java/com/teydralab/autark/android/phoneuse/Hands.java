// Owns: what Android gives an accessibility service, under the same names, for a class of the app that has none itself: each call goes
// to the control add-on (HandDoor). Never: decides whether something may be done.
package com.teydralab.autark.android.phoneuse;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.accessibilityservice.GestureDescription;
import android.annotation.TargetApi;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.res.Configuration;
import android.graphics.ColorSpace;
import android.hardware.HardwareBuffer;
import android.os.Binder;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Parcel;
import android.os.RemoteException;
import android.view.accessibility.AccessibilityEvent;
import com.teydralab.autark.hand.HandCode;
import java.util.List;
import java.util.concurrent.Executor;
import java.util.function.Consumer;

abstract class Hands extends ContextWrapper {
    /** A picture of the screen; whoever gets it closes its buffer. */
    static final class Shot {
        private final HardwareBuffer buffer;
        private final ColorSpace colors;
        private final long at;
        private Shot(HardwareBuffer buffer, ColorSpace colors, long at) { this.buffer = buffer; this.colors = colors; this.at = at; }
        HardwareBuffer getHardwareBuffer() { return buffer; }
        ColorSpace getColorSpace() { return colors; }
        long getTimestamp() { return at; }
    }
    interface ShotCallback { void onSuccess(Shot shot); void onFailure(int error); }
    abstract static class GestureCallback {
        void onCompleted(GestureDescription done) { }
        void onCancelled(GestureDescription cancelled) { }
    }

    Hands(Context base) { super(base); }

    // HandLink calls these, on the main thread, as Android does with a service of its own.
    abstract void onServiceConnected();
    abstract void onAccessibilityEvent(AccessibilityEvent event);
    abstract void onConfigurationChanged(Configuration changed);
    /** The switch went off, or the add-on is gone. */
    abstract void onGone();

    final List<UiWindow> getWindows() { return UiWindow.on(0); }
    final UiNode getRootInActiveWindow() { return activeRoot(HandCode.PAGE); }
    /** page 0: the root alone. */
    final UiNode activeRoot(int page) { return UiNode.ask(HandCode.ROOT, (in) -> { in.writeInt(0); in.writeInt(page); }); }
    final UiNode findFocus(int kind) { return UiNode.ask(HandCode.FOCUS, (in) -> { in.writeInt(0); in.writeInt(kind); in.writeInt(0); }); }
    /** What the event came from, alone; its children are asked for as they are read. */
    static UiNode source(AccessibilityEvent event) {
        return UiNode.ask(HandCode.SOURCE, (in) -> { event.writeToParcel(in, 0); in.writeInt(0); });
    }
    final boolean performGlobalAction(int action) { return HandDoor.yes(HandCode.GLOBAL, (in) -> in.writeInt(action)); }
    /** Android's kept copy of the screen may still name the window before. */
    final void clearCache() { HandDoor.yes(HandCode.FRESH, HandDoor.NOTHING); }
    final void disableSelf() { HandDoor.send(HandCode.OFF, HandDoor.NOTHING); }
    final AccessibilityServiceInfo getServiceInfo() {
        return HandDoor.ask(HandCode.INFO, HandDoor.NOTHING, (out) -> out.readTypedObject(AccessibilityServiceInfo.CREATOR), null);
    }
    final void setServiceInfo(AccessibilityServiceInfo info) { HandDoor.send(HandCode.SET_INFO, (in) -> info.writeToParcel(in, 0)); }

    /** The answer comes on handler's thread, once; false: nothing was sent and none comes. */
    final boolean dispatchGesture(GestureDescription gesture, GestureCallback callback, Handler handler) {
        Handler on = handler == null ? new Handler(getMainLooper()) : handler;
        IBinder answer = callback == null ? null : new Answer((out) -> {
            boolean finished = out.readInt() != 0;
            on.post(() -> { if (finished) callback.onCompleted(gesture); else callback.onCancelled(gesture); });
        });
        return HandDoor.yes(HandCode.GESTURE, (in) -> {
            in.writeStrongBinder(answer);
            in.writeInt(Build.VERSION.SDK_INT >= 30 ? gesture.getDisplayId() : 0);
            in.writeInt(gesture.getStrokeCount());
            for (int at = 0; at < gesture.getStrokeCount(); at++) {
                GestureDescription.StrokeDescription stroke = gesture.getStroke(at);
                in.writeInt(at);
                in.writeInt(-1);
                in.writeInt(0);
                in.writeLong(stroke.getStartTime());
                in.writeLong(stroke.getDuration());
                in.writeFloatArray(points(stroke.getPath().approximate(.25f)));
            }
        });
    }

    /** Android gives how far along the way, x and y; a stroke runs evenly along its way, so x and y are enough. */
    private static float[] points(float[] line) {
        float[] points = new float[line.length / 3 * 2];
        for (int at = 0; at < line.length / 3; at++) { points[at * 2] = line[at * 3 + 1]; points[at * 2 + 1] = line[at * 3 + 2]; }
        return points;
    }

    @TargetApi(30) final void takeScreenshot(int display, Executor on, ShotCallback callback) { shot(HandCode.SHOT, display, on, callback); }
    @TargetApi(34) final void takeScreenshotOfWindow(int window, Executor on, ShotCallback callback) { shot(HandCode.SHOT_WINDOW, window, on, callback); }

    @TargetApi(30) private static void shot(int code, int of, Executor on, ShotCallback callback) {
        IBinder answer = new Answer((out) -> {
            int error = out.readInt();
            if (error != 0) { on.execute(() -> callback.onFailure(error)); return; }
            HardwareBuffer buffer = HardwareBuffer.CREATOR.createFromParcel(out);
            int colors = out.readInt();
            ColorSpace.Named[] named = ColorSpace.Named.values();
            Shot shot = new Shot(buffer, colors < 0 || colors >= named.length ? null : ColorSpace.get(named[colors]), out.readLong());
            on.execute(() -> callback.onSuccess(shot));
        });
        boolean sent = HandDoor.send(code, (in) -> { in.writeStrongBinder(answer); in.writeInt(of); });
        if (!sent) on.execute(() -> callback.onFailure(1)); // Android's own number for "internal error"
    }

    /** Where one answer arrives; only the add-on ever gets this binder. */
    private static final class Answer extends Binder {
        private Consumer<Parcel> read;
        Answer(Consumer<Parcel> read) { this.read = read; }
        @Override protected boolean onTransact(int code, Parcel in, Parcel out, int flags) throws RemoteException {
            if (code != HandCode.DONE) return super.onTransact(code, in, out, flags);
            Consumer<Parcel> once;
            synchronized (this) { once = read; read = null; }
            if (once != null) once.accept(in);
            return true;
        }
    }
}
