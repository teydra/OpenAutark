// Owns: the app's own copy of the files a person picked or shared for the page (25.12.2026, 11.1.21) – one folder per file in
// cache/picked/, handed to the page as content://<package>.picked/<folder>/<type>/<name>, read only. Why a copy: the page's
// browser notes a file's date when it gets the address and refuses every later read once that date differs. Measured on an
// emulator: 1 of 20 fresh picks from Android's photo picker was never readable, however long one waited; its date stood 20 ms
// later at the next pick, which was fine. A file that can't be copied (too large, no room, too slow, not readable) keeps its
// own address, as before. A copy nobody was given goes at once, one older than KEEP_MS at the app's start or the next pick.
// Never: exported, written to through its address, shorter than what its app said, or a path built from a file's name.
package com.teydralab.autark.android;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Binder;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.provider.OpenableColumns;
import android.widget.Toast;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReferenceArray;
import java.util.function.Consumer;

public final class PickedFiles extends ContentProvider {
    /** The page keeps bytes of its own as soon as it has the file; a copy this old is of no use any more. */
    private static final long KEEP_MS = 24 * 60 * 60_000L;
    /** The page takes no larger file (desktop ui/lib/files.ts, MEDIA_MAX_BYTES). */
    private static final long MAX_BYTES = 300L * 1024 * 1024;
    /** What stays free on the phone beside the copy. */
    private static final long ROOM_BYTES = 200L * 1024 * 1024;
    /** A file that lies only in a cloud comes slowly: after SAY_MS the person hears of it, after WAIT_MS its own address goes out. */
    private static final long SAY_MS = 1_000;
    private static final long WAIT_MS = 10_000;
    private static final AtomicLong COUNT = new AtomicLong();
    /** Goes up with every clear(), so a copy still running then is noticed. */
    private static final AtomicLong CLEARED = new AtomicLong();

    /** `then` runs once, on the main thread, with an address for each given file in its order: the copy's, else the file's own. */
    static void keep(Context context, List<Uri> given, Consumer<Uri[]> then) {
        Context app = context.getApplicationContext();
        Handler main = new Handler(Looper.getMainLooper());
        AtomicReferenceArray<Uri> out = new AtomicReferenceArray<>(given.toArray(new Uri[0]));
        AtomicBoolean told = new AtomicBoolean();
        Runnable say = () -> Toast.makeText(app, "The file is still coming from its app…", Toast.LENGTH_SHORT).show();
        Runnable tell = () -> {
            main.removeCallbacks(say);
            if (!told.compareAndSet(false, true)) return;
            Uri[] all = new Uri[out.length()];
            for (int i = 0; i < all.length; i++) all[i] = out.get(i);
            then.accept(all);
        };
        main.postDelayed(say, SAY_MS);
        main.postDelayed(tell, WAIT_MS);
        long cleared = CLEARED.get();
        Thread copy = new Thread(() -> {
            try {
                dropOld(app);
                for (int i = 0; i < out.length() && !told.get() && CLEARED.get() == cleared; i++) {
                    Uri own = copy(app, out.get(i), told);
                    if (own == null) continue;
                    // The page was answered without it, or the phone was forgotten meanwhile: nobody gets this copy, so it does not stay.
                    if (told.get() || CLEARED.get() != cleared) drop(new File(dir(app), own.getPathSegments().get(0)));
                    else out.set(i, own);
                }
            } finally {
                main.post(tell);
            }
        }, "autark-picked");
        copy.setDaemon(true);
        copy.start();
    }

