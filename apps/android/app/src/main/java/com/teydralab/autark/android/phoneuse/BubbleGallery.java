// Owns: the newest pictures of the phone for the bubble's own photo row (Stanislaus, 20.12.2026: the paperclip shows the
// clipboard's picture and the gallery as small previews, no jump into an app). It says whether the row may read them
// (BubbleMedia.galleryAccess: all-files access of the website build, Android's photo permission, or none), lists the
// newest images (MediaStore, newest first) and makes their small pictures – always off the main thread.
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
import android.provider.MediaStore;
import android.util.Size;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

final class BubbleGallery {
    private BubbleGallery() {}

    /** The pictures the row shows at most. */
    static final int MAX = 18;

    /** Android's permission for the photos on this Android, or null when this build does not declare it. */
    static String permission(Context context) {
        String name = Build.VERSION.SDK_INT >= 33 ? Manifest.permission.READ_MEDIA_IMAGES : Manifest.permission.READ_EXTERNAL_STORAGE;
        return declared(context, name) ? name : null;
    }

    /** BubbleMedia.READ, ASK or NONE for this phone now. */
    static String access(Context context) {
        int sdk = Build.VERSION.SDK_INT;
        boolean allFiles = false;
        if (sdk >= 30) try { allFiles = Environment.isExternalStorageManager(); } catch (RuntimeException unknown) { /* not allowed */ }
        boolean images = sdk >= 33 && granted(context, Manifest.permission.READ_MEDIA_IMAGES);
        boolean selected = sdk >= 34 && granted(context, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED);
        boolean legacy = sdk < 33 && granted(context, Manifest.permission.READ_EXTERNAL_STORAGE);
        return BubbleMedia.galleryAccess(sdk, allFiles, images, selected, legacy, permission(context) != null);
    }

    private static boolean granted(Context context, String permission) {
        return context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** Whether the manifest asks for `permission` on this Android (a maxSdkVersion below it drops it from the list). */
    private static boolean declared(Context context, String permission) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), PackageManager.GET_PERMISSIONS);
            if (info.requestedPermissions == null) return false;
            for (String one : info.requestedPermissions) if (permission.equals(one)) return true;
        } catch (PackageManager.NameNotFoundException | RuntimeException unknown) { /* not declared */ }
        return false;
    }

    /** The newest `max` images, newest first (any thread but the main one); empty when not readable. */
    static List<Uri> recent(Context context, int max) {
        if (!BubbleMedia.READ.equals(access(context))) return Collections.emptyList();
        List<Uri> found = new ArrayList<>();
        Uri table = MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
        String[] columns = { MediaStore.Images.Media._ID };
        try (Cursor rows = context.getContentResolver().query(table, columns, null, null, MediaStore.Images.Media.DATE_ADDED + " DESC")) {
            if (rows == null) return found;
            while (rows.moveToNext() && found.size() < max) found.add(ContentUris.withAppendedId(table, rows.getLong(0)));
        } catch (RuntimeException unreadable) { /* the row just stays without the gallery */ }
        return found;
    }

    /** The small picture of one image, `px` on its short side, or null (any thread but the main one). */
    static Bitmap thumb(Context context, Uri uri, int px) {
        try {
            if (Build.VERSION.SDK_INT >= 29) return context.getContentResolver().loadThumbnail(uri, new Size(px, px), null);
            return MediaStore.Images.Thumbnails.getThumbnail(context.getContentResolver(), ContentUris.parseId(uri),
                    MediaStore.Images.Thumbnails.MINI_KIND, null);
        } catch (Exception unreadable) {
            return null;
        }
    }
}
