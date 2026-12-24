// Owns: the addresses of files saved on Android 8–9 (PhoneDownloads: the app's own Downloads folder; from 10 on MediaStore
// has them), so the app that opens one can read it: content://<package>.saved/<name>, read only, with a grant for that one
// file (the app has no AndroidX FileProvider; CaptureFiles is the camera's). Never: exported, written to, a name with a
// path in it, or a file outside that folder.
package com.teydralab.autark.android;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Binder;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

public final class SavedFiles extends ContentProvider {
    static Uri address(Context context, String name) {
        return new Uri.Builder().scheme("content").authority(context.getPackageName() + ".saved").appendPath(name).build();
    }

    /** The saved file behind an address, or null for anything else. The app's other process runs an agent's code and gets none. */
    private File file(Uri uri) {
        if (Binder.getCallingUid() == Process.myUid() && Binder.getCallingPid() != Process.myPid()) return null;
        Context context = getContext();
        File folder = context == null ? null : context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        String name = uri.getLastPathSegment();
        if (folder == null || name == null || uri.getPathSegments().size() != 1 || !name.equals(PhoneDownloads.clean(name))) return null;
        File file = new File(folder, name);
        return file.isFile() ? file : null;
    }

    @Override public boolean onCreate() { return true; }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File file = file(uri);
        if (file == null || !"r".equals(mode)) throw new FileNotFoundException("not a saved file");
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public String getType(Uri uri) {
        File file = file(uri);
        return file == null ? null : OpenTypes.of(null, PhoneDownloads.typeOfName(file.getName())).get(0);
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        File file = file(uri);
        if (file == null) return null;
        String[] columns = projection == null ? new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE } : projection;
        Object[] row = new Object[columns.length];
        for (int i = 0; i < columns.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(columns[i])) row[i] = file.getName();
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
