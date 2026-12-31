// Owns: what the app may ask of this add-on (HandCode has the numbers and their fields): Android's own functions, one to one. It
// keeps nothing: Android's objects travel whole and come back with the next question. Never: answers an app without our key, or
// knows why something is asked.
package com.teydralab.autark.hand;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.accessibilityservice.GestureDescription;
import android.annotation.TargetApi;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Path;
import android.os.Binder;
import android.graphics.Region;
import android.os.Build;
import android.os.IBinder;
import android.os.Parcel;
import android.os.Process;
import android.os.RemoteException;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import android.util.SparseArray;
import android.view.SurfaceControlViewHost;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.util.List;

final class Door extends Binder {
    private final Context context;
    /** Strokes that go on in the next gesture, by the app's number for them. */
    private final SparseArray<GestureDescription.StrokeDescription> open = new SparseArray<>();

    Door(Context context) { this.context = context; }

    @Override protected boolean onTransact(int code, Parcel in, Parcel out, int flags) throws RemoteException {
        if (code < HandCode.STATE || code > HandCode.LAST) return super.onTransact(code, in, out, flags);
        if (context.getPackageManager().checkSignatures(Process.myUid(), Binder.getCallingUid()) != PackageManager.SIGNATURE_MATCH) throw new SecurityException("not ours");
        long caller = Binder.clearCallingIdentity(); // from here on the add-on acts as itself
        try {
            if (out == null) out = Parcel.obtain(); // asked one way
            out.writeNoException();
            answer(code, in, out);
            return true;
        } catch (RuntimeException | LinkageError | StackOverflowError failed) { // as one of the few kinds Android carries over to the app; a call that this phone's Android lacks is an Error
            throw failed instanceof IllegalStateException ? (IllegalStateException) failed : new IllegalStateException(failed.toString());
        } finally { Binder.restoreCallingIdentity(caller); }
    }

    private void answer(int code, Parcel in, Parcel out) {
        switch (code) {
            case HandCode.STATE: out.writeInt(HandCode.VERSION); Line.state(out); return;
            case HandCode.MIC: Mike.open(context, in, out); return;
            case HandCode.PICTURE: if (Build.VERSION.SDK_INT >= 30) Frames.picture(in.readInt(), SurfaceControlViewHost.SurfacePackage.CREATOR.createFromParcel(in)); return;
            case HandCode.UNFRAME: Frames.drop(in.readInt()); return;
            case HandCode.NOTICES: notices(out); return;
            case HandCode.NOTICE: notice(in.readString(), out); return;
            case HandCode.NOTICE_GONE: { Ears ears = Ears.now; if (ears != null) ears.cancelNotification(in.readString()); return; }
            default: hands(code, in, out);
        }
    }

    private static void notices(Parcel out) {
        Ears ears = Ears.now;
        StatusBarNotification[] shown = ears == null ? null : ears.getActiveNotifications();
        out.writeInt(shown == null ? -1 : shown.length);
        if (shown != null) for (StatusBarNotification one : shown) out.writeString(one.getKey());
    }

    private static void notice(String key, Parcel out) {
        Ears ears = Ears.now;
        StatusBarNotification[] found = ears == null ? null : ears.getActiveNotifications(new String[] { key });
        out.writeTypedObject(found == null || found.length == 0 ? null : found[0], 0);
    }

