// Android gate and short on-phone audit for shared storage: files that agents copy (FileTransfer) and synced folders (FolderFiles).
// Each has its own approval of the owner, because a synced folder also replaces and deletes.
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.*;
import com.teydralab.autark.android.AgentsHere;
import com.teydralab.autark.android.MainActivity;
import com.teydralab.autark.android.OldFiles;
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
    /** What the owner approves, each on its own: agents copy files, linked PCs keep folders in sync. */
    static final String FILES = "grant:", FOLDERS = "folders:";
    private final Context app;
    private final String device;
    // 6A1 (Clara #53 "open the two videos directly on the phone, I can't find them"): a pushed photo, video or song is
    // handed to Android's media scan, so the gallery and music apps list it at once – Android 10 and older index a
    // file written by path only on their next full scan.
    private final FileTransfer files;
    private final AtomicBoolean stopped = new AtomicBoolean();
    private final ThreadPoolExecutor worker = worker("autark-shared-files"), folderWorker = worker("autark-synced-folders"); // hashing a large file holds up nobody's copy
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final Runnable cleanup = new Runnable() {
        @Override public void run() {
            if (stopped.get()) return;
            try { worker.execute(() -> { if (!approved(app, FILES, device) || !permission(app)) files.clear(true); else files.sweep(); watch(); }); }
            catch (RejectedExecutionException busy) { timer.postDelayed(this, SWEEP_MS); }
        }
    };
    private static final long SWEEP_MS = 15_000;
    /** Parts an ended process left (<device>/<approval>/<name>.part): a day later they go, after the app's start or before the first request. */
    private static final OldFiles OLD = new OldFiles(24 * 60 * 60_000L, ".part", 3);
    private final boolean site;
    private long observedGrant;

    SharedFiles(Context app, String device) {
        this.app = app; this.device = device; site = available(app);
        files = new FileTransfer(SystemClock::elapsedRealtime, file -> android.media.MediaScannerConnection.scanFile(app, new String[] { file.toString() }, null, null));
    }

    /** After each request and each sweep (the worker): a copy under way is looked after until it ends. Without one nothing runs –
     *  this woke the app every 15 s, day and night (task 2.1.171). */
    private void watch() {
        timer.removeCallbacks(cleanup);
        if (files.open() && !stopped.get()) timer.postDelayed(cleanup, SWEEP_MS);
    }

    private static ThreadPoolExecutor worker(String name) {
        return new ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS,
            new ArrayBlockingQueue<>(8), task -> { Thread thread = new Thread(task, name); thread.setDaemon(true); return thread; });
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
    private static long grant(Context app, String what, String device) { return prefs(app).getLong(what + device, 0); }
    static boolean approved(Context app, String what, String device) { return grant(app, what, device) != 0; }
    /** Whether any company may use shared files here (AgentsHere). */
    public static boolean any(Context app) {
        if (!available(app)) return false;
        for (Map.Entry<String, ?> kept : prefs(app).getAll().entrySet()) // the other keys are the logs
            if (kept.getValue() instanceof Long && (Long) kept.getValue() != 0) return true;
        return false;
    }
    static boolean set(Context app, String what, String device, boolean on) {
        boolean saved = prefs(app).edit().putLong(what + device, on ? System.currentTimeMillis() : 0).commit();
        AgentsHere.tell();
        return saved;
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

    public static void cancel(Context app) {
        NotificationManager manager = app.getSystemService(NotificationManager.class);
        if (manager != null) manager.cancel(NOTICE);
    }

    private void prompt(String title, String text) {
        MainActivity.offerSharedFiles(device, title);
        PendingIntent open = PendingIntent.getActivity(app, NOTICE, new Intent(app, FilesDisclosure.class)
            .putExtra("device", device).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PhoneUseAsk.post(app, NOTICE, PhoneUseAsk.builder(app).setContentTitle(title)
            .setContentText(text).setContentIntent(open).build());
    }

    void request(Map<String, Object> request, PageLink.Reply reply) {
        if (!site) {
            reply.error("unavailable", "Shared files need the website build of Autark for Android. The Google Play build cannot use them.");
            return;
        }
        boolean folder = request.get("args") instanceof Map && "folder".equals(((Map<?, ?>) request.get("args")).get("action"));
        try { if (folder) folderWorker.execute(() -> handleFolder(request, reply)); else worker.execute(() -> handle(request, reply)); }
        catch (RejectedExecutionException busy) { reply.error("unavailable", "The phone's file service is busy or stopped. Try again."); }
    }

    private void handle(Map<String, Object> request, PageLink.Reply reply) {
        Object input = request.get("args");
        @SuppressWarnings("unchecked") Map<String, Object> args = input instanceof Map ? (Map<String, Object>) input : Json.map();
        String action = Json.str(args, "action"), path = Json.str(args, "path"), by = Json.str(request, "by");
        long token = grant(app, FILES, device);
        if (token != observedGrant) { files.clear(true); observedGrant = token; }
        String outcome = "ok";
        try {
            if (stopped.get() || !reply.connected()) throw new FileTransfer.Refused("cancelled", "The phone link closed.");
            if (token == 0 || !permission(app)) {
                if ("list".equals(action) || "pull".equals(action) || "push".equals(action))
                    prompt("Let the AI access shared files", "Review what Autark can read and add before you allow it.");
                throw new FileTransfer.Refused("off", "Files are off. Ask the person to tap the phone notification or open Autark → Settings → Devices → Shared files, then approve. Do not turn it on for them.");
            }
            File parts = parts(app);
            Path base = parts == null ? null : parts.toPath();
            Path staging = base == null ? null : base.resolve(java.util.UUID.nameUUIDFromBytes(device.getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString())
                .resolve(Long.toString(token));
            sweep(app); // before a copy may take a part up again
            reply.result(files.call(reply.peer(), args, Environment.getExternalStorageDirectory().toPath(), staging,
                () -> !stopped.get() && reply.connected() && grant(app, FILES, device) == token && permission(app), reply::connected));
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
            watch();
        }
    }

    /** One step of a synced folder. Only setting one up asks the owner; the regular looks rest quietly until it is allowed. */
    private void handleFolder(Map<String, Object> request, PageLink.Reply reply) {
        @SuppressWarnings("unchecked") Map<String, Object> args = (Map<String, Object>) request.get("args");
        boolean setUp = "root".equals(Json.str(args, "do"));
        String outcome = "ok";
        try {
            if (stopped.get() || !reply.connected()) throw new FileTransfer.Refused("cancelled", "The phone link closed.");
            boolean approved = approved(app, FOLDERS, device);
            if (!approved || !permission(app)) {
                if (setUp) prompt("Let your PCs keep folders in sync", "Review what they can change on this phone before you allow it.");
                throw new FileTransfer.Refused("off", (approved ? "Android's access to all files is off for Autark on the phone." : "Synced folders are not allowed on the phone.")
                    + " Its owner allows them there: Autark → Settings → Devices → Shared files → Synced folders. Do not do it for them.");
            }
            reply.result(FolderFiles.call(args, Environment.getExternalStorageDirectory().toPath(),
                () -> !stopped.get() && reply.connected() && approved(app, FOLDERS, device) && permission(app)));
        } catch (FileTransfer.Refused refused) {
            outcome = refused.code; reply.error(refused.code, refused.getMessage());
        } catch (IOException | RuntimeException error) {
            outcome = "failed"; reply.error("conflict", "The phone could not read or change that folder. Check the path, free space and permission.");
        } finally {
            if (setUp) audit(app, device, "sync folder", Json.str(args, "path"), Json.str(request, "by"), outcome);
        }
    }

    /** Where unfinished copies lie; null while the storage is not mounted. */
    private static File parts(Context app) {
        File cache = app.getExternalCacheDir();
        return cache == null ? null : new File(cache, "autark-shared-files");
    }

    /** Old parts of an ended process go (MainActivity.tidy, and the first request of a process). */
    public static void sweep(Context app) { OLD.once(parts(app), System.currentTimeMillis()); }

    void stop() {
        stopped.set(true);
        timer.removeCallbacks(cleanup);
        worker.shutdownNow();
        folderWorker.shutdownNow();
        files.clear(false);
    }
}
