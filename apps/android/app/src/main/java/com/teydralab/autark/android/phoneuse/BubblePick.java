// Owns: what the bubble needs a window of the app's own for (owner 24.11.2026, task_r0y9wcex: "Dateien vom Handy
// anhängen"; Stanislaus 20.12.2026: the camera is the bubble's own preview – BubbleCamera –, never the camera app, and
// the paperclip shows the clipboard's and the gallery's pictures inline). The panel folds for it.
// This invisible activity (one pixel, so phone use reads the app under it; a task of its own, not in Recents) asks
// Android once for the camera (and the microphone for a video's sound) or for the photos (the gallery row), reads the
// clipboard's picture (only a focused window may), or starts Android's document picker (ACTION_OPEN_DOCUMENT, any type,
// several at once) and copies what came back into the app's cache (cache/bubble/) while the read grant still holds – a
// file as it is, at most TodoPost.FILE_MAX_BYTES. The microphone is asked here too (22.12.2026: a tap that needs it no
// longer opens the Autark app); a right Android no longer asks for opens its page in the phone's settings, the one place
// left for it. A photo from BubbleCamera is turned upright and at most as long as CameraSettings says on its longest side
// (JPEG 85) here too. Done hears once on the main thread: the files with a small picture for images, and one line for the
// person when something did not come (null when the person just went back or only answered Android).
// Files an ended process left in cache/bubble/ longer than KEEP_MS go soon after the app's start (MainActivity.tidy) or
// before the first new one; one of the running process stays, it may wait in the bubble's draft (OldFiles, 24.12.2026).
// Never: shows anything itself, starts the camera app, reads a file the person did not pick, or keeps a picked file
// outside cache/bubble/.
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.PixelFormat;
import android.graphics.drawable.ColorDrawable;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.view.Gravity;
import android.view.Window;
import android.view.WindowManager;
import com.teydralab.autark.android.ClipPicture;
import com.teydralab.autark.android.OldFiles;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

public final class BubblePick extends Activity {
    static final int SIZE = 1;
    /** What came back (main thread, once). */
    interface Done { void picked(List<Got> files, String problem); }

    /** One picked file in cache/bubble/: its kind (TodoPost.Item), the name it had, its type and size, a small picture or null. */
    static final class Got {
        final String kind;
        final File file;
        final String name;
        final String mime;
        final long bytes;
        final Bitmap thumb;
        Got(String kind, File file, String name, String mime, Bitmap thumb) {
            this.kind = kind;
            this.file = file;
            this.name = name;
            this.mime = mime;
            this.bytes = file.length();
            this.thumb = thumb;
        }
    }

    private static final long KEEP_MS = 3L * 24 * 60 * 60_000;
    private static final OldFiles OLD = new OldFiles(KEEP_MS, "", 1);
    private static final int FILES = 62, ASK = 63, RIGHT = 64;
    private static Done waiting;
    /** An answer sooner than any finger: Android refused by itself, without its question on the screen. */
    private static final long NO_QUESTION_MS = 400;
    private enum Action { CAMERA, FILES, CLIPBOARD, PHOTOS, SHEET, ALL_FILES, MIC }
    private static Action wanted;
    private static volatile int thumbPx = 96; // also written from the bubble camera's worker
    private final Handler main = new Handler(Looper.getMainLooper());
    private Done done;
    private Action action;
    private boolean clipboardStarted;
    private long askedAt;

    /** Android's question for the camera (and the microphone, for a video's sound); nothing comes back but a line when refused –
     *  the bubble opens its own camera then (BubbleCamera). `thumb`: the small picture's height in px. */
    static void photo(Context context, int thumb, Done to) { start(context, thumb, to, Action.CAMERA); }

