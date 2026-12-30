package com.autark.trial;

import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.hardware.display.DisplayManager;
import android.media.MediaRecorder;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Parcel;
import android.util.Log;
import android.view.Display;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.SurfaceControlViewHost;
import android.widget.TextView;
import java.util.Arrays;
import java.util.Locale;

/** What the app does through the door. Each start names one thing to do; the answer stands in the phone's log. */
public final class Work extends Service {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Mike mike = new Mike();
    private IBinder door;
    private SurfaceControlViewHost bubble;

    interface Write { void to(Parcel in); }
    interface Read<T> { T from(Parcel out); }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        String what = intent.getStringExtra("do");
        if (what.equals("mike")) hold(); // while the app is on the screen, else Android gives a service no microphone
        if (door != null && door.isBinderAlive()) { new Thread(() -> run(what)).start(); return START_NOT_STICKY; }
        boolean bound = bindService(new Intent().setComponent(new ComponentName("com.autark.trial.hand", "com.autark.trial.Door")), new ServiceConnection() {
            @Override public void onServiceConnected(ComponentName name, IBinder service) { door = service; new Thread(() -> run(what)).start(); }
            @Override public void onServiceDisconnected(ComponentName name) { door = null; }
        }, Context.BIND_AUTO_CREATE);
        if (!bound) say("the door does not open");
        return START_NOT_STICKY;
    }

    private static void say(String what) { Log.i("TRIAL", "host " + what); }

    private <T> T ask(int code, Write write, Read<T> read) {
        Parcel in = Parcel.obtain(), out = Parcel.obtain();
        try { if (write != null) write.to(in); door.transact(code, in, out, 0); out.setDataPosition(0); return read.from(out); }
        catch (android.os.RemoteException error) { throw new IllegalStateException(error); }
        finally { in.recycle(); out.recycle(); }
    }

    private void run(String what) {
        try {
            if (what.equals("state")) say("accessibility in the add-on: " + ask(Door.STATE, null, Parcel::readInt));
            if (what.equals("speed")) speed();
            if (what.equals("bubble")) bubble();
            if (what.equals("mike")) say("mike: host " + mike.start(MediaRecorder.AudioSource.VOICE_RECOGNITION) + ", hand " + ask(Door.MIKE, null, Parcel::readString));
            if (what.equals("heard")) say("heard: host " + mike.silenced() + ", hand " + ask(Door.HEARD, null, Parcel::readString));
        } catch (Throwable error) { Log.e("TRIAL", "host " + what + " failed", error); }
    }

    /** The whole way from here against the add-on's own part of it: the difference is what two apps cost. */
    private void speed() {
        for (int kind : new int[] {Door.READ, Door.TAP}) {
            double[] whole = new double[30], own = new double[30]; int[] size = new int[1];
            for (int round = 0; round < 30; round++) {
                int at = round; long from = System.nanoTime();
                ask(kind, (in) -> { in.writeInt(700); in.writeInt(120); }, (out) -> { size[0] = out.readInt(); own[at] = out.readLong() / 1e6; return null; });
                whole[round] = (System.nanoTime() - from) / 1e6;
            }
            Arrays.sort(whole); Arrays.sort(own);
            say(String.format(Locale.ROOT, "%s x30 (%d): whole median %.2f ms, slowest %.2f; in the add-on median %.2f ms, slowest %.2f",
                kind == Door.READ ? "read" : "tap", size[0], whole[15], whole[29], own[15], own[29]));
        }
    }

    private void bubble() {
        IBinder token = ask(Door.FRAME, (in) -> in.writeInt(240), Parcel::readStrongBinder);
        if (token == null) { say("bubble: no token"); return; }
        main.post(() -> {
            try {
                Display display = getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY);
                Context here = createDisplayContext(display);
                TextView view = new TextView(here);
                view.setText("A"); view.setTextSize(40); view.setGravity(Gravity.CENTER); view.setTextColor(Color.WHITE); view.setBackgroundColor(0xff0078b8);
                view.setOnTouchListener((is, touch) -> {
                    if (touch.getAction() == MotionEvent.ACTION_DOWN) {
                        is.setBackgroundColor(0xff2e7d32);
                        say("bubble touched, locked=" + getSystemService(KeyguardManager.class).isKeyguardLocked());
                    }
                    return true;
                });
                bubble = new SurfaceControlViewHost(here, display, token);
                bubble.setView(view, 240, 240);
                ask(Door.PICTURE, (in) -> bubble.getSurfacePackage().writeToParcel(in, 0), (out) -> null);
                say("bubble: picture handed over");
            } catch (Throwable error) { Log.e("TRIAL", "host bubble failed", error); }
        });
    }

    private void hold() {
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("trial", "Trial", NotificationManager.IMPORTANCE_LOW));
        startForeground(1, new Notification.Builder(this, "trial").setSmallIcon(android.R.drawable.ic_btn_speak_now).setContentTitle("Trial").build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
    }
}
