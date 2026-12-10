// Owns: saving a file from the page into the phone's Downloads (B-084 decision 11) – the port's 'download' chunks
// (base64, in seq order, ≤ LIMIT, which the app's 'status' tells the page as saveMax) collected in a cache file. identity-sync P8: a stored file of the company the page reads
// over the link itself, piece by piece, so a lost connection loses nothing (ui/lib/files.ts readOverLink) – the app's
// entrance serves no /files route, and the app fetches nothing of its own. The finished file goes to MediaStore Downloads
// (Android 10+, no permission) or the app's Downloads folder (8–9), then one short toast "Saved to Downloads: <name>"
// and the 'saved' answer to the page. Never: fetches anything, saves a part of a file, keeps a copy in the cache, or asks
// for a storage permission. The first start of a process removes the cache parts an ended process left, never one a running download owns (sweep, PartFiles).
package com.teydralab.autark.android;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.widget.Toast;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class PhoneDownloads {
    /** The file is in Downloads under this name (main thread). */
    interface Saved { void saved(String name); }

    /** The page sends the chunks as they arrive over the link, so a file's size costs disk here, not memory. */
    static final long LIMIT = 100L * 1024 * 1024;
    private static final String TAG = "AutarkDownloads";
    private static final ExecutorService DISK = Executors.newSingleThreadExecutor();
    private final Activity activity;
    private final Saved saved;
    private File part;
    private OutputStream out;
    private long size;
    private int seq;

    PhoneDownloads(Activity activity, Saved saved) {
        this.activity = activity;
        this.saved = saved;
    }

    /** At the app's start, the first of the process (a re-created activity does nothing): the cache parts an ended process left (older than an hour) go, off the main thread. */
    static void sweep(Context context) {
        File cache = context.getApplicationContext().getCacheDir();
        DISK.execute(() -> {
            int gone = PartFiles.sweepOnce(cache, System.currentTimeMillis());
            if (gone > 0) Log.i(TAG, gone + " old cache part(s) removed");
        });
    }

    /** One 'download' chunk from the port (main thread); seq 0 starts a file, last finishes it. */
    void chunk(String name, String mime, String data, boolean last, int at) {
        byte[] bytes;
        try { bytes = Base64.decode(data == null ? "" : data, Base64.DEFAULT); } catch (IllegalArgumentException error) { bytes = null; }
        byte[] chunk = bytes;
        DISK.execute(() -> {
            try {
                if (at == 0) {
                    drop();
                    PartFiles.sweepOnce(activity.getCacheDir(), System.currentTimeMillis()); // before this process' first part, whatever the start did
                    part = File.createTempFile("download", ".part", activity.getCacheDir());
                    PartFiles.begin(part);
                    out = new FileOutputStream(part);
                    size = 0; seq = 0;
                }
                if (out == null || at != seq || chunk == null) throw new IOException("A part of the file was missing.");
                size += chunk.length;
                if (size > LIMIT) throw new IOException("The file is larger than 100 MB.");
                out.write(chunk);
                seq++;
                if (!last) return;
                out.close(); out = null;
                File done = part; part = null;
                finish(activity, done, name, mime, saved);
            } catch (IOException error) {
                drop();
                failed(activity, error);
            }
        });
    }

    /** Ends a half-received file of the port's chunks (page reloaded, port closed). */
    void cancel() { DISK.execute(this::drop); }

    private void drop() {
        try { if (out != null) out.close(); } catch (IOException ignored) { /* the cache file goes anyway */ }
        out = null;
        if (part != null && !part.delete()) Log.w(TAG, "cache file left");
        PartFiles.end(part);
        part = null;
    }

    /** Disk thread: moves the cache file into Downloads, then the toast and the page's answer. */
    private static void finish(Activity activity, File done, String name, String mime, Saved saved) throws IOException {
        String clean = clean(name);
        String type = mime == null || mime.isEmpty() ? "application/octet-stream" : mime;
        try (InputStream in = new FileInputStream(done)) {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, clean);
                values.put(MediaStore.Downloads.MIME_TYPE, type);
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri target = activity.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (target == null) throw new IOException("Downloads is not available.");
                try (OutputStream file = activity.getContentResolver().openOutputStream(target)) {
                    if (file == null) throw new IOException("Downloads is not available.");
                    copy(in, file, LIMIT);
                } catch (IOException error) { activity.getContentResolver().delete(target, null, null); throw error; }
                values.clear();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                activity.getContentResolver().update(target, values, null, null);
            } else {
                File folder = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (folder == null || !(folder.isDirectory() || folder.mkdirs())) throw new IOException("Downloads is not available.");
                File target = new File(folder, clean);
                for (int n = 1; target.exists(); n++) target = new File(folder, n + "-" + clean);
                try (OutputStream file = new FileOutputStream(target)) { copy(in, file, LIMIT); }
                clean = target.getName();
            }
        } finally {
            if (!done.delete()) Log.w(TAG, "cache file left");
            PartFiles.end(done);
        }
        String shown = clean;
        Log.i(TAG, "saved one download"); // never its name: phone.logcat shows Autark's log to the PC
        activity.runOnUiThread(() -> {
            Toast.makeText(activity, "Saved to Downloads: " + shown, Toast.LENGTH_SHORT).show();
            saved.saved(shown);
        });
    }

    private static void failed(Activity activity, Exception error) {
        Log.w(TAG, "download failed", error);
        String reason = error.getMessage() == null ? "" : " " + error.getMessage();
        toast(activity, "The file was not saved." + reason, Toast.LENGTH_SHORT);
    }

    private static void toast(Activity activity, String text, int length) {
        activity.runOnUiThread(() -> Toast.makeText(activity, text, length).show());
    }

    private static void copy(InputStream in, OutputStream out, long limit) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        long total = 0;
        for (int read; (read = in.read(buffer)) > 0; ) {
            total += read;
            if (total > limit) throw new IOException("The file is larger than 100 MB.");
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