    /** A photo from the bubble's own camera, upright, at most `longest` px (CameraSettings) and, when asked, only the square in
     *  its middle; the raw file goes. A phone without the memory for a large one gets it at the usual size. */
    static Got photo(Context context, File shot, int thumb, int longest, boolean square) {
        thumbPx = Math.max(16, thumb);
        try {
            for (int px = longest; ; px = CameraSettings.PHOTO_USUAL) {
                try { return photoFrom(context, shot, px, square); }
                catch (OutOfMemoryError large) { if (px <= CameraSettings.PHOTO_USUAL) return null; }
            }
        } finally {
            if (shot != null) shot.delete();
        }
    }

    /** The phone's file picker; the files come back to `to`. */
    static void files(Context context, int thumb, Done to) { start(context, thumb, to, Action.FILES); }

    /** Clipboard paste needs a focused Android window; the overlay intentionally never takes focus. */
    static void clipboard(Context context, int thumb, Done to) { start(context, thumb, to, Action.CLIPBOARD); }

    private static void start(Context context, int thumb, Done to, Action action) {
        waiting = to;
        wanted = action;
        thumbPx = Math.max(16, thumb);
        Intent intent = new Intent(context, BubblePick.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
        if (action == Action.MIC) { // dictation and audio are there on the lock screen too: the person unlocks for the question
            if (!UnlockThen.open(context, intent)) { waiting = null; to.picked(Collections.emptyList(), "Android did not ask for the microphone."); }
            return;
        }
        try { context.startActivity(intent); }
        catch (RuntimeException failed) {
            waiting = null;
            to.picked(Collections.emptyList(), "The picker did not open.");
        }
    }

    private static File folder(Context context) { return new File(context.getCacheDir(), "bubble"); }

    /** Old files of an ended process go (OldFiles). */
    public static void sweep(Context context) { OLD.once(folder(context), System.currentTimeMillis()); }

    /** A new file in cache/bubble/ (`prefix-<time>.<extension>`); what an ended process left there goes first. */
    static File newFile(Context context, String prefix, String extension) throws IOException {
        File dir = folder(context);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no bubble folder");
        sweep(context);
        long now = System.currentTimeMillis();
        for (int i = 0; ; i++) {
            File file = new File(dir, prefix + "-" + now + (i == 0 ? "" : "-" + i) + "." + extension);
            if (file.createNewFile()) return file;
            if (i > 100) throw new IOException("no free name");
        }
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        done = waiting;
        waiting = null;
        action = wanted;
        if (done == null) { finish(); return; } // recreated by Android without a bubble asking
        overridePendingTransition(0, 0);
        Window window = getWindow();
        window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        window.setFormat(PixelFormat.TRANSLUCENT);
        window.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        window.addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE);
        WindowManager.LayoutParams at = window.getAttributes();
        at.width = SIZE; // phone use takes a window this small for the bubble's own (UseService.front)
        at.height = SIZE;
        at.gravity = Gravity.TOP | Gravity.START;
        window.setAttributes(at);
        if (action == Action.CLIPBOARD) {
            main.postDelayed(() -> {
                if (!clipboardStarted && done != null) end(Collections.emptyList(),
                        "Clipboard not available.");
            }, 1_500);
        } else if (action == Action.FILES) openFiles();
        else if (action == Action.PHOTOS) {
            List<String> ask = new ArrayList<>();
            for (String right : BubbleGallery.permissions(this)) if (!BubbleGallery.granted(this, right)) ask.add(right);
            if (ask.isEmpty()) end(Collections.emptyList(), null);
            else ask(ask.toArray(new String[0]));
        } else if (action == Action.SHEET) openSheet();
        else if (action == Action.ALL_FILES) askFiles();
        else if (action == Action.MIC) ask(Manifest.permission.RECORD_AUDIO);
        else askCamera();
    }

    private void ask(String... rights) {
        askedAt = SystemClock.uptimeMillis();
        requestPermissions(rights, ASK);
    }

