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

/**
 * The emulator test's way in (build type phonepc; no store and no website carries it): takes one shell line per start, runs it in the
 * phone's Linux and leaves its output in a file. What a person gets is PhonePcService, which starts Autark's runtime and no lines.
 * Owns: the notice, the wake lock while something runs, and per command logs/<name>.log and logs/<name>.exit.
 * Never: is reachable for another app (not exported), or runs a line on the main thread.
 */
public final class TestShellService extends Service {
    static final String COMMAND = "command";
    static final String NAME = "name";
    private static final String CHANNEL = "phonepc-test";
    private static final int NOTICE = 7302;

    private final ExecutorService work = Executors.newCachedThreadPool();
    private int running;
    private LinuxHome home;
    private PowerManager.WakeLock awake;

    @Override public void onCreate() {
        super.onCreate();
        // This disposable emulator host stands in for a listed company in files-app.sh.
        getSharedPreferences(Hosts.prefs(0), MODE_PRIVATE).edit().putString(HostedPc.COMPANY, "probe").apply();
        try { home = AndroidPhone.linux(this, 0); } catch (IOException e) { throw new IllegalStateException(e); }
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
        if (command == null || name == null || !name.matches("[a-z0-9-]{1,40}")) { if (idle()) stopSelf(startId); return START_NOT_STICKY; }
        begin();
        work.execute(() -> {
            try { run(command, name); }
            finally { end(startId); }
        });
        return START_NOT_STICKY;
    }

    // Counting and the lock are one step: a line that begins while the last one ends keeps the phone awake.
    @android.annotation.SuppressLint("WakelockTimeout") // a line runs as long as it runs; the test ends the app
    private synchronized void begin() { running++; awake.acquire(); }
    private synchronized void end(int startId) { if (--running == 0) { awake.release(); stopSelf(startId); } }
    private synchronized boolean idle() { return running == 0; }

    private void run(String command, String name) {
        File log = new File(home.logs, name + ".log");
        File exit = new File(home.logs, name + ".exit");
        exit.delete();
        String code;
        try {
            prepare();
            code = String.valueOf(home.run(Arrays.asList("/bin/sh", "-c", command), log));
        } catch (IOException | InterruptedException | RuntimeException e) {
            StringWriter text = new StringWriter();
            e.printStackTrace(new PrintWriter(text, true));
            append(log, text.toString());
            code = "failed";
        }
        append(exit, code + "\n");
    }

    /** As PcRun does it: no connection is a pause, no failure. An app started a moment ago was told there is no network while the Wi-Fi was up (Android 16, 29.12.2026). */
    private void prepare() throws IOException, InterruptedException {
        for (long until = System.nanoTime() + 60_000_000_000L;; Thread.sleep(2_000)) {
            try { home.prepare((step, done, total) -> { }); return; }
            catch (LinuxFailure e) { if (e.reason != LinuxFailure.Reason.OFFLINE || System.nanoTime() > until) throw e; }
        }
    }

    private static void append(File file, String text) {
        try { Files.write(file.toPath(), text.getBytes(StandardCharsets.UTF_8), java.nio.file.StandardOpenOption.CREATE, java.nio.file.StandardOpenOption.APPEND); }
        catch (IOException e) { android.util.Log.w("PhonePc", "cannot write " + file, e); }
    }

    @Override public void onDestroy() { work.shutdownNow(); if (awake.isHeld()) awake.release(); super.onDestroy(); }
    @Override public IBinder onBind(Intent intent) { return null; }
}
