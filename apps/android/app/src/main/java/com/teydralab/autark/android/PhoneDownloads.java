// Owns: saving a file from the page into the phone's Downloads (B-084 decision 11) – the port's 'download' chunks
// (base64, in seq order, ≤ 25 MB) collected in a cache file, and the PC's stored files (a same-origin /files/<sha256>
// address the page asks for with the port's 'save', or the WebView hands its DownloadListener), fetched from the local
// entrance with the WebView's own cookie (the gate) by FileFetch, which goes on by itself after a lost connection. The
// finished file goes to MediaStore Downloads (Android 10+, no permission) or the app's Downloads folder (8–9), then one
// short toast "Saved to Downloads: <name>" and the 'saved' answer to the page; a fetched file says "Saving <name>…" at
// the tap ("Already saving <name>…" while it runs). Never: fetches another origin, saves a part of a file, keeps a copy
// in the cache, or asks for a storage permission. A fetch holds the application, never the activity (it may run 2.5
// minutes past a closed screen); leaving a company's origin (another company, a Forget) ends its fetches without a toast,
// and each start removes cache files an ended process left (FileFetch.sweep).
package com.teydralab.autark.android;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.widget.Toast;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.MalformedURLException;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

final class PhoneDownloads {
    /** The file is in Downloads under this name (main thread). */
    interface Saved { void saved(String name); }

    static final long LIMIT = 25L * 1024 * 1024;
    private static final String TAG = "AutarkDownloads";
    private static final ExecutorService DISK = Executors.newSingleThreadExecutor();
    /** The fetches' tries and the pauses between them: a stalled one never holds up DISK. */
    private static final ScheduledExecutorService NET = Executors.newScheduledThreadPool(4);
    private static final FileFetch FETCH = new FileFetch(LIMIT, () -> System.nanoTime() / 1_000_000,
            (delay, task) -> NET.schedule(task, delay, TimeUnit.MILLISECONDS));
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private final Context app;
    private final Saved saved;
    private File part;
    private OutputStream out;
    private long size;
    private int seq;

    PhoneDownloads(Activity activity, Saved saved) {
        this.app = activity.getApplicationContext();
        this.saved = saved;
    }

    /** The app shows `origin` now (null: none): every fetch of another origin ends, without a word (main thread). */
    static void keepOnly(String origin) {
        int ended = FETCH.cancel(url -> origin == null || !ConnectionAddress.sameOrigin(origin, url.toString()));
        if (ended > 0) Log.i(TAG, ended + " fetch(es) of another company ended");
    }

    /** The phone forgot the company at `origin`: its fetches end, without a word. */
    static void stopFrom(String origin) {
        int ended = FETCH.cancel(url -> ConnectionAddress.sameOrigin(origin, url.toString()));
        if (ended > 0) Log.i(TAG, ended + " fetch(es) of a forgotten company ended");
    }

    /** At the app's start: the cache files an ended process left (older than FileFetch.STALE_MS) go, off the main thread. */
    static void sweep(Context context) {
        File cache = context.getApplicationContext().getCacheDir();
        DISK.execute(() -> {
            int gone = FileFetch.sweep(cache, System.currentTimeMillis());
            if (gone > 0) Log.i(TAG, gone + " old cache file(s) removed");
        });
    }

    /** One 'download' chunk from the port (main thread); seq 0 starts a file, last finishes it. */
    void chunk(String name, String mime, String data, boolean last, int at) {
        byte[] bytes;
        try { bytes = Base64.decode(data == null ? "" : data, Base64.DEFAULT); } catch (IllegalArgumentException error) { bytes = null; }
        byte[] chunk = bytes;
        DISK.execute(() -> {
            try {
                if (at == 0) { drop(); part = File.createTempFile("download", ".part", app.getCacheDir()); out = new FileOutputStream(part); size = 0; seq = 0; }
                if (out == null || at != seq || chunk == null) throw new IOException("A part of the file was missing.");
                size += chunk.length;
                if (size > LIMIT) throw new IOException("The file is larger than 25 MB.");
                out.write(chunk);
                seq++;
                if (!last) return;
                out.close(); out = null;
                File done = part; part = null;
                finish(app, done, name, mime, saved);
            } catch (IOException error) {
                drop();
                failed(app, error);
            }
        });
    }

    /** A link from the WebView's DownloadListener, named by what the PC says about it. False when it is no stored file here. */
    static boolean fetch(Activity activity, String origin, String url, String disposition, String mime, Saved saved) {
        return save(activity, origin, url, URLUtil.guessFileName(url, disposition, mime), mime, saved);
    }

