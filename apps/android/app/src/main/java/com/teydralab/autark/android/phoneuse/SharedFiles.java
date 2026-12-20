// Android gate and short on-phone audit for the shared-storage file protocol.
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.*;
import com.teydralab.autark.android.MainActivity;
import com.teydralab.autark.android.PhoneUseAsk;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;
import java.io.File;
import java.io.IOException;
import java.nio.file.*;
import java.util.Map;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

public final class SharedFiles {
    private static final int NOTICE = 4111;
    private static final String TITLE = "Shared files";
    private final Context app;
    private final String device;
    // 6A1 (Clara #53 "open the two videos directly on the phone, I can't find them"): a pushed photo, video or song is
    // handed to Android's media scan, so the gallery and music apps list it at once – Android 10 and older index a
    // file written by path only on their next full scan.
    private final FileTransfer files;
    private final AtomicBoolean stopped = new AtomicBoolean();
    private final ThreadPoolExecutor worker = new ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS,
        new ArrayBlockingQueue<>(8), task -> { Thread thread = new Thread(task, "autark-shared-files"); thread.setDaemon(true); return thread; });
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final Runnable cleanup = new Runnable() {
        @Override public void run() {
            if (stopped.get()) return;
            try { worker.execute(() -> { if (!approved(app, device) || !permission(app)) files.clear(true); else files.sweep(); }); }
            catch (RejectedExecutionException ignored) {}
            timer.postDelayed(this, 15_000);
        }
    };
    private final boolean site;
    private boolean swept;
    private long observedGrant;

    SharedFiles(Context app, String device) {
        this.app = app; this.device = device; site = available(app);
        files = new FileTransfer(SystemClock::elapsedRealtime, file -> android.media.MediaScannerConnection.scanFile(app, new String[] { file.toString() }, null, null));
        if (site) timer.postDelayed(cleanup, 15_000);
    }

    public static boolean available(Context context) {
        try {
            return context.getPackageManager().getActivityInfo(new ComponentName(context, FilesDisclosure.class), 0).enabled;
        } catch (PackageManager.NameNotFoundException missing) { return false; }
    }

    static boolean permission(Context app) {
        if (!Environment.MEDIA_MOUNTED.equals(Environment.getExternalStorageState())) return false;
        if (Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
        if (Build.VERSION.SDK_INT >= 29 && !Environment.isExternalStorageLegacy()) return false;
        return app.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED &&
               app.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private static SharedPreferences prefs(Context app) { return app.getSharedPreferences("shared_file_access", Context.MODE_PRIVATE); }
    private static long grant(Context app, String device) { return prefs(app).getLong("grant:" + device, 0); }
    static boolean approved(Context app, String device) { return grant(app, device) != 0; }
    static boolean set(Context app, String device, boolean on) {
        return prefs(app).edit().putLong("grant:" + device, on ? System.currentTimeMillis() : 0).commit();
    }
    static String activity(Context app, String device) { return prefs(app).getString("log:" + device, "No file requests yet."); }
    private static synchronized void audit(Context app, String device, String action, String path, String by, String outcome) {
        String line = java.text.DateFormat.getDateTimeInstance().format(new java.util.Date()) + " · "
            + clean(by, 60) + " · " + clean(action, 16) + " " + clean(path, 130) + " · " + outcome;
        String old = prefs(app).getString("log:" + device, "");
        String[] recent = old.split("\n", 20);
        StringBuilder next = new StringBuilder(line);
        for (int i = 0; i < Math.min(19, recent.length) && !recent[i].isEmpty(); i++) next.append('\n').append(recent[i]);
        prefs(app).edit().putString("log:" + device, next.toString()).apply();
    }
    private static String clean(String value, int max) {
        if (value == null) return "";
        return value.substring(0, Math.min(value.length(), max)).replaceAll("[\\p{C}\\p{Zl}\\p{Zp}]", " ");
    }

    public static void open(Activity activity, String device) {
        if (available(activity) && device != null)
            activity.startActivity(new Intent(activity, FilesDisclosure.class).putExtra("device", device));
    }

    static void cancel(Context app) {
        NotificationManager manager = app.getSystemService(NotificationManager.class);
        if (manager != null) manager.cancel(NOTICE);
    }

    private void prompt() {
        MainActivity.offerSharedFiles(device);
        PendingIntent open = PendingIntent.getActivity(app, NOTICE, new Intent(app, FilesDisclosure.class)
            .putExtra("device", device).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PhoneUseAsk.post(app, NOTICE, PhoneUseAsk.builder(app).setContentTitle("Let the AI access shared files")
            .setContentText("Review what Autark can read and add before you allow it.").setContentIntent(open).build());
    }

    void request(Map<String, Object> request, PageLink.Reply reply) {
        if (!site) {
            reply.error("unavailable", "Shared files need the website build of Autark for Android. The Google Play build cannot use them.");
            return;
        }
        try { worker.execute(() -> handle(request, reply)); }
        catch (RejectedExecutionException busy) { reply.error("unavailable", "The phone's file service is busy or stopped. Try again."); }
    }

    private void handle(Map<String, Object> request, PageLink.Reply reply) {
        Object input = request.get("args");
        @SuppressWarnings("unchecked") Map<String, Object> args = input instanceof Map ? (Map<String, Object>) input : Json.map();
        String action = Json.str(args, "action"), path = Json.str(args, "path"), by = Json.str(request, "by");
        long token = grant(app, device);
        if (token != observedGrant) { files.clear(true); observedGrant = token; }
        String outcome = "ok";
        try {
            if (stopped.get() || !reply.connected()) throw new FileTransfer.Refused("cancelled", "The phone link closed.");
            if (token == 0 || !permission(app)) {
                if ("list".equals(action) || "pull".equals(action) || "push".equals(action)) prompt();
                throw new FileTransfer.Refused("off", "Files are off. Ask the person to tap the phone notification or open Autark → Settings → Devices → Shared files, then approve. Do not turn it on for them.");
            }
            File cache = app.getExternalCacheDir();
            Path base = cache == null ? null : cache.toPath().resolve("autark-shared-files");
            Path staging = base == null ? null : base.resolve(java.util.UUID.nameUUIDFromBytes(device.getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString())
                .resolve(Long.toString(token));
            if (!swept && base != null) { swept = true; sweepOld(base); }
            reply.result(files.call(reply.peer(), args, Environment.getExternalStorageDirectory().toPath(), staging,
                () -> !stopped.get() && reply.connected() && grant(app, device) == token && permission(app), reply::connected));
        } catch (FileTransfer.Refused refused) {
            outcome = refused.code; reply.error(refused.code, refused.getMessage());
        } catch (FileAlreadyExistsException exists) {
            outcome = "conflict"; reply.error("conflict", "A file already exists there. Choose a new name.");
        } catch (IOException | RuntimeException error) {
            outcome = "failed"; reply.error("conflict", "The phone could not open or copy that file. Check the path, free space and permission.");
        } finally {
            // Internal chunks are not user commands. Log requests plus their final outcomes, never bytes or hashes.
            if ("list".equals(action) || "pull".equals(action) || "push".equals(action) || "finish".equals(action) || "abort".equals(action) || "pause".equals(action))
                audit(app, device, action, path, by, outcome);
        }
    }

    private static void sweepOld(Path staging) {
        long cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000;
        try (java.util.stream.Stream<Path> old = Files.walk(staging, 3)) {
            for (Path part : old.filter(p -> p.getFileName().toString().endsWith(".part")).toArray(Path[]::new))
                if (Files.getLastModifiedTime(part).toMillis() < cutoff) Files.deleteIfExists(part);
        } catch (IOException ignored) { /* missing cache or cleaned by Android */ }
    }

    void stop() {
        stopped.set(true);
        timer.removeCallbacks(cleanup);
        worker.shutdownNow();
        files.clear(false);
    }
}
