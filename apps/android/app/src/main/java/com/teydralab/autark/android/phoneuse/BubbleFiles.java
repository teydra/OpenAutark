// Owns: the phone's files for the bubble's own list (Stanislaus, 20.12.2026: "wenn ich da auf File klicke … ich kann dann eine
// auswählen und so muss ich nicht die App wechseln"): whether this build and the person allow the list (Android lets an app
// see other apps' files only with "all files" access, which the website build may ask for; Google Play grants it to file
// managers only, so there Android's own picker stays), and the newest documents, sounds and other files – pictures and
// videos are the grid's (BubbleGallery). Off the main thread.
// Never: opens a file (BubblePick.gallery copies the one the person taps), asks Android itself (BubblePick does), or shares
// anything with an agent (SharedFiles has its own approval).
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.content.ContentUris;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;

import java.util.ArrayList;
import java.util.List;

final class BubbleFiles {
    private BubbleFiles() {}

    /** The list goes back this far; anything older is behind "Other places". */
    static final int MAX = 2_000;

    /** One file: its name and the small line under it (folder, size, day). */
    static final class Item {
        final Uri uri;
        final String name, line;
        Item(Uri uri, String name, String line) { this.uri = uri; this.name = name; this.line = line; }
    }

    /** BubbleMedia.READ: the list can stand here; ASK: Android asks once; SHEET: only Android's own picker. */
    static String access(Context context) {
        boolean modern = Build.VERSION.SDK_INT >= 30;
        String right = modern ? Manifest.permission.MANAGE_EXTERNAL_STORAGE : Manifest.permission.READ_EXTERNAL_STORAGE;
        if (modern ? BubbleGallery.allFiles() : BubbleGallery.granted(context, right)) return BubbleMedia.READ;
        return BubbleGallery.declared(context, right) ? BubbleMedia.ASK : BubbleMedia.SHEET;
    }

    /** The newest files (any thread but the main one); empty when there are none or they cannot be read. */
    static List<Item> newest(Context context) {
        List<Item> found = new ArrayList<>();
        Uri table = MediaStore.Files.getContentUri("external");
        boolean relative = Build.VERSION.SDK_INT >= 29;
        String[] columns = { MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.DATE_MODIFIED,
                relative ? MediaStore.MediaColumns.RELATIVE_PATH : MediaStore.MediaColumns.DATA };
        String which = MediaStore.Files.FileColumns.MEDIA_TYPE + " NOT IN (" + MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE + "," + MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO + ")"
                + " AND " + MediaStore.MediaColumns.SIZE + " > 0 AND " + MediaStore.MediaColumns.MIME_TYPE + " IS NOT NULL";
        long now = System.currentTimeMillis();
        java.time.ZoneId zone = java.time.ZoneId.systemDefault();
        try (Cursor rows = context.getContentResolver().query(table, columns, which, null, MediaStore.MediaColumns.DATE_MODIFIED + " DESC")) {
            while (rows != null && rows.moveToNext() && found.size() < MAX) {
                String path = rows.getString(4), name = rows.getString(1);
                if (path == null) path = "";
                if (!relative && path.lastIndexOf('/') >= 0) { // Android 8 and 9 know only the whole path
                    if (name == null) name = path.substring(path.lastIndexOf('/') + 1);
                    path = path.substring(0, path.lastIndexOf('/')).replaceFirst("^/storage/(emulated/\\d+|[^/]+)", "");
                }
                if (!BubbleMedia.listed(path, name)) continue;
                found.add(new Item(ContentUris.withAppendedId(table, rows.getLong(0)), name,
                        BubbleMedia.fileLine(path, rows.getLong(2), rows.getLong(3) * 1000, now, zone)));
            }
        } catch (RuntimeException unreadable) { /* the list just stays empty */ }
        return found;
    }
}
