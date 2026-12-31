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
import android.util.Log;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityEvent;
import com.teydralab.autark.android.CallWatch;
import com.teydralab.autark.hand.HandCode;
import java.util.ArrayList;
import java.util.List;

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
                case HandCode.POSTED: {
                    String key = in.readString();
                    StatusBarNotification one = in.readTypedObject(StatusBarNotification.CREATOR);
                    run(() -> { if (ears) CallWatch.posted(getApplicationContext(), one == null ? notice(key) : one); });
                    return true;
                }
                case HandCode.REMOVED: { String key = in.readString(); run(() -> { if (ears) CallWatch.removed(getApplicationContext(), key); }); return true; }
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
        if (ears) CallWatch.on(getApplicationContext(), shown());
        else CallWatch.off(getApplicationContext());
    }

    /** Those on now, one by one: together they can be more than Android carries at a time. Null: Android did not say. */
    private static List<StatusBarNotification> shown() {
        String[] keys = HandDoor.ask(HandCode.NOTICES, HandDoor.NOTHING, (out) -> {
            int count = out.readInt();
            if (count < 0) return null;
            String[] all = new String[count];
            for (int at = 0; at < count; at++) all[at] = out.readString();
            return all;
        }, null);
        if (keys == null) return null;
        List<StatusBarNotification> shown = new ArrayList<>();
        for (String key : keys) shown.add(notice(key));
        return shown;
    }

    /** Null: it is gone by now, or too large even alone. */
    private static StatusBarNotification notice(String key) {
        return HandDoor.ask(HandCode.NOTICE, (in) -> in.writeString(key), (out) -> out.readTypedObject(StatusBarNotification.CREATOR), null);
    }

    /** This app runs: an add-on that did not bind it, because the person had stopped it, does so now and not only at its next look. */
    public static void awake(Context app) {
        try { app.sendBroadcast(new Intent(HandCode.AWAKE).setPackage(HandKit.name(app))); }
        catch (RuntimeException refused) { Log.w("AutarkHand", "not called: " + refused.getClass().getSimpleName()); }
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
