// Owns: the phone's screen shared in a call (owner 19.12.2026: the phone app shares its screen too). A web view has no
// screen capture of its own, so the page asks here (NativePort 'screen.start'; ui/chat/call/phone-screen.ts makes the
// pictures a video track): Android's own question for this one share (PhoneAudioAsk, which also has KeepAlive take the
// mediaProjection type), then the whole screen through a VirtualDisplay as JPEGs of at most ScreenSize.SHORT px on the short
// side. One picture goes for each 'screen.next', at most one every FRAME_MS, and only when the screen changed; a turned
// phone gives turned pictures. It ends with the page's 'screen.stop', Android's own stop, the notice's "Stop sharing" or End, the
// screen going off (a locked phone shows nobody anything), and the call or the page that goes (NativePort, ShareWait); the projection and
// KeepAlive's type go with it. Until then the screen stays lit, so a pause in the talk does not end it – for LIT_MAX_MS at most, then
// the phone's own time-out counts again, and a forgotten share ends with it. start, next and stop: main thread; the pictures are made on
// a thread of their own.
// Never: captures without the person's yes for this share, keeps a picture, or takes sound.
package com.teydralab.autark.android.phoneuse;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Display;
import com.teydralab.autark.android.KeepAlive;
import java.io.ByteArrayOutputStream;

public final class ScreenShare {
    /** To the page: {t: type, id, key: value} (key null: without). Any thread. */
    public interface Send { void to(String type, String id, String key, String value); }

    private static final String TAG = "AutarkScreen";
    private static final int FRAME_MS = 125;
    private static final int QUALITY = 70;
    /** The lit screen lets go by itself after this long: a phone left lying shows itself to the call no longer than that. */
    private static final long LIT_MAX_MS = 60 * 60_000L;

