// Two ways from another app to SharedClipboard, shown to the person as nothing but a word about how it went (AndroidManifest):
// "Autark" in the menu of marked text (ACTION_PROCESS_TEXT) and "My clipboard" in the share sheet of one picture (ACTION_SEND).
// A large picture is made smaller first, so it fits one line of My ID. Never: changes what it was given, keeps a copy.
package com.teydralab.autark.android.clipboard;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.graphics.Paint;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.util.Log;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.IOException;

public final class SendActivity extends Activity {
    /** Of a picture sent: its bytes and its longest side, as on the PC. */
    private static final int MOST = 360 * 1024, EDGE = 2000;

    @SuppressWarnings("deprecation") // the typed getter only from Android 14, and Android 13's had a bug (ShareIn)
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        CharSequence marked = getIntent().getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT);
        Object stream = Intent.ACTION_SEND.equals(getIntent().getAction()) ? getIntent().getParcelableExtra(Intent.EXTRA_STREAM) : null;
        if (saved != null || !SharedClipboard.on(this)) finish();
        else if (marked != null) SharedClipboard.send(getApplicationContext(), "text", marked.toString(), this::finish);
        else if (stream instanceof Uri picture) share(picture);
        else finish();
    }

    private void share(Uri picture) {
        Context app = getApplicationContext();
        // Only another app's content: never a file path, never one of Autark's own.
        boolean theirs = "content".equals(picture.getScheme()) && picture.getAuthority() != null && !picture.getAuthority().contains(getPackageName() + ".");
        if (!theirs || Build.VERSION.SDK_INT < 28) {
            Toast.makeText(app, theirs ? "Pictures need Android 9 or newer" : "Cannot read this picture", Toast.LENGTH_SHORT).show();
            finish();
            return;
        }
        new Thread(() -> {
            String data = null;
            try { data = fitted(picture); }
            catch (IOException | RuntimeException | OutOfMemoryError unreadable) { Log.w("Autark", "clipboard: picture: " + unreadable.getClass().getName()); }
            String found = data;
            runOnUiThread(() -> {
                if (found != null) SharedClipboard.send(app, "image", found, this::finish);
                else { Toast.makeText(app, "Cannot read this picture", Toast.LENGTH_SHORT).show(); finish(); }
            });
        }, "clipboard-picture").start();
    }

    /** As base64: PNG if it fits, else JPEG with a smaller edge, on white. ImageDecoder turns a photo upright. */
    @android.annotation.TargetApi(28)
    private String fitted(Uri picture) throws IOException {
        Bitmap from = ImageDecoder.decodeBitmap(ImageDecoder.createSource(getContentResolver(), picture), (decoder, info, source) -> {
            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            double scale = Math.min(1, (double) EDGE / Math.max(info.getSize().getWidth(), info.getSize().getHeight()));
            decoder.setTargetSize(Math.max(1, (int) (info.getSize().getWidth() * scale)), Math.max(1, (int) (info.getSize().getHeight() * scale)));
        });
        for (int edge : new int[] { EDGE, 1600, 1280, 960, 640 }) {
            double scale = Math.min(1, (double) edge / Math.max(from.getWidth(), from.getHeight()));
            Rect to = new Rect(0, 0, Math.max(1, (int) (from.getWidth() * scale)), Math.max(1, (int) (from.getHeight() * scale)));
            Bitmap small = Bitmap.createBitmap(to.width(), to.height(), Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(small);
            canvas.drawColor(Color.WHITE);
            canvas.drawBitmap(from, null, to, new Paint(Paint.FILTER_BITMAP_FLAG));
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            if (edge == EDGE) small.compress(Bitmap.CompressFormat.PNG, 100, bytes);
            if (edge != EDGE || bytes.size() > MOST) { bytes.reset(); small.compress(Bitmap.CompressFormat.JPEG, 85, bytes); }
            if (bytes.size() <= MOST) return Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
        }
        return null;
    }
}
