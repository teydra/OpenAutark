// Owns: all pictures and videos of the phone for the bubble's own grid (Stanislaus, 20./22.12.2026: the paperclip shows the
// gallery as small pictures, older ones and videos too, no jump into an app). It says where the grid comes from
// (BubbleMedia.gallery: the phone's own list where the build and the person allow it, else Google's picker inside the panel,
// SystemGallery), lists everything, the newest first, and makes the small pictures – always off the main thread.
// Never: reads a picture's bytes (BubblePick.gallery copies the one the person taps), asks Android itself (BubblePick
// does, from its invisible activity), or lists anything in the Play build, which declares no photo permission.
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ext.SdkExtensions;
import android.provider.MediaStore;
import android.util.Size;

final class BubbleGallery {
    private BubbleGallery() {}

    /** Every picture and video, the newest first: its id, when it was taken (ms) and a video's length (ms; PICTURE for a picture). */
    static final class Items {
        static final int PICTURE = -1;
        final long[] ids, taken;
        final int[] lengths;

        private Items(int size) {
            ids = new long[size];
            taken = new long[size];
            lengths = new int[size];
        }

        int size() { return ids.length; }

        boolean video(int i) { return lengths[i] != PICTURE; }

        Uri uri(int i) {
            return ContentUris.withAppendedId(video(i) ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI, ids[i]);
        }
    }

    /** Android's permissions for pictures and videos on this Android; none when this build does not declare them. */
    static String[] permissions(Context context) {
        if (Build.VERSION.SDK_INT < 33) return declared(context, Manifest.permission.READ_EXTERNAL_STORAGE) ? new String[] { Manifest.permission.READ_EXTERNAL_STORAGE } : new String[0];
        return declared(context, Manifest.permission.READ_MEDIA_IMAGES)
                ? new String[] { Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO } : new String[0];
    }

    /** Where the grid comes from on this phone now: BubbleMedia.READ, SYSTEM, ASK or SHEET. */
    static String access(Context context) {
        int sdk = Build.VERSION.SDK_INT;
        boolean pictures = sdk >= 33 ? granted(context, Manifest.permission.READ_MEDIA_IMAGES) : granted(context, Manifest.permission.READ_EXTERNAL_STORAGE);
        boolean videos = sdk < 33 || granted(context, Manifest.permission.READ_MEDIA_VIDEO);
        boolean chosen = sdk >= 34 && granted(context, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED);
        return BubbleMedia.gallery(allFiles(), pictures, videos, chosen, embedded(), permissions(context).length > 0);
    }

    /** "All files" access (the website build, Android 11+). */
    static boolean allFiles() {
        if (Build.VERSION.SDK_INT < 30) return false;
        try { return Environment.isExternalStorageManager(); } catch (RuntimeException unknown) { return false; }
    }

    /** Google's picker can stand inside the panel (Android 14+ with its system update). */
    private static boolean embedded() { return Build.VERSION.SDK_INT >= 34 && SdkExtensions.getExtensionVersion(Build.VERSION_CODES.UPSIDE_DOWN_CAKE) >= 15; }

    static boolean granted(Context context, String permission) {
        return context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** Whether the manifest asks for `permission` on this Android (a maxSdkVersion below it drops it from the list). */
    static boolean declared(Context context, String permission) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), PackageManager.GET_PERMISSIONS);
            if (info.requestedPermissions == null) return false;
            for (String one : info.requestedPermissions) if (permission.equals(one)) return true;
        } catch (PackageManager.NameNotFoundException | RuntimeException unknown) { /* not declared */ }
        return false;
    }

    /** All of them (any thread but the main one); empty when not readable. Sorted by when they were taken: after a move to a
     *  new phone every file is "added" on the same day. */
    static Items all(Context context) {
        boolean timed = Build.VERSION.SDK_INT >= 29;
        String[] columns = timed
                ? new String[] { MediaStore.MediaColumns._ID, MediaStore.Files.FileColumns.MEDIA_TYPE, MediaStore.MediaColumns.DATE_MODIFIED, MediaStore.MediaColumns.DATE_TAKEN, MediaStore.MediaColumns.DURATION }
                : new String[] { MediaStore.MediaColumns._ID, MediaStore.Files.FileColumns.MEDIA_TYPE, MediaStore.MediaColumns.DATE_MODIFIED };
        String which = MediaStore.Files.FileColumns.MEDIA_TYPE + " IN (" + MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE + "," + MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO + ")";
        try (Cursor rows = context.getContentResolver().query(MediaStore.Files.getContentUri("external"), columns, which, null, MediaStore.MediaColumns._ID + " DESC")) {
            if (rows == null) return new Items(0);
            int size = rows.getCount();
            long[] ids = new long[size], taken = new long[size];
            int[] lengths = new int[size];
            int read = 0;
            while (read < size && rows.moveToNext()) {
                ids[read] = rows.getLong(0);
                lengths[read] = rows.getInt(1) == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO ? (timed ? Math.max(0, rows.getInt(4)) : 0) : Items.PICTURE;
                long shot = timed ? rows.getLong(3) : 0;
                taken[read++] = shot > 0 ? shot : rows.getLong(2) * 1000;
            }
            int[] order = BubbleMedia.newestFirst(taken, read);
            Items items = new Items(read);
            for (int i = 0; i < read; i++) {
                items.ids[i] = ids[order[i]];
                items.taken[i] = taken[order[i]];
                items.lengths[i] = lengths[order[i]];
            }
            return items;
        } catch (RuntimeException unreadable) {
            return new Items(0); // the grid just stays empty
        }
    }

    /** The small picture of one image or video, `px` on its short side, or null (any thread but the main one). */
    static Bitmap thumb(Context context, Uri uri, boolean video, int px) {
        try {
            if (Build.VERSION.SDK_INT >= 29) return context.getContentResolver().loadThumbnail(uri, new Size(px, px), null);
            long id = ContentUris.parseId(uri);
            return video ? MediaStore.Video.Thumbnails.getThumbnail(context.getContentResolver(), id, MediaStore.Video.Thumbnails.MINI_KIND, null)
                    : MediaStore.Images.Thumbnails.getThumbnail(context.getContentResolver(), id, MediaStore.Images.Thumbnails.MINI_KIND, null);
        } catch (Exception unreadable) {
            return null;
        }
    }
}