    /** Saves the stored file at the same-origin address `url` (/files/<sha256>) as `name` (main thread); false when it is not one. */
    static boolean save(Activity activity, String origin, String url, String name, String mime, Saved saved) {
        String path = url == null ? null : Uri.parse(url).getPath();
        if (origin == null || path == null || !ConnectionAddress.sameOrigin(origin, url) || !path.matches("/files/[0-9a-f]{64}")) return false;
        URL address;
        try { address = new URL(url); } catch (MalformedURLException error) { return false; }
        String shown = clean(name);
        Context app = activity.getApplicationContext(); // the fetch outlives a closed screen: it never holds the activity
        boolean started = FETCH.start(address, path.substring("/files/".length()), () -> CookieManager.getInstance().getCookie(url),
                app.getCacheDir(), (line) -> Log.i(TAG, line), new FileFetch.End() {
            @Override public void whole(File file, String type, Runnable release) {
                DISK.execute(() -> {
                    try { finish(app, file, shown, mime == null || mime.isEmpty() ? type : mime, saved); }
                    catch (IOException | RuntimeException error) { failed(app, error); }
                    finally { release.run(); }
                });
            }
            @Override public void refused(String reason) { toast(app, "The file was not saved. " + reason, Toast.LENGTH_SHORT); }
            @Override public void lost() { toast(app, "Not saved: " + shown + ". The connection to your PC was lost. Tap the file to try again.", Toast.LENGTH_LONG); }
        });
        toast(app, (started ? "Saving " : "Already saving ") + shown + "…", Toast.LENGTH_SHORT);
        return true;
    }

    /** Ends a half-received file of the port's chunks (page reloaded, port closed); a fetch goes on without the page. */
    void cancel() { DISK.execute(this::drop); }

    private void drop() {
        try { if (out != null) out.close(); } catch (IOException ignored) { /* the cache file goes anyway */ }
        out = null;
        if (part != null && !part.delete()) Log.w(TAG, "cache file left");
        part = null;
    }

    /** Disk thread: moves the cache file into Downloads, then the toast and the page's answer. */
    private static void finish(Context app, File done, String name, String mime, Saved saved) throws IOException {
        String clean = clean(name);
        String type = mime == null || mime.isEmpty() ? "application/octet-stream" : mime;
        try (InputStream in = new FileInputStream(done)) {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, clean);
                values.put(MediaStore.Downloads.MIME_TYPE, type);
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri target = app.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (target == null) throw new IOException("Downloads is not available.");
                try (OutputStream file = app.getContentResolver().openOutputStream(target)) {
                    if (file == null) throw new IOException("Downloads is not available.");
                    copy(in, file, LIMIT);
                } catch (IOException error) { app.getContentResolver().delete(target, null, null); throw error; }
                values.clear();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                app.getContentResolver().update(target, values, null, null);
            } else {
                File folder = app.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (folder == null || !(folder.isDirectory() || folder.mkdirs())) throw new IOException("Downloads is not available.");
                File target = new File(folder, clean);
                for (int n = 1; target.exists(); n++) target = new File(folder, n + "-" + clean);
                try (OutputStream file = new FileOutputStream(target)) { copy(in, file, LIMIT); }
                clean = target.getName();
            }
        } finally {
            if (!done.delete()) Log.w(TAG, "cache file left");
        }
        String shown = clean;
        Log.i(TAG, "saved " + shown);
        MAIN.post(() -> {
            Toast.makeText(app, "Saved to Downloads: " + shown, Toast.LENGTH_SHORT).show();
            saved.saved(shown);
        });
    }

    private static void failed(Context app, Exception error) {
        Log.w(TAG, "download failed", error);
        String reason = error.getMessage() == null ? "" : " " + error.getMessage();
        toast(app, "The file was not saved." + reason, Toast.LENGTH_SHORT);
    }

    /** The page asked for a file this phone cannot fetch now (no PC, another address): the person hears it, not nothing. */
    static void notSaved(Activity activity) {
        toast(activity.getApplicationContext(), "The file was not saved. Tap the file to try again.", Toast.LENGTH_SHORT);
    }

    /** A toast on the application (shown over whatever screen is up), posted to the main thread. */
    private static void toast(Context app, String text, int length) {
        MAIN.post(() -> Toast.makeText(app, text, length).show());
    }

    private static void copy(InputStream in, OutputStream out, long limit) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        long total = 0;
        for (int read; (read = in.read(buffer)) > 0; ) {
            total += read;
            if (total > limit) throw new IOException("The file is larger than 25 MB.");
            out.write(buffer, 0, read);
        }
    }

    /** A plain file name: no folders, no control characters, at most 120 characters. */
    static String clean(String name) {
        String base = name == null ? "" : name.replaceAll(".*[/\\\\]", "").replaceAll("[\\p{Cntrl}:*?\"<>|]", "_").trim();
        if (base.isEmpty() || base.equals(".") || base.equals("..")) base = "download";
        return base.length() > 120 ? base.substring(base.length() - 120) : base;
    }
}
