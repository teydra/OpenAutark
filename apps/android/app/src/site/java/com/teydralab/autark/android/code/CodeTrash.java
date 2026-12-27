// Owns: autark.trash and autark.restore: pictures, videos and sound move to Android's own trash and back. With access to all files
// the app may do that by itself; where Android wants the person's word, its own question comes, once for all of them.
// Never: a file deleted for good. Android 8 to 10 have no such trash; there it says so and does nothing.
package com.teydralab.autark.android.code;

import android.annotation.TargetApi;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import java.util.ArrayList;
import java.util.List;

final class CodeTrash {
    private static final int MOST = 500;

    /** done and left hold the addresses as text; asked: Android put its question to the person. */
    static final class Moved {
        final List<String> done = new ArrayList<>(), left = new ArrayList<>();
        boolean asked;
    }

    private CodeTrash() { }

    static Moved move(CodeContext context, CodeWire.Host host, List<Uri> places, boolean trash) {
        String name = trash ? "autark.trash" : "autark.restore";
        if (Build.VERSION.SDK_INT < 30)
            throw new CodeScript.Problem("Android has a trash for pictures and videos only from Android 11 on; this phone runs Android " + Build.VERSION.RELEASE
                + ". Nothing was " + (trash ? "deleted." : "changed."));
        if (places.isEmpty()) throw new CodeScript.Problem(name + " takes one address or a list, like content://media/external/images/media/12.");
        if (places.size() > MOST) throw new CodeScript.Problem(name + " takes up to " + MOST + " addresses at once.");
        for (Uri place : places)
            if (!"content".equals(place.getScheme()) || !MediaStore.AUTHORITY.equals(place.getAuthority()) || !String.valueOf(place.getLastPathSegment()).matches("[0-9]+"))
                throw new CodeScript.Problem(name + " takes addresses of the phone's gallery, like content://media/external/images/media/12, not " + place + ".");
        return newer(context.getContentResolver(), host, places, trash);
    }

    @TargetApi(30)
    private static Moved newer(ContentResolver resolver, CodeWire.Host host, List<Uri> places, boolean trash) {
        ContentValues change = new ContentValues();
        change.put(MediaStore.MediaColumns.IS_TRASHED, trash ? 1 : 0);
        List<Uri> refused = new ArrayList<>();
        for (Uri place : places) {
            if (is(resolver, place) == (trash ? 1 : 0)) continue;
            try { resolver.update(place, change, (Bundle) null); }
            catch (SecurityException theirs) { refused.add(place); }
            catch (RuntimeException impossible) { /* gone, or Android cannot: it stands under left */ }
        }
        Moved moved = new Moved();
        if (!refused.isEmpty()) {
            PendingIntent question = null;
            try { question = MediaStore.createTrashRequest(resolver, refused, trash); }
            catch (IllegalArgumentException noMedia) { /* no picture, video or sound: Android has no question for it */ }
            if (question != null) {
                moved.asked = true;
                host.confirm(question.getIntentSender());
            }
        }
        for (Uri place : places) (is(resolver, place) == (trash ? 1 : 0) ? moved.done : moved.left).add(place.toString());
        return moved;
    }

    /** 1 in the trash, 0 not, -1 when there is no such thing. */
    @TargetApi(30)
    private static int is(ContentResolver resolver, Uri place) {
        Bundle all = new Bundle();
        all.putInt(MediaStore.QUERY_ARG_MATCH_TRASHED, MediaStore.MATCH_INCLUDE);
        try (Cursor row = resolver.query(place, new String[]{MediaStore.MediaColumns.IS_TRASHED}, all, null)) {
            return row != null && row.moveToFirst() ? row.getInt(0) : -1;
        } catch (RuntimeException unreadable) { return -1; }
    }
}