    /** One file copied, or null: then nothing of it stays. */
    private static Uri copy(Context context, Uri uri, AtomicBoolean late) {
        File folder = null;
        try {
            String name = null;
            long size = -1;
            try (Cursor row = context.getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
                if (row != null && row.moveToFirst()) {
                    if (!row.isNull(0)) name = row.getString(0);
                    if (!row.isNull(1)) size = row.getLong(1);
                }
            }
            if (name == null || name.isEmpty()) return null; // the page names it after its own address, as before
            String type = context.getContentResolver().getType(uri);
            File all = dir(context);
            if (!all.isDirectory() && !all.mkdirs()) return null;
            long most = Math.min(MAX_BYTES, (all.getUsableSpace() - ROOM_BYTES) / 2); // half: the page stores the file once more
            if (size > most) return null;
            folder = new File(all, System.currentTimeMillis() + "-" + COUNT.incrementAndGet());
            if (!folder.mkdir()) { folder = null; return null; }
            long copied = 0;
            try (InputStream in = context.getContentResolver().openInputStream(uri); OutputStream to = new FileOutputStream(new File(folder, "data"))) {
                if (in == null) throw new IOException("no stream");
                byte[] buffer = new byte[64 * 1024];
                for (int n; (n = in.read(buffer)) > 0; ) {
                    copied += n;
                    if (copied > most || late.get()) throw new IOException("too large or too slow");
                    to.write(buffer, 0, n);
                }
            }
            if (copied < size) throw new IOException("cut off"); // an app that dies while it hands a file over ends the stream without an error
            return new Uri.Builder().scheme("content").authority(context.getPackageName() + ".picked").appendPath(folder.getName())
                    .appendPath(type == null || type.isEmpty() ? "application/octet-stream" : type).appendPath(name).build();
        } catch (IOException | RuntimeException failed) {
            if (folder != null) drop(folder);
            return null;
        }
    }

    /** "Forget this phone": what was picked for the forgotten company goes now, like the camera's files. */
    static void clear(Context context) {
        CLEARED.incrementAndGet(); // before the folders are listed: a copy that begins or ends after that drops itself
        File[] folders = dir(context).listFiles();
        if (folders != null) for (File folder : folders) drop(folder);
    }

    private static void dropOld(Context context) {
        File[] folders = dir(context).listFiles();
        long now = System.currentTimeMillis();
        if (folders != null) for (File folder : folders) if (now - folder.lastModified() > KEEP_MS) drop(folder);
    }

    private static void drop(File folder) {
        new File(folder, "data").delete();
        folder.delete();
    }

    private static File dir(Context context) { return new File(context.getCacheDir(), "picked"); }

    /** The file behind one of my addresses, or null for anything else. The app's other process runs an agent's code and gets none. */
    private File file(Uri uri) {
        if (Binder.getCallingUid() == Process.myUid() && Binder.getCallingPid() != Process.myPid()) return null;
        Context context = getContext();
        List<String> parts = uri.getPathSegments();
        if (context == null || parts.size() != 3 || !parts.get(0).matches("\\d+-\\d+")) return null;
        File file = new File(new File(dir(context), parts.get(0)), "data");
        return file.isFile() ? file : null;
    }

    @Override public boolean onCreate() {
        Context context = getContext();
        if (context != null) new Thread(() -> dropOld(context), "autark-picked-old").start();
        return true;
    }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File file = file(uri);
        if (file == null || !"r".equals(mode)) throw new FileNotFoundException("not a picked file");
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public String getType(Uri uri) { return file(uri) == null ? null : uri.getPathSegments().get(1); }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        File file = file(uri);
        if (file == null) return null;
        String[] columns = projection == null ? new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE } : projection;
        Object[] row = new Object[columns.length];
        for (int i = 0; i < columns.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(columns[i])) row[i] = uri.getPathSegments().get(2);
            else if (OpenableColumns.SIZE.equals(columns[i])) row[i] = file.length();
        }
        MatrixCursor cursor = new MatrixCursor(columns, 1);
        cursor.addRow(row);
        return cursor;
    }

    @Override public Uri insert(Uri uri, ContentValues values) { return null; }

    @Override public int delete(Uri uri, String selection, String[] args) { return 0; }

    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { return 0; }
}
