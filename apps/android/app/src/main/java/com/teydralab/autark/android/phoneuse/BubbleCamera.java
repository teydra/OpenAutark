// Owns: the bubble's own camera (Stanislaus, 20.12.2026: "Kamera als Vorschau über der App, nie die Kamera-App; das
// Panel bleibt, wird durchsichtig; mehrere Fotos und Videos, alle angehängt"; 22.12.2026: the camera button is the
// shutter, an x beside it, nothing over anything, more settings). A rounded preview window of its own (accessibility
// overlay, no focus) beside the open panel – where it stands is BubbleMedia.beside – shows the whole picture
// the photo will be; CameraFrame draws on it, CameraBar has its settings (CameraSettings), CameraLens says what the lens
// can. Two fingers zoom, a tap focuses there. The shot itself is the panel's camera button (TodoButton): press() takes a
// photo, starts a video or ends the running one, after the self-timer when one is set. Every photo (upright, in its shape
// and size) and video (MP4, sound when the microphone is allowed, at most BubbleMedia.VIDEO_LONGEST_MS and under
// TodoPost.FILE_MAX_BYTES) lands in cache/bubble/ and goes to the Listener on the main thread at once, so each one is in
// the draft. It runs only while the panel (BubbleTyping, an app window in front) is open: Android gives the camera to an
// app in front.
// Never: opens the camera app, takes focus or the keyboard, keeps a file outside cache/bubble/, runs on without the panel.
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.ImageFormat;
import android.graphics.Matrix;
import android.graphics.Outline;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.SurfaceTexture;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.CaptureResult;
import android.hardware.camera2.TotalCaptureResult;
import android.hardware.camera2.params.MeteringRectangle;
import android.media.Image;
import android.media.ImageReader;
import android.media.MediaMetadataRetriever;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.OrientationEventListener;
import android.view.ScaleGestureDetector;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.view.ViewOutlineProvider;
import android.view.WindowManager;
import android.widget.FrameLayout;
import com.teydralab.autark.android.R;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;

final class BubbleCamera {
    /** What the shutter does next: a photo, a video, or end the running video. */
    static final int PHOTO = 0, VIDEO = 1, RECORDING = 2;

    interface Listener {
        /** A photo or video in cache/bubble/ (main thread), or null and a line when it did not come. */
        void took(BubblePick.Got got, String problem);
        /** The shutter's next press changed (PHOTO, VIDEO, RECORDING). */
        void mode(int next);
        /** The picture has another shape now: the preview wants its place anew (beside, move). */
        void moved();
        /** The camera closed by itself; `problem` is a line or null. */
        void closed(String problem);
        /** One more file fits into the draft (else the listener says why). */
        boolean room();
    }

    private static final int GAP_DP = 8, CORNER_DP = 16;
    /** Full HD needs more than HD; a video stays under TodoPost.FILE_MAX_BYTES either way (it ends there and is kept). */
    private static final int VIDEO_BITS = 2_000_000, VIDEO_BITS_LARGE = 4_000_000, SOUND_BITS = 96_000;
    private static final long PRECAPTURE_MS = 1_200, CLOCK_MS = 500, FOCUS_MS = 4_000;
    /** The last choice, as long as this process lives. */
    private static final CameraSettings SET = new CameraSettings();

    private final Context context;
    private final WindowManager windows;
    private final Listener listener;
    private final int thumbPx;
    private final Handler main = new Handler(Looper.getMainLooper());
    private HandlerThread thread;
    private Handler work;
    private CameraManager cameras;
    private FrameLayout frame;
    private WindowManager.LayoutParams params;
    private TextureView view;
    private CameraFrame marks;
    private CameraBar bar;
    private OrientationEventListener turning;
    private int held = OrientationEventListener.ORIENTATION_UNKNOWN;

