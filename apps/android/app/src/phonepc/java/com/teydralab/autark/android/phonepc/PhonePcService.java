package com.teydralab.autark.android.phonepc;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import com.teydralab.autark.android.AppNotices;
import java.io.File;
import java.io.IOException;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Runs programs in the phone's Linux while Autark is not on the screen: a foreground service, because Android ends an app's child
 * processes soon after the app itself is no longer in front. In this first stage (build type phonepc, no store and no website
 * carries it) it takes one shell line per start and leaves its output in a file; the next stage starts Autark's runtime with it.
 * Owns: the notice, the wake lock while something runs, and per command logs/<name>.log and logs/<name>.exit.
 * Never: is reachable for another app (not exported), or runs a line on the main thread.
 */
public final class PhonePcService extends Service {
    static final String COMMAND = "command";
    static final String NAME = "name";
    private static final String CHANNEL = "phonepc";
    private static final int NOTICE = 7301;

    private final ExecutorService work = Executors.newCachedThreadPool();
    private final AtomicInteger running = new AtomicInteger();
    private LinuxHome home;
    private PowerManager.WakeLock awake;

    @Override public void onCreate() {
        super.onCreate();
        try { home = AndroidPhone.linux(this); } catch (IOException e) { throw new IllegalStateException(e); }
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL, "Autark on this phone", NotificationManager.IMPORTANCE_LOW));
        awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "autark:phonepc");
        awake.setReferenceCounted(false);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        Notification notice = AppNotices.branded(new Notification.Builder(this, CHANNEL))
            .setContentTitle("Autark is working on this phone").setOngoing(true).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(NOTICE, notice);
        String command = intent == null ? null : intent.getStringExtra(COMMAND);
        String name = intent == null ? null : intent.getStringExtra(NAME);
        if (command == null || name == null || !name.matches("[a-z0-9-]{1,40}")) { if (running.get() == 0) stopSelf(startId); return START_NOT_STICKY; }
        running.incrementAndGet();
        awake.acquire(60 * 60_000L);
        work.execute(() -> {
            try { run(command, name); }
            finally { if (running.decrementAndGet() == 0) { awake.release(); stopSelf(startId); } }
        });
        return START_NOT_STICKY;
    }

    private void run(String command, String name) {
        File log = new File(home.logs, name + ".log");
        File exit = new File(home.logs, name + ".exit");
        exit.delete();
        String code;
        try {
            home.prepare((step, done, total) -> { });
            code = String.valueOf(home.run(Arrays.asList("/bin/sh", "-c", command), log));
        } catch (IOException | InterruptedException | RuntimeException e) {
            StringWriter text = new StringWriter();
            e.printStackTrace(new PrintWriter(text, true));
            append(log, text.toString());
            code = "failed";
        }
        append(exit, code + "\n");
    }

    private static void append(File file, String text) {
        try { Files.write(file.toPath(), text.getBytes(StandardCharsets.UTF_8), java.nio.file.StandardOpenOption.CREATE, java.nio.file.StandardOpenOption.APPEND); }
        catch (IOException e) { android.util.Log.w("PhonePc", "cannot write " + file, e); }
    }

    @Override public void onDestroy() { work.shutdownNow(); if (awake.isHeld()) awake.release(); super.onDestroy(); }
    @Override public IBinder onBind(Intent intent) { return null; }
}