    private void hands(int code, Parcel in, Parcel out) {
        Hand hand = Hand.now;
        if (hand == null) throw new IllegalStateException("accessibility is off");
        switch (code) {
            case HandCode.INFO: out.writeTypedObject(hand.getServiceInfo(), 0); return;
            case HandCode.SET_INFO: hand.setServiceInfo(AccessibilityServiceInfo.CREATOR.createFromParcel(in)); return;
            case HandCode.WINDOWS: {
                int display = in.readInt();
                List<AccessibilityWindowInfo> windows = display == 0 || Build.VERSION.SDK_INT < 30 ? hand.getWindows() : hand.getWindowsOnAllDisplays().get(display, List.of());
                out.writeInt(windows.size());
                for (AccessibilityWindowInfo window : windows) {
                    AccessibilityWindowInfo over = window.getParent();
                    window.writeToParcel(out, 0);
                    out.writeInt(over == null ? -1 : over.getId());
                }
                return;
            }
            case HandCode.ROOT: { tree(in.readInt() == 0 ? hand.getRootInActiveWindow() : AccessibilityWindowInfo.CREATOR.createFromParcel(in).getRoot(), out, in.readInt()); return; }
            case HandCode.CHILD: { AccessibilityNodeInfo node = node(in); tree(node.getChild(in.readInt()), out, in.readInt()); return; }
            case HandCode.PARENT: tree(node(in).getParent(), out, in.readInt()); return;
            case HandCode.FOCUS: {
                AccessibilityNodeInfo under = in.readInt() == 0 ? null : AccessibilityNodeInfo.CREATOR.createFromParcel(in);
                int kind = in.readInt();
                tree(under == null ? hand.findFocus(kind) : under.findFocus(kind), out, in.readInt());
                return;
            }
            case HandCode.REFRESH: { AccessibilityNodeInfo node = node(in); tree(node.refresh() ? node : null, out, in.readInt()); return; }
            case HandCode.EXTRA: {
                AccessibilityNodeInfo node = node(in);
                boolean there = node.refreshWithExtraData(in.readString(), in.readBundle(Door.class.getClassLoader()));
                tree(there ? node : null, out, in.readInt());
                return;
            }
            case HandCode.ACT: { AccessibilityNodeInfo node = node(in); int action = in.readInt(); say(out, node.performAction(action, in.readBundle(Door.class.getClassLoader()))); return; }
            case HandCode.FIND: {
                AccessibilityNodeInfo node = node(in);
                boolean byId = in.readInt() != 0;
                String what = in.readString();
                int page = in.readInt();
                List<AccessibilityNodeInfo> found = byId ? node.findAccessibilityNodeInfosByViewId(what) : node.findAccessibilityNodeInfosByText(what);
                out.writeInt(found.size());
                for (AccessibilityNodeInfo one : found) tree(one, out, page);
                return;
            }
            case HandCode.SOURCE: tree(AccessibilityEvent.CREATOR.createFromParcel(in).getSource(), out, in.readInt()); return;
            case HandCode.GLOBAL: say(out, hand.performGlobalAction(in.readInt())); return;
            case HandCode.GESTURE: say(out, gesture(hand, in)); return;
            case HandCode.SHOT: case HandCode.SHOT_WINDOW: shot(hand, code, in.readStrongBinder(), in.readInt()); return;
            case HandCode.FRAME: Frames.put(in.readInt(), WindowManager.LayoutParams.CREATOR.createFromParcel(in), in.readInt(), in.readTypedObject(Region.CREATOR)); return;
            case HandCode.START: {
                Intent intent = Intent.CREATOR.createFromParcel(in);
                hand.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), in.readBundle(Door.class.getClassLoader()));
                return;
            }
            case HandCode.KEYBOARD: say(out, hand.getSoftKeyboardController().setShowMode(in.readInt())); return;
            case HandCode.OFF: hand.disableSelf(); return;
            case HandCode.FRESH: say(out, Build.VERSION.SDK_INT >= 33 && hand.clearCache()); return;
            default:
                if (code < HandCode.EDITOR) throw new IllegalArgumentException("unknown " + code);
                if (Build.VERSION.SDK_INT >= 33) Keys.answer(hand, code, in, out);
                else throw new UnsupportedOperationException("a keyboard's way needs Android 13");
        }
    }

    private static void say(Parcel out, boolean yes) { out.writeInt(yes ? 1 : 0); }

    private static AccessibilityNodeInfo node(Parcel in) { return AccessibilityNodeInfo.CREATOR.createFromParcel(in); }

    /** The node with all below it, until the page is full; what is missing then the app asks for when it gets there. */
    private static void tree(AccessibilityNodeInfo node, Parcel out, int page) {
        out.writeInt(node == null ? 0 : 1);
        if (node == null) return;
        AccessibilityNodeInfo.obtain(node).writeToParcel(out, 0); // a copy: older Androids empty the one they write
        int count = node.getChildCount();
        out.writeInt(count);
        for (int at = 0; at < count; at++) {
            if (out.dataSize() < page) tree(node.getChild(at), out, page);
            else out.writeInt(2);
        }
    }

    private synchronized boolean gesture(Hand hand, Parcel in) { // the app may ask from several threads
        IBinder answer = in.readStrongBinder();
        int display = in.readInt();
        GestureDescription.Builder gesture = new GestureDescription.Builder();
        if (Build.VERSION.SDK_INT >= 30) gesture.setDisplayId(display);
        for (int left = in.readInt(); left > 0; left--) {
            int id = in.readInt(), before = in.readInt();
            boolean goesOn = in.readInt() != 0;
            long start = in.readLong(), ms = in.readLong();
            float[] points = in.createFloatArray();
            Path path = new Path();
            path.moveTo(points[0], points[1]);
            for (int at = 2; at + 1 < points.length; at += 2) path.lineTo(points[at], points[at + 1]);
            GestureDescription.StrokeDescription last = open.get(before);
            GestureDescription.StrokeDescription stroke = last == null ? new GestureDescription.StrokeDescription(path, start, ms, goesOn) : last.continueStroke(path, start, ms, goesOn);
            open.remove(before);
            if (goesOn) open.put(id, stroke);
            gesture.addStroke(stroke);
        }
        return hand.dispatchGesture(gesture.build(), new AccessibilityService.GestureResultCallback() {
            @Override public void onCompleted(GestureDescription done) { tell(answer, (out) -> out.writeInt(1)); }
            @Override public void onCancelled(GestureDescription cancelled) { tell(answer, (out) -> out.writeInt(0)); }
        }, Line.MAIN);
    }

    @TargetApi(30) private void shot(Hand hand, int code, IBinder answer, int of) {
        AccessibilityService.TakeScreenshotCallback callback = new AccessibilityService.TakeScreenshotCallback() {
            @Override public void onSuccess(AccessibilityService.ScreenshotResult result) {
                try (android.hardware.HardwareBuffer picture = result.getHardwareBuffer()) {
                    tell(answer, (out) -> {
                        out.writeInt(0);
                        picture.writeToParcel(out, 0);
                        out.writeInt(result.getColorSpace() == null ? -1 : result.getColorSpace().getId());
                        out.writeLong(result.getTimestamp());
                    });
                }
            }
            @Override public void onFailure(int error) { tell(answer, (out) -> out.writeInt(error)); }
        };
        if (code == HandCode.SHOT) hand.takeScreenshot(of, Runnable::run, callback);
        else if (Build.VERSION.SDK_INT >= 34) hand.takeScreenshotOfWindow(of, Runnable::run, callback);
        else throw new UnsupportedOperationException("a window's picture needs Android 14");
    }

    private static void tell(IBinder answer, Line.Write write) {
        Parcel out = Parcel.obtain();
        try { write.to(out); answer.transact(HandCode.DONE, out, null, IBinder.FLAG_ONEWAY); }
        catch (RemoteException | RuntimeException gone) { Log.w(Line.TAG, "nobody waits: " + gone.getClass().getSimpleName()); }
        finally { out.recycle(); }
    }
}
