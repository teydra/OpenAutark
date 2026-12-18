// Owns: a QR code from a picture, on the first level and under the scanner ("Choose from gallery"): it opens the system's photo
// picker (Android 13 on; before that the system's image chooser; request 46 – no photo permission, nothing is listed by the app),
// reads the chosen picture (long side <= 1600 px) through QrDecode on its one background thread and hands the QR text on. Never:
// asks for a permission, lists, uploads or keeps a picture.
package com.teydralab.autark.android.pair;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.provider.MediaStore;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.TextView;
import java.io.InputStream;
import java.util.function.Consumer;

final class ChooseImage {
    static final int PICK_REQUEST = 46;
    static final String LABEL = "Choose from gallery";
    private final Activity activity;
    private final Consumer<String> picked;
    private HandlerThread thread;
    private Handler worker;
    private int generation;
    private boolean open;

    /** picked runs on the UI thread with the QR text of the chosen picture, or null when the picture has none. */
    ChooseImage(Activity activity, Consumer<String> picked) {
        this.activity = activity;
        this.picked = picked;
    }

    /** The fixed bar under the scanner. */
    View bar(PairLook look) {
        FrameLayout bar = new FrameLayout(activity);
        bar.setBackgroundColor(PairLook.CAMERA);
        TextView button = look.text(LABEL, 16, 0xFFFFFFFF, true);
        button.setBackground(look.round(0xFF1E2522, 14, 0));
        button.setForeground(look.touch(null, 0x40FFFFFF));
        button.setOnClickListener(clicked -> choose());
        FrameLayout.LayoutParams at = new FrameLayout.LayoutParams(-1, look.dp(48), Gravity.CENTER);
        at.setMargins(look.dp(16), look.dp(12), look.dp(16), look.dp(12));
        bar.addView(button, at);
        return bar;
    }

    static int height(PairLook look) { return look.dp(72); }

    /** The system's picker is open or its picture is being read. */
    boolean busy() { return open; }

    void stop() {
        generation++;
        open = false;
        if (thread != null) { thread.quitSafely(); thread = null; worker = null; }
    }

    /** The picker's answer (request 46): read the chosen picture. */
    void result(int resultCode, Intent data) {
        if (resultCode != Activity.RESULT_OK || data == null || data.getData() == null) { open = false; return; }
        read(data.getData());
    }

    void choose() {
        if (open) return;
        open = true;
        Intent chooser = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
        if (Build.VERSION.SDK_INT >= 33 && ask(new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*"))) return;
        if (!ask(chooser)) { open = false; picked.accept(null); }
    }

    private boolean ask(Intent intent) {
        try { activity.startActivityForResult(intent, PICK_REQUEST); return true; }
        catch (ActivityNotFoundException none) { return false; }
    }

    /** On the worker: the picture at most 1600 px on its long side, its QR text to picked (UI thread). */
    private void read(Uri uri) {
        if (thread == null) { thread = new HandlerThread("autark-qr-image"); thread.start(); worker = new Handler(thread.getLooper()); }
        int run = generation;
        worker.post(() -> {
            String text = null;
            try {
                BitmapFactory.Options bounds = new BitmapFactory.Options();
                bounds.inJustDecodeBounds = true;
                try (InputStream in = activity.getContentResolver().openInputStream(uri)) { BitmapFactory.decodeStream(in, null, bounds); }
                int side = Math.max(bounds.outWidth, bounds.outHeight), sample = 1;
                while (side / (sample * 2) >= 1600) sample *= 2;
                BitmapFactory.Options options = new BitmapFactory.Options();
                options.inSampleSize = sample;
                Bitmap bitmap;
                try (InputStream in = activity.getContentResolver().openInputStream(uri)) { bitmap = BitmapFactory.decodeStream(in, null, options); }
                if (bitmap != null) {
                    int longSide = Math.max(bitmap.getWidth(), bitmap.getHeight());
                    if (longSide > 1600) {
                        Bitmap smaller = Bitmap.createScaledBitmap(bitmap, Math.max(1, bitmap.getWidth() * 1600 / longSide), Math.max(1, bitmap.getHeight() * 1600 / longSide), true);
                        if (smaller != bitmap) bitmap.recycle();
                        bitmap = smaller;
                    }
                    int w = bitmap.getWidth(), h = bitmap.getHeight();
                    int[] px = new int[w * h];
                    bitmap.getPixels(px, 0, w, 0, 0, w, h);
                    bitmap.recycle();
                    text = QrDecode.fromArgb(px, w, h);
                }
            } catch (Exception | OutOfMemoryError unreadable) { text = null; }
            String found = text;
            activity.runOnUiThread(() -> { if (run == generation) { open = false; picked.accept(found); } });
        });
    }
}
