// Owns: saving a file from the page into the phone's Downloads (B-084 decision 11) – the port's 'download' chunks
// (base64, in seq order, ≤ LIMIT, which the app's 'status' tells the page as saveMax) collected in a cache file. identity-sync P8: a stored file of the company the page reads
// over the link itself, piece by piece, so a lost connection loses nothing (ui/lib/files.ts readOverLink) – the app's
// entrance serves no /files route, and the app fetches nothing of its own. The finished file goes to MediaStore Downloads
// (Android 10+, no permission) or the app's Downloads folder (8–9), then one short toast "Saved to Downloads: <name>"
// and the 'saved' answer to the page. 18.12.2026: a file the page named (its stored id) opens from there on the page's
// 'open' – in the app Android picks for its type, which alone may read it (content:// with a read grant: MediaStore's
// address, SavedFiles on 8–9). Never: fetches anything, saves a part of a file, keeps a copy in the cache, or asks
// for a storage permission. The first start of a process removes the cache parts an ended process left, never one a running download owns (sweep, PartFiles).
package com.teydralab.autark.android;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.system.ErrnoException;
import android.system.OsConstants;
import android.util.Base64;
import android.util.Log;
import android.webkit.MimeTypeMap;
import android.widget.Toast;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class PhoneDownloads {
    /** The file is in Downloads under this name (main thread); `file`: the page's id for it, which open() takes, or null. */
    interface Saved { void saved(String name, String file); }
    /** Whether the file opened (main thread): `error` null, or the reason in plain words; `gone`: it is no longer there. */
    interface Opened { void opened(String error, boolean gone); }

    private static final class Kept {
        final Uri uri;
        final List<String> types;
        Kept(Uri uri, List<String> types) { this.uri = uri; this.types = types; }
    }

    /** The newest saved files by the page's id, for this process (either thread). */
    private static final int KEEP = 100;
    private static final Map<String, Kept> KEPT = Collections.synchronizedMap(new LinkedHashMap<String, Kept>() {
        private static final long serialVersionUID = 1L;
        @Override protected boolean removeEldestEntry(Map.Entry<String, Kept> eldest) { return size() > KEEP; }
    });

    /** The page sends the chunks as they arrive over the link, so a file's size costs disk here, not memory: as large as a file a PC stores. */
    static final long LIMIT = 4L * 1024 * 1024 * 1024;
    private static final String TOO_LARGE = "The file is larger than 4 GB.";
    private static final String TAG = "AutarkDownloads";
    private static final ExecutorService DISK = Executors.newSingleThreadExecutor();
    /** Moves finished files into Downloads: gigabytes take minutes, and the next file's chunks go on to its cache part meanwhile instead of waiting in memory. */
    private static final ExecutorService MOVE = Executors.newSingleThreadExecutor();
    private final Activity activity;
    private final Saved saved;
    private File part;
    private OutputStream out;
    private long size;
    private int seq;
    /** The running file failed and that was said: the rest of its chunks says nothing more (disk thread). */
    private boolean broken;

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
    void chunk(String name, String mime, String data, boolean last, int at, String file) {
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
                    size = 0; seq = 0; broken = false;
                }
                if (broken) return;
                if (out == null || at != seq || chunk == null) throw new IOException("A part of the file was missing.");
                size += chunk.length;
                if (size > LIMIT) throw new IOException(TOO_LARGE);
                out.write(chunk);
                seq++;
                if (!last) return;
                out.close(); out = null;
                File done = part; part = null;
                MOVE.execute(() -> {
                    try { finish(activity, done, name, mime, file, saved); }
                    catch (IOException | RuntimeException error) { failed(activity, error); }
                });
            } catch (IOException error) {
                broken = true;
                drop();
                failed(activity, error);
            }
        });
    }

    /** The page's 'open' (main thread): a file saved here, in an app that shows its type, or with `share` in Android's share sheet. */
    void open(String file, boolean share, Opened answer) {
        DISK.execute(() -> {
            Kept kept = KEPT.get(file);
            boolean there = false;
            if (kept != null) {
                try (ParcelFileDescriptor read = activity.getContentResolver().openFileDescriptor(kept.uri, "r")) { there = read != null; }
                catch (IOException | RuntimeException error) { Log.w(TAG, "a saved file is gone"); }
            }
            if (kept != null && !there) KEPT.remove(file, kept); // not a copy saved meanwhile
            boolean found = there;
            activity.runOnUiThread(() -> {
                if (found) answer.opened(share ? share(kept) : show(kept), false);
                else answer.opened("The file is no longer in Downloads. Save it again to open it.", true);
            });
        });
    }

    /** Hands the file to the first type an app takes; null, or why none did. */
    private String show(Kept kept) {
        for (String type : kept.types) {
            try {
                activity.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(kept.uri, type)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
                return null;
            } catch (ActivityNotFoundException none) {
                // the next type
            } catch (RuntimeException error) {
                Log.w(TAG, "a saved file did not open: " + error.getClass().getSimpleName());
                return "The file could not be opened. You find it in Downloads.";
            }
        }
        return "No app on this phone can open this file. It is saved in Downloads.";
    }

    /** Android's share sheet with the file, which the picked app alone may read; null, or why it did not open. */
    private String share(Kept kept) {
        try {
            Intent send = new Intent(Intent.ACTION_SEND).setType(kept.types.isEmpty() ? "*/*" : kept.types.get(0))
                    .putExtra(Intent.EXTRA_STREAM, kept.uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return null;
        } catch (RuntimeException error) {
            Log.w(TAG, "a saved file was not shared: " + error.getClass().getSimpleName());
            return "The file could not be shared. You find it in Downloads.";
        }
    }

    /** The type Android knows for the name's ending, or null. */
    static String typeOfName(String name) {
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT));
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

    /** Move thread: moves the cache file into Downloads, then the toast and the page's answer. */
    private static void finish(Activity activity, File done, String name, String mime, String file, Saved saved) throws IOException {
        String clean = clean(name);
        String type = mime == null || mime.isEmpty() ? "application/octet-stream" : mime;
        Uri at;
        try (InputStream in = new FileInputStream(done)) {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, clean);
                values.put(MediaStore.Downloads.MIME_TYPE, type);
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri target = activity.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (target == null) throw new IOException("Downloads is not available.");
                try (OutputStream to = activity.getContentResolver().openOutputStream(target)) {
                    if (to == null) throw new IOException("Downloads is not available.");
                    copy(in, to, LIMIT);
                } catch (IOException | RuntimeException error) { activity.getContentResolver().delete(target, null, null); throw error; }
                values.clear();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                activity.getContentResolver().update(target, values, null, null);
                at = target;
            } else {
                File folder = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (folder == null || !(folder.isDirectory() || folder.mkdirs())) throw new IOException("Downloads is not available.");
                File target = new File(folder, clean);
                for (int n = 1; target.exists(); n++) target = new File(folder, n + "-" + clean);
                try (OutputStream to = new FileOutputStream(target)) { copy(in, to, LIMIT); }
                clean = target.getName();
                at = SavedFiles.address(activity, clean);
            }
        } finally {
            if (!done.delete()) Log.w(TAG, "cache file left");
            PartFiles.end(done);
        }
        String shown = clean;
        if (file != null) KEPT.put(file, new Kept(at, OpenTypes.of(mime, typeOfName(clean))));
        Log.i(TAG, "saved one download"); // never its name: phone.logcat shows Autark's log to the PC
        activity.runOnUiThread(() -> {
            Toast.makeText(activity, "Saved to Downloads: " + shown, Toast.LENGTH_SHORT).show();
            saved.saved(shown, file);
        });
    }

    private static void failed(Activity activity, Exception error) {
        Log.w(TAG, "download failed", error);
        boolean full = error.getCause() instanceof ErrnoException && ((ErrnoException) error.getCause()).errno == OsConstants.ENOSPC;
        String reason = full ? " The phone's storage is full." : error.getMessage() == null ? "" : " " + error.getMessage();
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
            if (total > limit) throw new IOException(TOO_LARGE);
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
