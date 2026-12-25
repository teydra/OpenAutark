// Owns: the AI's picture of a phone that looks dark (2.1.98, 22.12.2026; Android 14+): a picture of the display would show the
// black cover (DarkCover) or a display that is off, so each window below is taken alone and drawn where it lies, the lowest first.
// Autark's own overlays are left out, as in every picture the AI gets; a protected window stays black, as Android wants it.
// UseService.screenshot asks for it. Never: the person's own picture (UseService.capture), or a window Android does not name.
package com.teydralab.autark.android.phoneuse;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityService.ScreenshotResult;
import android.accessibilityservice.AccessibilityService.TakeScreenshotCallback;
import android.annotation.TargetApi;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Rect;
import android.hardware.HardwareBuffer;
import android.os.SystemClock;
import android.view.Display;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

final class CoverShot {
    private static final long WAIT_MS = 2_000;
    /** Android gives one picture of a window every 333 ms. */
    private static final long AGAIN_MS = 350;
    private static final int TOO_SOON = 3;

    private CoverShot() {}

    /** The whole display, or null when no window gave a picture with anything on it (a step's thread). */
    @TargetApi(34)
    static Bitmap take(AccessibilityService service, int width, int height, boolean edited) throws InterruptedException {
        Bitmap page = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(page);
        canvas.drawColor(Color.BLACK);
        List<AccessibilityWindowInfo> windows = service.getWindows(); // the highest first
        for (int i = windows.size() - 1; i >= 0; i--) {
            AccessibilityWindowInfo window = windows.get(i);
            if (window.getDisplayId() != Display.DEFAULT_DISPLAY || own(service, window, edited)) continue;
            Bitmap picture = window(service, window.getId());
            if (picture == null) continue;
            Rect bounds = new Rect();
            window.getBoundsInScreen(bounds);
            boolean whole = picture.getWidth() == width && picture.getHeight() == height;
            canvas.drawBitmap(picture, whole ? 0 : bounds.left, whole ? 0 : bounds.top, null);
            picture.recycle();
        }
        return lit(page);
    }

    /** `page`, or null when it is black but for the edges, where bars stay visible around a protected page. A lock screen shows
     *  little more than a clock, so little is enough here (BubbleCapture.hasContent asks for a filled page). */
    static Bitmap lit(Bitmap page) {
        int width = page.getWidth(), height = page.getHeight();
        int[] row = new int[width];
        int seen = 0, enough = Math.max(1, width / 8 * (height / 8) / 2_000);
        for (int y = height / 10; y < height - height / 10; y += 8) {
            page.getPixels(row, 0, width, 0, y, width, 1);
            for (int x = 0; x < width; x += 8) {
                int pixel = row[x];
                if (((pixel & 255) >= 12 || ((pixel >>> 8) & 255) >= 12 || ((pixel >>> 16) & 255) >= 12) && ++seen >= enough) return page;
            }
        }
        return null;
    }

    private static boolean own(AccessibilityService service, AccessibilityWindowInfo window, boolean edited) {
        int type = window.getType();
        // On leaving the editor its picture stands in the old window for one more frame. Its keyboard can
        // still show predictions too. The dark-screen route must not photograph either after the handoff.
        if (edited && type == AccessibilityWindowInfo.TYPE_INPUT_METHOD) return true;
        boolean overlay = type == AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY;
        if (!overlay && !(edited && type == AccessibilityWindowInfo.TYPE_APPLICATION)) return false;
        AccessibilityNodeInfo root = window.getRoot();
        if (root == null || root.getPackageName() == null) return true;
        return service.getPackageName().contentEquals(root.getPackageName())
                && (overlay || root.getClassName() == null || BubbleTyping.class.getName().contentEquals(root.getClassName()));
    }

    @TargetApi(34)
    private static Bitmap window(AccessibilityService service, int id) throws InterruptedException {
        for (int attempt = 0; ; attempt++) {
            AtomicReference<Bitmap> shot = new AtomicReference<>();
            AtomicInteger refused = new AtomicInteger();
            CountDownLatch done = new CountDownLatch(1);
            service.takeScreenshotOfWindow(id, service.getMainExecutor(), new TakeScreenshotCallback() {
                @Override public void onSuccess(ScreenshotResult result) {
                    try (HardwareBuffer buffer = result.getHardwareBuffer()) {
                        Bitmap hardware = Bitmap.wrapHardwareBuffer(buffer, result.getColorSpace());
                        if (hardware != null) shot.set(hardware.copy(Bitmap.Config.ARGB_8888, false));
                    } catch (RuntimeException unreadable) { /* this window stays black */ }
                    finally { done.countDown(); }
                }
                @Override public void onFailure(int code) { refused.set(code); done.countDown(); }
            });
            if (!done.await(WAIT_MS, TimeUnit.MILLISECONDS)) return null;
            if (shot.get() != null || refused.get() != TOO_SOON || attempt > 0) return shot.get();
            SystemClock.sleep(AGAIN_MS);
        }
    }
}
