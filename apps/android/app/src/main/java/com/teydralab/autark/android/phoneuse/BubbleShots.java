// Owns: the screenshots the person takes with the phone's own buttons while the bubble's panel is open (Stanislaus,
// 26.12.2026: they shall land in the bubble, to be used there): it watches the phone's pictures only while the panel is open
// (and a few seconds after, for a late save), takes only a new one in a "Screenshots" folder from that time
// (BubbleMedia.screenshot) and hands its JPEG to the bubble, which puts it into the draft.
// Never: takes an older picture or one from another folder, reads without the person's photo permission, or sends.
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.content.ContentUris;
import android.content.Context;
import android.database.ContentObserver;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.provider.MediaStore;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

final class BubbleShots extends ContentObserver {
    interface Host {
        /** Main thread: where a picture noticed now belongs (the open recipient, or the one the panel closed with). */
        Object goes();
        /** Main thread: false while it cannot take it now (a send or another picture runs); it is offered again. */
        boolean take(byte[] jpeg, Object to);
        /** Main thread: a picture arrived, but the app may not read the phone's pictures. */
        void denied();
    }

    /** How long after the panel closed a screenshot taken while it was open may still arrive. */
    private static final long LATE_MS = 5000;
    private static final long AGAIN_MS = 700;
    private static final int TRIES = 30;

    private final Context context;
    private final Handler main;
    /** Its own thread: decoding must not make a Send's page capture wait past its deadline. */
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Host host;
    private final Set<Long> done = Collections.synchronizedSet(new HashSet<>());
    private final Runnable end = this::stop;
    private boolean watching;
    /** Reads under way and pictures not yet in the draft (main thread): Send waits for them. */
    private int coming;
    /** Where the pictures of the closed panel go. */
    private Object last;
    /** Seconds, as DATE_ADDED counts: when the panel opened and closed; closed is Long.MAX_VALUE while it is open. */
    private long opened, closed;
    /** The opening before this one, read along until its late save would be over: a panel opened again soon keeps it. */
    private long wasOpened, wasClosed, wasUntil, lateUntil;
    private Object was;

    BubbleShots(Context context, Handler main, Host host) {
        super(main);
        this.context = context;
        this.main = main;
        this.host = host;
    }

    /** The panel is open (main thread; again and again is fine). */
    void open() {
        main.removeCallbacks(end);
        if (watching && closed == Long.MAX_VALUE) return;
        if (BubbleGallery.permissions(context).length == 0 && !BubbleGallery.allFiles()) return; // this build may never read them
        if (watching) { // what the time before still has coming, now and when Android announces it
            wasOpened = opened;
            wasClosed = closed;
            was = last;
            wasUntil = lateUntil;
            read(false);
        }
        opened = System.currentTimeMillis() / 1000;
        closed = Long.MAX_VALUE;
        if (!watching) context.getContentResolver().registerContentObserver(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true, this);
        watching = true;
    }

    /** The panel closed (main thread): only what was taken until now still counts. */
    void leave() {
        if (!watching || closed != Long.MAX_VALUE) return;
        closed = System.currentTimeMillis() / 1000;
        last = host.goes();
        lateUntil = System.currentTimeMillis() + LATE_MS;
        read(false);
        main.postDelayed(end, LATE_MS);
    }

    /** The bubble's window goes (the phone locks, the service ends): nothing more is taken. Main thread. */
    void stop() {
        main.removeCallbacks(end);
        if (!watching) return;
        watching = false;
        wasUntil = 0;
        context.getContentResolver().unregisterContentObserver(this);
    }

    /** A picture may still join: it was noticed, and is being read or waits for the draft (main thread). */
    boolean coming() { return coming > 0; }

    /** The service ends. */
    void quit() { worker.shutdownNow(); }

    @Override public void onChange(boolean self) {
        if (watching) read(true);
    }

    /** `announced`: Android named a change; only then a missing permission is worth saying. */
    private void read(boolean announced) {
        if (System.currentTimeMillis() < wasUntil) read(wasOpened, wasClosed, was, false); // first: taken earlier, its recipient then
        read(opened, closed, closed == Long.MAX_VALUE ? host.goes() : last, announced); // the recipient of now, not of when the picture is ready
    }

    private void read(long from, long to, Object goes, boolean announced) {
        try {
            worker.execute(() -> {
                List<byte[]> found = new ArrayList<>();
                boolean denied = !allowed();
                if (!denied) read(from, to, found);
                main.post(() -> {
                    coming--;
                    if (denied && announced) host.denied();
                    for (byte[] jpeg : found) {
                        coming++;
                        offer(jpeg, goes, TRIES);
                    }
                });
            });
            coming++;
        } catch (RejectedExecutionException closing) { /* the service goes off */ }
    }

    private boolean allowed() {
        return BubbleGallery.allFiles() || BubbleGallery.granted(context,
                Build.VERSION.SDK_INT >= 33 ? Manifest.permission.READ_MEDIA_IMAGES : Manifest.permission.READ_EXTERNAL_STORAGE);
    }

    /** The worker: each new screenshot of that time once. */
    private void read(long from, long to, List<byte[]> found) {
        String path = Build.VERSION.SDK_INT >= 29 ? MediaStore.MediaColumns.RELATIVE_PATH : MediaStore.MediaColumns.DATA;
        String[] columns = { MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DATE_ADDED, MediaStore.MediaColumns.DATE_MODIFIED, path };
        try (Cursor rows = context.getContentResolver().query(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, columns,
                MediaStore.MediaColumns.DATE_ADDED + ">=?", new String[] { Long.toString(from) }, MediaStore.MediaColumns._ID + " ASC")) {
            while (rows != null && rows.moveToNext()) {
                long id = rows.getLong(0);
                if (done.contains(id) || !BubbleMedia.screenshot(rows.getLong(1), rows.getLong(2), from, to, rows.getString(3))) continue;
                byte[] jpeg = jpeg(ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id));
                if (jpeg != null && done.add(id)) found.add(jpeg); // null: not whole yet, the next change reads it
            }
        } catch (RuntimeException unreadable) { /* the next change reads again */ }
    }

    /** The picture as the bubble's own screenshots are kept: the same longest side, JPEG. */
    private byte[] jpeg(Uri uri) {
        try {
            BitmapFactory.Options size = new BitmapFactory.Options();
            size.inJustDecodeBounds = true;
            try (InputStream in = context.getContentResolver().openInputStream(uri)) { BitmapFactory.decodeStream(in, null, size); }
            if (size.outWidth <= 0 || size.outHeight <= 0) return null;
            int[] fit = TodoPlace.shotSize(size.outWidth, size.outHeight);
            BitmapFactory.Options sampled = new BitmapFactory.Options();
            sampled.inSampleSize = Math.max(1, Integer.highestOneBit(Math.max(size.outWidth, size.outHeight) / Math.max(1, Math.max(fit[0], fit[1]))));
            Bitmap full;
            try (InputStream in = context.getContentResolver().openInputStream(uri)) { full = BitmapFactory.decodeStream(in, null, sampled); }
            return full == null ? null : TodoButton.shotJpeg(Bitmap.createScaledBitmap(full, fit[0], fit[1], true));
        } catch (IOException | RuntimeException | OutOfMemoryError unreadable) {
            return null;
        }
    }

    private void offer(byte[] jpeg, Object to, int tries) {
        if (!watching || host.take(jpeg, to) || tries <= 0) coming--;
        else main.postDelayed(() -> offer(jpeg, to, tries - 1), AGAIN_MS);
    }
}