    /** The camera, and the microphone with it when it is missing (a video's sound); granted before: back at once. */
    private void askCamera() {
        List<String> ask = new ArrayList<>();
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) ask.add(Manifest.permission.CAMERA);
        if (micToAsk(this) || (!ask.isEmpty() && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)) {
            ask.add(Manifest.permission.RECORD_AUDIO);
            asked(this).edit().putBoolean(MIC_ASKED, true).apply();
        }
        if (ask.isEmpty()) { end(Collections.emptyList(), null); return; }
        ask(ask.toArray(new String[0]));
    }

    private static final String MIC_ASKED = "camera_mic_asked";

    private static android.content.SharedPreferences asked(Context context) {
        return context.getSharedPreferences("todo_button", Context.MODE_PRIVATE);
    }

    /** A video's sound was never asked for (the camera came granted from before): the camera's first open asks once. */
    static boolean micToAsk(Context context) {
        return context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
                && !asked(context).getBoolean(MIC_ASKED, false);
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (!focused || done == null || action != Action.CLIPBOARD || clipboardStarted) return;
        clipboardStarted = true;
        ClipPicture.readBytes(this, (name, mime, bytes, problem) -> {
            Got result = pasted(this, name, mime, bytes);
            main.post(() -> {
                if (done == null) { if (result != null) result.file.delete(); return; }
                end(result == null ? Collections.emptyList() : Collections.singletonList(result), result == null ? clipLine(problem) : null);
            });
        });
    }

    /** The clipboard's picture as a file in cache/bubble/, or null (any thread). Also the panel's own paste (TodoButton.pasteHere). */
    static Got pasted(Context context, String name, String mime, byte[] bytes) {
        if (bytes == null) return null;
        File cached = null;
        try {
            cached = newFile(context, "paste", "bin");
            try (OutputStream out = new FileOutputStream(cached)) { out.write(bytes); }
            return new Got(TodoPost.Item.FILE, cached, name, mime, imageThumb(cached));
        } catch (IOException | RuntimeException error) {
            if (cached != null) cached.delete();
            return null;
        }
    }

    static String clipLine(String problem) {
        return "empty".equals(problem) || "type".equals(problem) ? "No picture in the clipboard."
                : "size".equals(problem) ? "The picture is larger than 15 MB." : "Could not read the picture.";
    }

    /** One picture, video or file the person tapped in the panel's own lists, copied like a picked file (a worker thread). */
    static Got gallery(Context context, Uri uri, int thumb, String[] problem) {
        thumbPx = Math.max(16, thumb);
        return copy(context, uri, problem);
    }

    /** Android's question for the photos and videos (the panel's grid); nothing is picked, the panel comes back. */
    static void allowPhotos(Context context, int thumb, Done to) { start(context, thumb, to, Action.PHOTOS); }

    /** Android's own sheet with the photos and videos, for a phone whose gallery the panel cannot show. */
    static void sheet(Context context, int thumb, Done to) { start(context, thumb, to, Action.SHEET); }

    /** Android's page for "all files", once (the panel's file list, website build); nothing is picked, the panel comes back. */
    static void allowFiles(Context context, int thumb, Done to) { start(context, thumb, to, Action.ALL_FILES); }

    private void openSheet() {
        String[] kinds = { "image/*", "video/*" };
        boolean own = Build.VERSION.SDK_INT >= 33;
        Intent intent = own ? new Intent(MediaStore.ACTION_PICK_IMAGES).putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, TodoPost.FILES_MAX)
                : new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, kinds)
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try { startActivityForResult(intent, FILES); }
        catch (ActivityNotFoundException | SecurityException error) { openFiles(); }
    }

    private void askFiles() {
        if (Build.VERSION.SDK_INT < 30) { ask(Manifest.permission.READ_EXTERNAL_STORAGE); return; }
        try { startActivityForResult(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.fromParts("package", getPackageName(), null)), RIGHT); }
        catch (ActivityNotFoundException | SecurityException error) { end(Collections.emptyList(), "Allow it for Autark in the phone's settings."); }
    }

    /** Android's question for the microphone, over the app below; the line only when it was refused. */
    static void microphone(Context context, int thumb, Done to) { start(context, thumb, to, Action.MIC); }

    private void openFiles() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try { startActivityForResult(intent, FILES); }
        catch (ActivityNotFoundException | SecurityException error) {
            end(Collections.emptyList(), "No file picker is installed.");
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (code != ASK || permissions.length == 0) { if (code == ASK) end(Collections.emptyList(), null); return; } // cut off: nothing was answered
        String right = action == Action.MIC ? Manifest.permission.RECORD_AUDIO : action == Action.CAMERA ? Manifest.permission.CAMERA : permissions[0];
        boolean allowed = checkSelfPermission(right) == PackageManager.PERMISSION_GRANTED;
        if (!allowed && SystemClock.uptimeMillis() - askedAt < NO_QUESTION_MS && !shouldShowRequestPermissionRationale(right)) {
            try {
                startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (RuntimeException none) { /* the line says where */ }
        }
        // the photos: the panel's row shows what Android allowed
        end(Collections.emptyList(), allowed || action == Action.PHOTOS || action == Action.ALL_FILES ? null
                : (action == Action.MIC ? "Microphone" : "Camera") + " not allowed – allow it for Autark in the phone's settings.");
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        if (code == RIGHT) { end(Collections.emptyList(), null); return; } // the panel's list shows what Android allowed
        if (code != FILES) return;
        if (result != Activity.RESULT_OK) { end(Collections.emptyList(), null); return; } // back: nothing, no line
        List<Uri> picked = new ArrayList<>();
        if (data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) for (int i = 0; i < clip.getItemCount(); i++) add(picked, clip.getItemAt(i).getUri());
            add(picked, data.getData());
        }
        Context app = getApplicationContext();
        Thread copy = new Thread(() -> {
            List<Got> got = new ArrayList<>();
            String[] problem = new String[1];
            for (Uri uri : picked) {
                if (got.size() >= TodoPost.FILES_MAX) break;
                Got one = copy(app, uri, problem);
                if (one != null) got.add(one);
            }
            if (got.isEmpty() && problem[0] == null) problem[0] = "No file came through.";
            main.post(() -> end(got, problem[0]));
        }, "autark-bubble-pick");
        copy.setDaemon(true);
        copy.start();
    }

    private static void add(List<Uri> into, Uri uri) {
        if (uri != null && "content".equals(uri.getScheme()) && !into.contains(uri)) into.add(uri);
    }

    /** The camera's JPEG upright (its EXIF turn) and at most `most` px, as JPEG 85 in cache/bubble/. Null: nothing usable. */
    private static Got photoFrom(Context context, File shot, int most, boolean square) {
        if (shot == null || shot.length() == 0) return null;
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(shot.getPath(), bounds);
            int longest = Math.max(bounds.outWidth, bounds.outHeight);
            if (longest <= 0) return null;
            BitmapFactory.Options read = new BitmapFactory.Options();
            read.inSampleSize = 1;
            while (longest / (read.inSampleSize * 2) >= most) read.inSampleSize *= 2;
            Bitmap bitmap = BitmapFactory.decodeFile(shot.getPath(), read);
            if (bitmap == null) return null;
            Matrix turn = new Matrix();
            int orientation = new ExifInterface(shot.getPath()).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
            if (orientation == ExifInterface.ORIENTATION_ROTATE_90) turn.postRotate(90);
            else if (orientation == ExifInterface.ORIENTATION_ROTATE_180) turn.postRotate(180);
            else if (orientation == ExifInterface.ORIENTATION_ROTATE_270) turn.postRotate(270);
            int width = bitmap.getWidth(), height = bitmap.getHeight(), side = Math.min(width, height);
            float scale = Math.min(1f, most / (float) Math.max(width, height));
            if (scale < 1f) turn.postScale(scale, scale);
            Bitmap upright = square ? Bitmap.createBitmap(bitmap, (width - side) / 2, (height - side) / 2, side, side, turn, true)
                    : turn.isIdentity() ? bitmap : Bitmap.createBitmap(bitmap, 0, 0, width, height, turn, true);
            File file = newFile(context, "photo", "jpg");
            try (OutputStream out = new FileOutputStream(file)) {
                if (!upright.compress(Bitmap.CompressFormat.JPEG, 85, out)) { file.delete(); return null; }
            }
            return new Got(TodoPost.Item.PHOTO, file, null, "image/jpeg", thumb(upright));
        } catch (IOException | RuntimeException failed) {
            return null;
        }
    }

    /** One picked file copied into cache/bubble/ (at most TodoPost.FILE_MAX_BYTES); null and a line in problem[0] when not. */
    private static Got copy(Context context, Uri uri, String[] problem) {
        String name = null;
        long size = -1;
        try (Cursor row = context.getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
            if (row != null && row.moveToFirst()) {
                if (!row.isNull(0)) name = row.getString(0);
                if (!row.isNull(1)) size = row.getLong(1);
            }
        } catch (RuntimeException unreadable) { /* the name stays unknown */ }
        String shown = name == null ? ("A file") : name;
        String tooBig = shown + " is larger than 50 MB.";
        if (size > TodoPost.FILE_MAX_BYTES) { problem[0] = tooBig; return null; }
        String mime = context.getContentResolver().getType(uri);
        File file = null;
        try {
            file = newFile(context, "file", "bin");
            long copied = 0;
            try (InputStream in = context.getContentResolver().openInputStream(uri); OutputStream out = new FileOutputStream(file)) {
                if (in == null) throw new IOException("no stream");
                byte[] buffer = new byte[64 * 1024];
                for (int n; (n = in.read(buffer)) > 0; ) {
                    copied += n;
                    if (copied > TodoPost.FILE_MAX_BYTES) { file.delete(); problem[0] = tooBig; return null; }
                    out.write(buffer, 0, n);
                }
            }
            Bitmap thumb = null;
            if (mime != null && mime.startsWith("image/")) thumb = imageThumb(file);
            else if (mime != null && mime.startsWith("video/")) thumb = BubbleGallery.thumb(context, uri, true, thumbPx);
            return new Got(TodoPost.Item.FILE, file, name, mime, thumb);
        } catch (IOException | RuntimeException failed) {
            if (file != null) file.delete();
            problem[0] = shown + " could not be read.";
            return null;
        }
    }

    private static Bitmap imageThumb(File file) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(file.getPath(), bounds);
        if (bounds.outHeight <= 0) return null;
        BitmapFactory.Options read = new BitmapFactory.Options();
        read.inSampleSize = 1;
        while (bounds.outHeight / (read.inSampleSize * 2) >= thumbPx) read.inSampleSize *= 2;
        Bitmap bitmap = BitmapFactory.decodeFile(file.getPath(), read);
        return bitmap == null ? null : thumb(bitmap);
    }

    private static Bitmap thumb(Bitmap image) {
        int height = thumbPx;
        int width = Math.max(1, Math.round(image.getWidth() * height / (float) image.getHeight()));
        return Bitmap.createScaledBitmap(image, width, height, true);
    }

    /** Hands the result over once and goes. */
    private void end(List<Got> files, String problem) {
        Done to = done;
        done = null;
        if (!isFinishing()) finish();
        if (to != null) to.picked(files, problem);
    }

    @Override public void finish() {
        super.finish();
        overridePendingTransition(0, 0);
    }

    @Override protected void onDestroy() {
        super.onDestroy();
        Done to = done;
        done = null;
        if (to != null) to.picked(Collections.emptyList(), null); // Android closed it before a result: the bubble just comes back
    }
}