    private CameraLens lens;
    private CameraDevice device;
    private CameraCaptureSession session;
    private Surface previewSurface;
    private ImageReader reader;
    private MediaRecorder recorder;
    private File videoFile;
    private long recordStart;
    private boolean shooting, waitingAe, aeStarted, closed;
    /** A lens is being opened (no second one meanwhile); the recorder runs (a press before that is ignored). */
    private boolean opening, rolling;
    /** A photo whose picture never came frees the shutter after this. */
    private static final long PHOTO_LATE_MS = 5_000;
    private int aeFrames;
    private float zoom = 1f;
    /** The self-timer's seconds left; 0: it does not run. */
    private int left;
    /** The place on the sensor the person tapped, for FOCUS_MS; null: the camera chooses. */
    private MeteringRectangle[] spot;

    BubbleCamera(Context context, WindowManager windows, int thumbPx, Listener listener) {
        this.context = context;
        this.windows = windows;
        this.thumbPx = thumbPx;
        this.listener = listener;
        SET.fresh();
    }

    /** Android allows the camera to this app (asked once through BubblePick). */
    static boolean allowed(Context context) {
        return context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    private int dp(int value) { return Math.round(value * context.getResources().getDisplayMetrics().density); }

    /** Where it stands for this panel (screen px: left, top, width, height), between the bars at `top` and `bottom`. */
    int[] beside(int panelX, int panelY, int panelWidth, int panelHeight, int screenWidth, int screenHeight, int top, int bottom) {
        float ratio = CameraSettings.ratio(SET.shape());
        return BubbleMedia.beside(panelX, panelY, panelWidth, panelHeight, screenWidth, top, bottom, dp(GAP_DP),
                dp(CameraBar.LEAST_WIDTH_DP), dp(CameraBar.LEAST_HEIGHT_DP), screenWidth > screenHeight ? 1 / ratio : ratio);
    }

    /** The main thread: the preview at `at` (beside); false when this phone has no camera to open. */
    boolean open(int[] at) {
        cameras = context.getSystemService(CameraManager.class);
        lens = cameras == null ? null : CameraLens.find(cameras, false);
        if (lens == null) return false;
        thread = new HandlerThread("autark-bubble-camera");
        thread.start();
        work = new Handler(thread.getLooper());
        if (!makeWindow(at)) { thread.quitSafely(); return false; }
        turning = new OrientationEventListener(context) {
            @Override public void onOrientationChanged(int degrees) { if (degrees != ORIENTATION_UNKNOWN) held = degrees; }
        };
        if (turning.canDetectOrientation()) turning.enable();
        listener.mode(PHOTO);
        return true;
    }

    /** The preview follows the panel (the main thread). */
    void move(int[] at) {
        if (frame == null || params == null) return;
        if (params.x == at[0] && params.y == at[1] && params.width == at[2] && params.height == at[3]) return;
        params.x = at[0];
        params.y = at[1];
        params.width = at[2];
        params.height = at[3];
        try { windows.updateViewLayout(frame, params); } catch (RuntimeException gone) { /* removed meanwhile */ }
    }

    /** A touch at these screen px lies on the preview (its buttons, its pinch) – not beside the panel. */
    boolean covers(float x, float y) {
        if (params == null || (x == 0 && y == 0)) return false; // Android zeroes a touch on another app's window
        return x >= params.x && x < params.x + params.width && y >= params.y && y < params.y + params.height;
    }

    /** The shutter: a photo, a video's start or its end; with the self-timer on after its seconds, which a second press calls off. */
    void press() {
        if (closed) return;
        if (recorder != null) { if (rolling) stopVideo(true); return; } // until it runs, a press would cut the start
        if (left > 0) { uncount(); return; }
        if (!ready() || !listener.room()) return;
        left = SET.timer;
        countdown.run();
    }

    private final Runnable countdown = new Runnable() {
        @Override public void run() {
            if (closed) return;
            marks.count(left);
            if (left-- > 0) { main.postDelayed(this, 1_000); return; }
            left = 0;
            if (SET.video) startVideo();
            else photo();
        }
    };

    private void uncount() {
        left = 0;
        main.removeCallbacks(countdown);
        if (marks != null) marks.count(0);
    }

    /** The preview runs and nothing is being taken: a press or another setting may come. */
    private boolean ready() { return session != null && device != null && recorder == null && !shooting && !opening; }

    // ------------------------------------------------------------------ the window

    @SuppressLint("ClickableViewAccessibility")
    private boolean makeWindow(int[] at) {
        FrameLayout box = new FrameLayout(context);
        box.setId(R.id.autark_camera);
        box.setOutlineProvider(new ViewOutlineProvider() {
            @Override public void getOutline(View v, Outline outline) { outline.setRoundRect(0, 0, v.getWidth(), v.getHeight(), dp(CORNER_DP)); }
        });
        box.setClipToOutline(true);
        TextureView texture = new TextureView(context);
        texture.setOpaque(false); // beside the picture the app shows through
        texture.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
            @Override public void onSurfaceTextureAvailable(SurfaceTexture surface, int width, int height) { openLens(); }
            @Override public void onSurfaceTextureSizeChanged(SurfaceTexture surface, int width, int height) { fit(); }
            @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture surface) { lensAway(); return true; }
            @Override public void onSurfaceTextureUpdated(SurfaceTexture surface) {}
        });
        ScaleGestureDetector pinch = new ScaleGestureDetector(context, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            @Override public boolean onScale(ScaleGestureDetector detector) {
                zoomTo(zoom * detector.getScaleFactor());
                return true;
            }
        });
        GestureDetector tap = new GestureDetector(context, new GestureDetector.SimpleOnGestureListener() {
            @Override public boolean onSingleTapUp(MotionEvent up) { focus(up.getX(), up.getY()); return true; }
        });
        texture.setOnTouchListener((v, event) -> { pinch.onTouchEvent(event); tap.onTouchEvent(event); return true; });
        box.addView(texture, new FrameLayout.LayoutParams(-1, -1));
        marks = new CameraFrame(context);
        box.addView(marks, new FrameLayout.LayoutParams(-1, -1));
        bar = new CameraBar(context, hands);
        box.addView(bar, new FrameLayout.LayoutParams(-1, -1));
        WindowManager.LayoutParams window = new WindowManager.LayoutParams(at[2], at[3],
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                PixelFormat.TRANSLUCENT);
        window.gravity = Gravity.TOP | Gravity.START;
        window.x = at[0];
        window.y = at[1];
        TodoButton.inScreen(window);
        ScreenShare.privateWindow(box, true);
        try { windows.addView(box, window); }
        catch (RuntimeException refused) { ScreenShare.privateWindow(box, false); return false; }
        frame = box;
        params = window;
        view = texture;
        bar.show(SET, lens.can, zoom, false);
        return true;
    }

    // ------------------------------------------------------------------ the settings

    /** What a tap on the preview's buttons does; a video that runs keeps its sizes. */
    private final CameraBar.Hands hands = new CameraBar.Hands() {
        @Override public void flash() { SET.flash = BubbleMedia.nextFlash(SET.flash); changed(); }
        @Override public void timer() { uncount(); SET.nextTimer(); changed(); }
        @Override public void shape() { if (ready()) { SET.nextShape(); resize(); } }
        @Override public void size() { if (ready()) { SET.big = !SET.big; resize(); } }
        @Override public void light(int steps) { SET.light = steps; changed(); }
        @Override public void tone() { SET.nextTone(lens.can); changed(); }
        @Override public void scene() { SET.nextScene(lens.can); changed(); }
        @Override public void grid() { SET.grid = !SET.grid; changed(); fit(); }
        @Override public void mode() {
            if (!ready()) return;
            SET.video = !SET.video;
            resize();
            listener.mode(SET.video ? VIDEO : PHOTO);
        }
        @Override public void lens() { switchLens(); }
        @Override public void zoom(float to) { zoomTo(to); }
    };

    private void changed() {
        if (closed) return;
        bar.show(SET, lens.can, zoom, recorder != null);
        repeat();
    }

    private void zoomTo(float to) {
        float next = BubbleMedia.zoom(to, lens.can.zoomMin, lens.can.zoomMax);
        if (closed || next == zoom) return;
        zoom = next;
        bar.zoom(zoom);
        repeat();
    }

    /** Another shape, size or mode: other sizes of the same lens, and the preview's place for them. */
    private void resize() {
        uncount();
        closeSession();
        if (!sized()) { fail("The camera did not open."); return; }
        listener.moved();
        startSession(false);
    }

    /** The lens's sizes for what is set, and the reader its photos arrive in. */
    private boolean sized() {
        if (reader != null) { reader.close(); reader = null; }
        spot = null;
        SET.fit(lens.can);
        if (!lens.sizes(SET)) return false;
        reader = ImageReader.newInstance(lens.photo.getWidth(), lens.photo.getHeight(), ImageFormat.JPEG, 2);
        reader.setOnImageAvailableListener(this::photoReady, work);
        bar.show(SET, lens.can, zoom, false);
        fit();
        return true;
    }

    /** A tap on the picture: focus and light are measured there for a while. */
    @SuppressWarnings("deprecation")
    private void focus(float x, float y) {
        if (closed || session == null || lens.preview == null || !lens.aims()) return;
        float[] whole = shown(), kept = CameraSettings.kept(whole, SET.shape());
        if (x < kept[0] || x > kept[2] || y < kept[1] || y > kept[3]) return;
        spot = lens.spot((x - whole[0]) / (whole[2] - whole[0]), (y - whole[1]) / (whole[3] - whole[1]), windows.getDefaultDisplay().getRotation() * 90, zoom);
        marks.ring(x, y);
        repeat();
        if (lens.focusesAt()) try { // one shot starts the search, the steady request holds what it found
            CaptureRequest.Builder request = steady();
            request.set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_START);
            session.capture(request.build(), null, main);
        } catch (CameraAccessException | IllegalArgumentException | IllegalStateException error) { /* the session went meanwhile */ }
        main.removeCallbacks(unfocus);
        main.postDelayed(unfocus, FOCUS_MS);
    }

    private final Runnable unfocus = this::unfocus;

    private void unfocus() {
        if (shooting) { main.postDelayed(unfocus, FOCUS_MS); return; } // the photo keeps the place it was aimed at
        if (spot == null) return;
        spot = null;
        repeat();
    }

    // ------------------------------------------------------------------ the lens

    @SuppressLint("MissingPermission") // allowed() is asked before the camera opens
    private void openLens() {
        if (closed || opening || view == null || view.getSurfaceTexture() == null) return;
        try {
            zoom = BubbleMedia.zoom(1f, lens.can.zoomMin, lens.can.zoomMax);
            if (!sized()) { fail("The camera did not open."); return; }
            opening = true;
            cameras.openCamera(lens.id, lensState, main);
        } catch (CameraAccessException | SecurityException | IllegalArgumentException | IllegalStateException error) {
            opening = false;
            fail("The camera did not open.");
        }
    }

    /** The preview's surface went while the window stays: session, lens and surface go with it (a running video is
     *  kept); a new surface opens the lens again (onSurfaceTextureAvailable). */
    private void lensAway() {
        if (closed) return;
        stopVideo(true);
        closeSession();
        if (device != null) { device.close(); device = null; }
        if (previewSurface != null) { previewSurface.release(); previewSurface = null; }
    }

    private final CameraDevice.StateCallback lensState = new CameraDevice.StateCallback() {
        @Override public void onOpened(CameraDevice opened) {
            opening = false;
            if (closed) { opened.close(); return; }
            if (device != null && device != opened) device.close(); // never two lenses open
            device = opened;
            startSession(false);
        }
        @Override public void onDisconnected(CameraDevice gone) {
            opening = false;
            gone.close();
            if (device == gone || device == null) { device = null; fail("Another app took the camera."); }
        }
        @Override public void onError(CameraDevice broken, int error) {
            opening = false;
            broken.close();
            if (device == broken || device == null) { device = null; fail("The camera did not open."); }
        }
    };

    /** The whole picture in the preview, upright and as large as fits, in every turn of the screen; what a photo keeps of it stays clear. */
    @SuppressWarnings("deprecation")
    private void fit() {
        if (view == null || lens.preview == null || view.getWidth() <= 0 || view.getHeight() <= 0) return;
        int width = view.getWidth(), height = view.getHeight();
        int rotation = windows.getDefaultDisplay().getRotation();
        float[] whole = shown();
        float w = whole[2] - whole[0], h = whole[3] - whole[1], cx = width / 2f, cy = height / 2f;
        Matrix matrix = new Matrix();
        if (rotation == Surface.ROTATION_90 || rotation == Surface.ROTATION_270) { // the picture lies turned in the view: its sides swap
            matrix.setScale(h / width, w / height, cx, cy);
            matrix.postRotate(90 * (rotation - 2), cx, cy);
        } else {
            matrix.setScale(w / width, h / height, cx, cy);
            if (rotation == Surface.ROTATION_180) matrix.postRotate(180, cx, cy);
        }
        view.setTransform(matrix);
        marks.show(CameraSettings.kept(whole, SET.shape()), SET.grid);
    }

    /** Where the whole picture lies in the preview now. */
    @SuppressWarnings("deprecation")
    private float[] shown() {
        boolean sideways = (lens.sensor + windows.getDefaultDisplay().getRotation() * 90) % 180 != 0;
        int width = lens.preview.getWidth(), height = lens.preview.getHeight();
        return CameraSettings.shown(view.getWidth(), view.getHeight(), sideways ? height : width, sideways ? width : height);
    }

    @SuppressWarnings("deprecation") // the list form runs from Android 8 on
    private void startSession(boolean recording) {
        if (closed || device == null || view == null) return;
        SurfaceTexture texture = view.getSurfaceTexture();
        if (texture == null) return;
        closeSession();
        texture.setDefaultBufferSize(lens.preview.getWidth(), lens.preview.getHeight());
        if (previewSurface == null) previewSurface = new Surface(texture);
        List<Surface> outputs = new ArrayList<>();
        outputs.add(previewSurface);
        MediaRecorder taking = recorder;
        if (recording && taking != null) outputs.add(taking.getSurface());
        else if (reader != null) outputs.add(reader.getSurface());
        try {
            device.createCaptureSession(outputs, new CameraCaptureSession.StateCallback() {
                @Override public void onConfigured(CameraCaptureSession made) {
                    if (closed || device == null) { made.close(); return; }
                    session = made;
                    repeat();
                    if (recording) startRecorder();
                }
                @Override public void onConfigureFailed(CameraCaptureSession made) {
                    if (recording) { dropVideo("The video did not start."); startSession(false); }
                    else fail("The camera did not open.");
                }
            }, main);
        } catch (CameraAccessException | IllegalArgumentException | IllegalStateException error) {
            if (recording) dropVideo("The video did not start.");
            else fail("The camera did not open.");
        }
    }

    private void closeSession() {
        CameraCaptureSession old = session;
        session = null;
        if (old != null) try { old.close(); } catch (RuntimeException ignored) { /* already closed */ }
    }

    /** The preview's steady request with the flash, zoom and focus as they stand now (after the precapture: its watcher). */
    private void repeat() { repeat(null); }

    private void repeat(CameraCaptureSession.CaptureCallback watch) {
        if (session == null || device == null) return;
        try {
            CaptureRequest.Builder request = steady();
            session.setRepeatingRequest(request.build(), watch, main);
        } catch (CameraAccessException | IllegalArgumentException | IllegalStateException error) {
            /* the session went meanwhile: the next one sets it */
        }
    }

    /** The preview's request, with the running video's surface. */
    private CaptureRequest.Builder steady() throws CameraAccessException {
        boolean video = recorder != null;
        CaptureRequest.Builder request = device.createCaptureRequest(video ? CameraDevice.TEMPLATE_RECORD : CameraDevice.TEMPLATE_PREVIEW);
        request.addTarget(previewSurface);
        if (video) request.addTarget(recorder.getSurface());
        lens.dress(request, SET, video || SET.video, zoom, spot);
        return request;
    }

    /** How far a photo or video is turned upright now. */
    @SuppressWarnings("deprecation")
    private int turn() {
        return BubbleMedia.jpegTurn(held, windows.getDefaultDisplay().getRotation() * 90, lens.sensor, lens.front);
    }

    private void switchLens() {
        if (recorder != null || shooting || opening || !lens.can.both) return; // a second tap waits for the first lens
        uncount();
        closeSession();
        if (device != null) { device.close(); device = null; }
        CameraLens other = CameraLens.find(cameras, !lens.front);
        if (other == null) { fail("The camera did not open."); return; }
        lens = other;
        openLens();
    }

    // ------------------------------------------------------------------ photos

    private void photo() {
        if (session == null || device == null || shooting || !listener.room()) return;
        shooting = true;
        marks.blink();
        if (lens.can.flash && !BubbleMedia.FLASH_OFF.equals(SET.flash)) precapture();
        else still();
    }

    /** The flash measures first (Android's precapture); the photo follows its answer or the clock. */
    private void precapture() {
        try {
            CaptureRequest.Builder request = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            request.addTarget(previewSurface);
            lens.dress(request, SET, false, zoom, spot);
            request.set(CaptureRequest.CONTROL_AE_PRECAPTURE_TRIGGER, CaptureRequest.CONTROL_AE_PRECAPTURE_TRIGGER_START);
            waitingAe = true;
            aeStarted = false;
            aeFrames = 0;
            repeat(aeWatch);
            session.capture(request.build(), aeWatch, main);
            main.postDelayed(aeLate, PRECAPTURE_MS);
        } catch (CameraAccessException | IllegalArgumentException | IllegalStateException error) {
            still();
        }
    }

    private final Runnable aeLate = () -> { if (waitingAe) still(); };

    /** No picture came (a lost buffer, a replaced session): the shutter is free again. */
    private final Runnable photoLate = this::photoNeverCame;

    private void photoNeverCame() {
        if (!shooting || closed) return;
        shooting = false;
        repeat();
        listener.took(null, "The photo did not come.");
    }

    private final CameraCaptureSession.CaptureCallback aeWatch = new CameraCaptureSession.CaptureCallback() {
        @Override public void onCaptureCompleted(CameraCaptureSession made, CaptureRequest request, TotalCaptureResult result) {
            if (!waitingAe) return;
            Integer ae = result.get(CaptureResult.CONTROL_AE_STATE);
            aeFrames++;
            if (!aeStarted) {
                if (ae == null || ae == CaptureResult.CONTROL_AE_STATE_PRECAPTURE || ae == CaptureResult.CONTROL_AE_STATE_FLASH_REQUIRED) aeStarted = true;
                else if (ae == CaptureResult.CONTROL_AE_STATE_CONVERGED && aeFrames >= 5) still(); // bright enough: no flash needed
                return;
            }
            if (ae == null || ae != CaptureResult.CONTROL_AE_STATE_PRECAPTURE) still();
        }
    };

    private void still() {
        waitingAe = false;
        main.removeCallbacks(aeLate);
        if (session == null || device == null || reader == null) { shooting = false; return; }
        try {
            CaptureRequest.Builder request = device.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
            request.addTarget(reader.getSurface());
            lens.dress(request, SET, false, zoom, spot);
            request.set(CaptureRequest.JPEG_ORIENTATION, turn());
            request.set(CaptureRequest.JPEG_QUALITY, (byte) 90);
            session.capture(request.build(), new CameraCaptureSession.CaptureCallback() {
                @Override public void onCaptureCompleted(CameraCaptureSession made, CaptureRequest done, TotalCaptureResult result) { repeat(); }
                @Override public void onCaptureFailed(CameraCaptureSession made, CaptureRequest done, android.hardware.camera2.CaptureFailure failure) {
                    main.removeCallbacks(photoLate);
                    shooting = false;
                    repeat();
                    listener.took(null, "The photo did not come.");
                }
            }, main);
            main.removeCallbacks(photoLate);
            main.postDelayed(photoLate, PHOTO_LATE_MS);
        } catch (CameraAccessException | IllegalArgumentException | IllegalStateException error) {
            shooting = false;
            repeat();
            listener.took(null, "The photo did not come.");
        }
    }

    /** The worker: the camera's JPEG becomes the draft's photo (upright, small enough). */
    private void photoReady(ImageReader from) {
        BubblePick.Got got = null;
        try (Image image = from.acquireNextImage()) {
            if (image != null) {
                ByteBuffer bytes = image.getPlanes()[0].getBuffer();
                byte[] jpeg = new byte[bytes.remaining()];
                bytes.get(jpeg);
                File raw = BubblePick.newFile(context, "camera", "jpg");
                try (OutputStream out = new FileOutputStream(raw)) { out.write(jpeg); }
                got = BubblePick.photo(context, raw, thumbPx, SET.longest(), SET.shape() == CameraSettings.SQUARE);
            }
        } catch (IOException | RuntimeException failed) {
            got = null;
        }
        BubblePick.Got photo = got;
        main.post(() -> {
            main.removeCallbacks(photoLate);
            shooting = false;
            listener.took(photo, photo == null ? "The photo did not come." : null);
        });
    }

    // ------------------------------------------------------------------ videos

    @SuppressWarnings("deprecation") // MediaRecorder() before Android 12
    @SuppressLint("MissingPermission") // the microphone only when Android allows it (checked here)
    private void startVideo() {
        if (session == null || device == null || recorder != null || shooting || lens.video == null || !listener.room()) return;
        MediaRecorder taking = null;
        try {
            videoFile = BubblePick.newFile(context, "video", "mp4");
            taking = Build.VERSION.SDK_INT >= 31 ? new MediaRecorder(context) : new MediaRecorder();
            boolean sound = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            if (sound) taking.setAudioSource(MediaRecorder.AudioSource.CAMCORDER);
            taking.setVideoSource(MediaRecorder.VideoSource.SURFACE);
            taking.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            taking.setOutputFile(videoFile.getPath());
            taking.setVideoEncodingBitRate(Math.max(lens.video.getWidth(), lens.video.getHeight()) > CameraSettings.VIDEO_USUAL ? VIDEO_BITS_LARGE : VIDEO_BITS);
            taking.setVideoFrameRate(30);
            taking.setVideoSize(lens.video.getWidth(), lens.video.getHeight());
            taking.setVideoEncoder(MediaRecorder.VideoEncoder.H264);
            if (sound) {
                taking.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
                taking.setAudioEncodingBitRate(SOUND_BITS);
                taking.setAudioSamplingRate(44_100);
            }
            taking.setOrientationHint(turn());
            taking.setMaxDuration((int) BubbleMedia.VIDEO_LONGEST_MS);
            taking.setMaxFileSize(TodoPost.FILE_MAX_BYTES - 1_000_000L);
            taking.setOnInfoListener((which, what, extra) -> {
                if (what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED || what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_FILESIZE_REACHED) {
                    main.post(() -> { if (recorder == which) stopVideo(true); });
                }
            });
            taking.prepare();
        } catch (IOException | RuntimeException failed) {
            if (taking != null) taking.release();
            if (videoFile != null) videoFile.delete();
            videoFile = null;
            listener.took(null, "The video did not start.");
            return;
        }
        recorder = taking;
        bar.show(SET, lens.can, zoom, true);
        startSession(true);
    }

    private void startRecorder() {
        MediaRecorder taking = recorder;
        if (taking == null) return;
        try { taking.start(); }
        catch (RuntimeException refused) { dropVideo("The video did not start."); startSession(false); return; }
        rolling = true;
        recordStart = SystemClock.elapsedRealtime();
        listener.mode(RECORDING);
        main.post(clockTick);
    }

    private final Runnable clockTick = new Runnable() {
        @Override public void run() {
            if (recorder == null) return;
            bar.clock(BubbleChat.clock(SystemClock.elapsedRealtime() - recordStart));
            main.postDelayed(this, CLOCK_MS);
        }
    };

    /** Ends the running video: `keep` puts it into the draft. */
    private void stopVideo(boolean keep) {
        MediaRecorder taking = recorder;
        if (taking == null) return;
        recorder = null;
        rolling = false;
        main.removeCallbacks(clockTick);
        bar.clock(null);
        CameraCaptureSession running = session;
        if (running != null) {
            try { running.stopRepeating(); running.abortCaptures(); } catch (CameraAccessException | IllegalStateException ignored) { /* it goes anyway */ }
        }
        boolean whole = true;
        try { taking.stop(); } catch (RuntimeException tooShort) { whole = false; }
        taking.release();
        File file = videoFile;
        videoFile = null;
        if (!closed) {
            bar.show(SET, lens.can, zoom, false);
            startSession(false);
            listener.mode(SET.video ? VIDEO : PHOTO);
        }
        if (file == null) return;
        if (!keep || !whole || file.length() == 0) {
            file.delete();
            if (keep) listener.took(null, "Nothing recorded.");
            return;
        }
        Handler worker = work;
        Runnable finish = () -> {
            BubblePick.Got got = new BubblePick.Got(TodoPost.Item.FILE, file, null, "video/mp4", videoThumb(file));
            main.post(() -> listener.took(got, null));
        };
        if (worker == null || !worker.post(finish)) finish.run();
    }

    /** A video that never started goes without a file. */
    private void dropVideo(String problem) {
        MediaRecorder taking = recorder;
        recorder = null;
        rolling = false;
        if (taking != null) taking.release();
        if (videoFile != null) videoFile.delete();
        videoFile = null;
        bar.show(SET, lens.can, zoom, false);
        listener.mode(SET.video ? VIDEO : PHOTO);
        listener.took(null, problem);
    }

    private Bitmap videoThumb(File file) {
        MediaMetadataRetriever frames = new MediaMetadataRetriever();
        try {
            frames.setDataSource(file.getPath());
            Bitmap first = frames.getFrameAtTime(0);
            if (first == null || first.getHeight() <= 0) return null;
            int width = Math.max(1, Math.round(first.getWidth() * thumbPx / (float) first.getHeight()));
            return Bitmap.createScaledBitmap(first, width, thumbPx, true);
        } catch (RuntimeException unreadable) {
            return null;
        } finally {
            try { frames.release(); } catch (IOException | RuntimeException ignored) { /* nothing held */ }
        }
    }

    // ------------------------------------------------------------------ the end

    private void fail(String problem) {
        if (closed) return;
        close();
        listener.closed(problem);
    }

    /** Off: a running video is kept, the lens and the window go (the main thread). */
    void close() {
        if (closed) return;
        closed = true; // first: the video's end starts no new preview
        stopVideo(true);
        waitingAe = false;
        main.removeCallbacks(aeLate);
        main.removeCallbacks(photoLate);
        main.removeCallbacks(clockTick);
        main.removeCallbacks(unfocus);
        uncount();
        if (turning != null) turning.disable();
        closeSession();
        if (device != null) { device.close(); device = null; }
        if (reader != null) { reader.close(); reader = null; }
        if (previewSurface != null) { previewSurface.release(); previewSurface = null; }
        FrameLayout box = frame;
        frame = null;
        params = null;
        view = null;
        if (box != null) try { windows.removeViewImmediate(box); } catch (RuntimeException gone) { /* already gone */ }
        if (box != null) ScreenShare.privateWindow(box, false);
        if (thread != null) thread.quitSafely();
    }
}