    // Only the main thread touches these sets. Stop even a pending permission request BEFORE a private
    // window can draw; otherwise the next frame, or an old buffer after the window goes, could show it.
    // The person can still take a screenshot, and can start a fresh share once the last window goes.
    private static final java.util.Set<Object> privateWindows =
            java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>());
    private static final java.util.Set<ScreenShare> sharing = new java.util.HashSet<>();

    public static void privateWindow(Object owner, boolean visible) {
        if (!visible) { privateWindows.remove(owner); return; }
        privateWindows.add(owner);
        for (ScreenShare share : sharing.toArray(new ScreenShare[0])) share.stop(null);
    }

    private final Activity activity;
    private final Send send;
    private final Handler main = new Handler(Looper.getMainLooper());
    /** The latest start or stop: an answer to an older question is dropped. */
    private int round;
    private String id;
    private Capture running;

    public ScreenShare(Activity activity, Send send) {
        this.activity = activity;
        this.send = send;
    }

    /** The page's share `asked`: Android's question, then 'screen.started' or 'screen.failed' with the reason. */
    public void start(String asked) {
        if (asked == null) return;
        stop(null);
        if (!privateWindows.isEmpty()) {
            send.to("screen.failed", asked, "problem", "Close the private window before sharing the screen.");
            return;
        }
        sharing.add(this);
        int mine = round;
        id = asked;
        Runnable end = () -> ended(asked);
        KeepAlive.shares(end);
        PhoneAudioAsk.askFresh(activity, end, (projection, why) -> { // never a kept sound yes (R26): one virtual display per projection
            if (mine != round) { release(projection, end); return; } // the share went while Android asked
            Capture capture = projection == null ? null : new Capture(asked, projection, end);
            if (capture == null || !capture.open()) {
                sharing.remove(this);
                id = null;
                if (capture != null) capture.close(); else release(null, end);
                send.to("screen.failed", asked, "problem", PhoneAudioText.REFUSED.equals(why) ? "Screen sharing was not allowed." : "The phone did not share its screen.");
                return;
            }
            running = capture;
            send.to("screen.started", asked, null, null);
        });
    }

    /** The page is ready for one more picture. */
    public void next(String asked) {
        Capture capture = running;
        if (capture != null && capture.id.equals(asked)) capture.work.post(capture::ready);
    }

    /** The page ends its share `asked`; null: whichever runs or still waits for Android's answer ends, and the page hears. */
    public void stop(String asked) {
        if (asked != null && !asked.equals(id)) return; // an older share's late stop
        sharing.remove(this);
        round++;
        String gone = id;
        id = null;
        Capture capture = running;
        running = null;
        if (capture != null) capture.close();
        if (asked == null && gone != null) send.to("screen.stopped", gone, null, null);
    }

    /** Android, the notice or the screen going off stopped it: the page hears. */
    private void ended(String asked) {
        if (asked.equals(id)) stop(null);
    }

    /** `projection` null: Android gave none; KeepAlive lets go of the share all the same. */
    private void release(MediaProjection projection, Runnable end) {
        if (projection != null) try { projection.stop(); } catch (RuntimeException ignored) { /* already stopped */ }
        KeepAlive.phoneAudioEnded(activity, end);
    }

    /** One allowed share: its display, its pictures and their thread (`work`; everything below `open` runs there). */
    private final class Capture {
        final String id;
        final Handler work;
        private final MediaProjection projection;
        private final Runnable end;
        private final HandlerThread thread = new HandlerThread("autark-screen");
        private final MediaProjection.Callback watch = new MediaProjection.Callback() {
            @Override public void onStop() { ended(Capture.this.id); }
        };
        private final BroadcastReceiver dark = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent off) { ended(Capture.this.id); }
        };
        private final PowerManager.WakeLock lit;
        private final Runnable offer = this::offer;
        private volatile VirtualDisplay display;
        private ImageReader reader;
        private int[] size;
        /** The newest picture the page has not had yet, and whether it waits for one. */
        private Image newest;
        private volatile boolean closed;
        private boolean wanted;
        private long sentAt;
        private Bitmap sheet;

        @SuppressWarnings("deprecation") // SCREEN_DIM_WAKE_LOCK: no window of ours is in front while the person shows another app
        Capture(String id, MediaProjection projection, Runnable end) {
            this.id = id;
            this.projection = projection;
            this.end = end;
            lit = activity.getSystemService(PowerManager.class).newWakeLock(PowerManager.SCREEN_DIM_WAKE_LOCK, "autark:screen-share");
            thread.start();
            work = new Handler(thread.getLooper());
        }

        /** Main thread; false when Android gives no display. */
        boolean open() {
            try {
                projection.registerCallback(watch, main); // Android 14+ wants it before the display
                DisplayMetrics screen = screen();
                size = ScreenSize.of(screen.widthPixels, screen.heightPixels);
                reader = reader();
                display = projection.createVirtualDisplay("Autark", size[0], size[1], screen.densityDpi,
                        DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.getSurface(), null, work);
                if (display == null) return false;
                activity.registerReceiver(dark, new IntentFilter(Intent.ACTION_SCREEN_OFF)); // a system broadcast only: no export flag needed
            } catch (RuntimeException refused) {
                Log.w(TAG, "no display", refused);
                return false;
            }
            try { lit.acquire(LIT_MAX_MS); } catch (RuntimeException refused) { Log.w(TAG, "the screen is not kept lit", refused); } // the share runs all the same
            return true;
        }

        /** Main thread, once. */
        void close() {
            closed = true;
            try { projection.unregisterCallback(watch); } catch (RuntimeException ignored) { /* gone */ }
            try { activity.unregisterReceiver(dark); } catch (IllegalArgumentException ignored) { /* it never opened */ }
            if (lit.isHeld()) lit.release();
            work.post(() -> {
                work.removeCallbacksAndMessages(null);
                if (display != null) display.release();
                drop();
                display = null;
                thread.quitSafely();
            });
            release(projection, end);
        }

        private ImageReader reader() {
            ImageReader made = ImageReader.newInstance(size[0], size[1], PixelFormat.RGBA_8888, 3); // the newest one held, two to take the latest from
            made.setOnImageAvailableListener(this::changed, work);
            return made;
        }

        private void drop() {
            if (newest != null) newest.close();
            newest = null;
            if (reader != null) reader.close();
            reader = null;
        }

        /** The screen changed: the newest picture replaces the one that waits; a turned phone gets a turned display. */
        private void changed(ImageReader from) {
            if (closed || from != reader) return;
            Image image = from.acquireLatestImage();
            if (image == null) return;
            if (newest != null) newest.close();
            newest = image;
            DisplayMetrics screen = screen();
            int[] now = ScreenSize.of(screen.widthPixels, screen.heightPixels);
            if (display != null && (now[0] != size[0] || now[1] != size[1])) {
                drop();
                size = now;
                reader = reader();
                display.resize(size[0], size[1], screen.densityDpi);
                display.setSurface(reader.getSurface()); // it draws the whole screen into the new one at once
                return;
            }
            offer();
        }

        private void ready() { wanted = true; offer(); }

        private void offer() {
            if (closed || !wanted || newest == null) return;
            work.removeCallbacks(offer);
            long wait = sentAt + FRAME_MS - SystemClock.uptimeMillis();
            if (wait > 0) { work.postDelayed(offer, wait); return; }
            Image image = newest;
            newest = null;
            try {
                String jpeg = jpeg(image);
                if (closed) return; // stopped while encoding; this projection is never used again
                wanted = false;
                sentAt = SystemClock.uptimeMillis();
                send.to("screen.frame", id, "data", jpeg);
            } catch (RuntimeException | OutOfMemoryError broken) {
                Log.w(TAG, "a picture was not made", broken); // the next change brings the next one
            } finally {
                image.close();
            }
        }

        private String jpeg(Image image) {
            Image.Plane plane = image.getPlanes()[0];
            int width = image.getWidth(), height = image.getHeight();
            int row = ScreenSize.rowPixels(plane.getRowStride(), plane.getPixelStride());
            if (sheet == null || sheet.getWidth() != row || sheet.getHeight() != height) sheet = Bitmap.createBitmap(row, height, Bitmap.Config.ARGB_8888);
            sheet.copyPixelsFromBuffer(plane.getBuffer());
            Bitmap picture = row == width ? sheet : Bitmap.createBitmap(sheet, 0, 0, width, height);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            picture.compress(Bitmap.CompressFormat.JPEG, QUALITY, out);
            if (picture != sheet) picture.recycle();
            return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        }

        /** The phone's screen as it stands now, turned or not. */
        @SuppressWarnings("deprecation")
        private DisplayMetrics screen() {
            DisplayMetrics out = new DisplayMetrics();
            ((DisplayManager) activity.getSystemService(Context.DISPLAY_SERVICE)).getDisplay(Display.DEFAULT_DISPLAY).getRealMetrics(out);
            return out;
        }
    }
}
