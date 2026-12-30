// Owns: the control add-on's line into the app. The add-on binds this service while one of its two switches is on, which also keeps the
// app awake; what it hears goes on in order, on the main thread: accessibility to UseService, notifications to CallWatch. Never:
// listens to an app without our key, or decides what an event means.
package com.teydralab.autark.android.phoneuse;

import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.os.Binder;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Parcel;
import android.os.Process;
import android.os.RemoteException;
import android.service.notification.StatusBarNotification;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityEvent;
import com.teydralab.autark.android.CallWatch;
import com.teydralab.autark.hand.HandCode;

public final class HandLink extends Service {
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private Hands hands; // all three: main thread
    private boolean ears;
    private boolean over;

    @Override public IBinder onBind(Intent intent) { return new Line(); }

    /** The add-on let go: both switches are off, or its process ended. */
    @Override public boolean onUnbind(Intent intent) { drop(); return false; }

    @Override public void onDestroy() { over = true; unregisterReceiver(screen); drop(); super.onDestroy(); }

    @Override public void onConfigurationChanged(Configuration now) {
        super.onConfigurationChanged(now);
        if (hands != null) hands.onConfigurationChanged(now);
    }

    private final class Line extends Binder {
        @Override protected boolean onTransact(int code, Parcel in, Parcel out, int flags) throws RemoteException {
            if (code < HandCode.HELLO || code > HandCode.KEY) return super.onTransact(code, in, out, flags);
            if (getPackageManager().checkSignatures(Process.myUid(), Binder.getCallingUid()) != PackageManager.SIGNATURE_MATCH) throw new SecurityException("not ours");
            switch (code) { // read here, the parcel is gone afterwards
                case HandCode.HELLO: {
                    IBinder door = in.readStrongBinder();
                    int version = in.readInt();
                    boolean hands = in.readInt() != 0, ears = in.readInt() != 0;
                    run(() -> { drop(); HandDoor.open(door, version); Overlay.look(); now(hands, ears); });
                    return true;
                }
                case HandCode.NOW: { boolean hands = in.readInt() != 0, ears = in.readInt() != 0; run(() -> now(hands, ears)); return true; }
                case HandCode.EVENT: {
                    AccessibilityEvent event = AccessibilityEvent.CREATOR.createFromParcel(in);
                    run(() -> { if (hands != null) hands.onAccessibilityEvent(event); });
                    return true;
                }
                case HandCode.POSTED: { StatusBarNotification one = new StatusBarNotification(in); run(() -> { if (ears) CallWatch.posted(getApplicationContext(), one); }); return true; }
                case HandCode.REMOVED: { StatusBarNotification one = new StatusBarNotification(in); run(() -> { if (ears) CallWatch.removed(getApplicationContext(), one); }); return true; }
                case HandCode.TOKEN: {
                    int frame = in.readInt(), width = in.readInt(), height = in.readInt();
                    IBinder token = in.readStrongBinder();
                    run(() -> Overlay.stands(frame, width, height, token));
                    return true;
                }
                case HandCode.TOUCH: { int frame = in.readInt(); MotionEvent event = MotionEvent.CREATOR.createFromParcel(in); run(() -> { Overlay.touch(frame, event); event.recycle(); }); return true; }
                case HandCode.KEY: { int frame = in.readInt(); KeyEvent event = KeyEvent.CREATOR.createFromParcel(in); run(() -> Overlay.key(frame, event)); return true; }
                default: return true;
            }
        }
    }

    private void run(Runnable step) { MAIN.post(() -> { if (!over) step.run(); }); }

    private void now(boolean handsOn, boolean earsOn) {
        if (handsOn && hands == null) {
            hands = new UseService(BubbleHost.screen(this));
            hands.onServiceConnected();
        } else if (!handsOn && hands != null) {
            Hands gone = hands;
            hands = null;
            gone.onGone();
        }
        if (earsOn == ears) return;
        ears = earsOn;
        if (ears) CallWatch.on(getApplicationContext(), HandDoor.ask(HandCode.NOTICES, HandDoor.NOTHING, HandLink::shown, null));
        else CallWatch.off(getApplicationContext());
    }

    /** Null: Android did not say. */
    private static StatusBarNotification[] shown(Parcel out) {
        int count = out.readInt();
        if (count < 0) return null;
        StatusBarNotification[] shown = new StatusBarNotification[count];
        for (int at = 0; at < count; at++) shown[at] = new StatusBarNotification(out);
        return shown;
    }

    private void drop() { now(false, false); HandDoor.close(); Overlay.look(); }

    /** The phone locks or opens: the app's windows change their place. */
    private final BroadcastReceiver screen = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) { Overlay.look(); }
    };

    @Override public void onCreate() {
        super.onCreate();
        IntentFilter when = new IntentFilter(Intent.ACTION_SCREEN_OFF);
        when.addAction(Intent.ACTION_SCREEN_ON);
        when.addAction(Intent.ACTION_USER_PRESENT);
        registerReceiver(screen, when);
    }
}
