// Owns: the add-on's line to Autark. While one of its two switches is on it binds the app's service, so Android keeps the app awake as
// it did while the app had the switches itself, and brings it back after a restart, an update or an end. Never: binds or answers
// an app that is not signed with our key, or wakes one that the person stopped in Android's settings.
package com.teydralab.autark.hand;

import android.annotation.SuppressLint;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.ServiceConnection;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Parcel;
import android.os.RemoteException;
import android.util.Log;

final class Line implements ServiceConnection {
    interface Write { void to(Parcel out); }

    static final String TAG = "AutarkHand";
    static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final long AGAIN_MS = 2_000;
    private static Line line; // main thread

    private final Context context;
    private final Runnable again = this::bind;
    /** Anybody can send it: it says only that a look is worth it now, and bind() looks for itself. */
    private final BroadcastReceiver awake = new BroadcastReceiver() {
        @Override public void onReceive(Context from, Intent intent) { bind(); }
    };
    private volatile IBinder app;
    private boolean bound;

    @SuppressLint("UnspecifiedRegisterReceiverFlag") // Android 12 and older have no such flag
    private Line(Context context) {
        this.context = context.getApplicationContext();
        IntentFilter when = new IntentFilter(HandCode.AWAKE);
        if (Build.VERSION.SDK_INT >= 33) this.context.registerReceiver(awake, when, Context.RECEIVER_EXPORTED);
        else this.context.registerReceiver(awake, when);
    }

    /** A switch went on or off. Main thread. */
    static void changed(Context context) {
        if (line == null) line = new Line(context);
        boolean on = Hand.now != null || Ears.now != null;
        if (line.app != null) tell(HandCode.NOW, Line::state);
        if (on && !line.bound) line.bind();
        if (!on) { MAIN.removeCallbacks(line.again); line.leave(); }
    }

    static void state(Parcel out) {
        out.writeInt(Hand.now != null ? 1 : 0);
        out.writeInt(Ears.now != null ? 1 : 0);
    }

    /** False: it did not go out. */
    static boolean tell(int code, Write write) {
        Line now = line;
        IBinder app = now == null ? null : now.app;
        if (app == null) return false;
        Parcel out = Parcel.obtain();
        try {
            if (write != null) write.to(out);
            return app.transact(code, out, null, IBinder.FLAG_ONEWAY);
        } catch (RemoteException | RuntimeException gone) { // too large, or the app just ended
            Log.w(TAG, "not told " + code + ": " + gone.getClass().getSimpleName());
            return false;
        }
        finally { out.recycle(); }
    }

    private void bind() {
        MAIN.removeCallbacks(again);
        if (bound || Hand.now == null && Ears.now == null) return;
        if (context.getPackageManager().checkSignatures(context.getPackageName(), BuildConfig.APP) == PackageManager.SIGNATURE_MATCH && !stopped()) {
            int flags = Context.BIND_AUTO_CREATE | Context.BIND_IMPORTANT;
            if (Build.VERSION.SDK_INT >= 29) flags |= Context.BIND_INCLUDE_CAPABILITIES;
            if (Build.VERSION.SDK_INT >= 34) flags |= Context.BIND_ALLOW_ACTIVITY_STARTS;
            try { bound = context.bindService(new Intent(HandCode.ACTION).setPackage(BuildConfig.APP), this, flags); }
            catch (RuntimeException refused) { Log.w(TAG, "not bound: " + refused.getClass().getSimpleName()); }
            if (!bound) release();
        }
        if (!bound) MAIN.postDelayed(again, AGAIN_MS * 15); // the app is not there now, an update replaces it, or it is stopped
    }

    /** The person ended the app for good ("Force stop"): binding would start it again. It runs when they open it, and says AWAKE then. */
    private boolean stopped() {
        try { return (context.getPackageManager().getApplicationInfo(BuildConfig.APP, 0).flags & ApplicationInfo.FLAG_STOPPED) != 0; }
        catch (PackageManager.NameNotFoundException none) { return true; }
    }

    private void release() { try { context.unbindService(this); } catch (RuntimeException none) { /* was not bound */ } }

    private void leave() {
        app = null;
        Frames.clear();
        if (bound) { bound = false; release(); }
    }

    @Override public void onServiceConnected(ComponentName name, IBinder service) {
        app = service;
        tell(HandCode.HELLO, (out) -> { out.writeStrongBinder(new Door(context)); out.writeInt(HandCode.VERSION); state(out); });
    }

    /** The app ended; Android starts it again for this line. */
    @Override public void onServiceDisconnected(ComponentName name) { app = null; Frames.clear(); }

    /** An update replaced the app, or the person stopped it: this line is over, a new one follows as soon as bind() may. */
    @Override public void onBindingDied(ComponentName name) { leave(); MAIN.postDelayed(again, AGAIN_MS); }

    @Override public void onNullBinding(ComponentName name) { leave(); MAIN.postDelayed(again, AGAIN_MS * 15); }
}
