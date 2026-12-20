// Owns: the bubble's own camera (Stanislaus, 20.12.2026: "Kamera als Vorschau über der App, nie die Kamera-App; das
// Panel bleibt, wird durchsichtig; ein Aufnahmeknopf in der Bubble; mehrere Fotos und Videos, alle angehängt; Blitz,
// Linse wechseln, Zoom"). A rounded preview window of its own (accessibility overlay, no focus, FLAG_SECURE) beside the
// open panel – where it stands is BubbleMedia.beside – shows the lens through Camera2; its buttons: close, flash
// (off, auto, on – a video lights with the torch while on), photo or video, back or front lens; two fingers zoom. The
// shot itself is the bubble's mark (TodoButton): press() takes a photo, starts a video or ends the running one. Every
// photo (upright, at most BubblePick's PHOTO_PX) and video (MP4 720p, sound when the microphone is allowed, at most
// BubbleMedia.VIDEO_LONGEST_MS and under TodoPost.FILE_MAX_BYTES) lands in cache/bubble/ and goes to the Listener on
// the main thread at once, so each one is in the draft. It runs only while the panel (BubbleTyping, an app window in
// front) is open: Android gives the camera to an app in front.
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
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.SurfaceTexture;
import android.graphics.drawable.GradientDrawable;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.CaptureResult;
import android.hardware.camera2.TotalCaptureResult;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.media.MediaMetadataRetriever;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Range;
import android.util.Size;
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
import android.widget.ImageView;
import android.widget.TextView;
import com.teydralab.autark.android.R;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;

final class BubbleCamera {
    /** What the bubble's mark does next: a photo, a video, or end the running video. */
    static final int PHOTO = 0, VIDEO = 1, RECORDING = 2;

    interface Listener {
        /** A photo or video in cache/bubble/ (main thread), or null and a line when it did not come. */
        void took(BubblePick.Got got, String problem);
        /** The mark's next press changed (PHOTO, VIDEO, RECORDING). */
        void mode(int next);
        /** The camera closed by itself (its x, an error); `problem` is a line or null. */
        void closed(String problem);
        /** One more file fits into the draft (else the listener says why). */
        boolean room();
    }

    private static final int PHOTO_LONGEST = 2600, PREVIEW_LONGEST = 1920, VIDEO_LONGEST = 1280;
    private static final int BUTTON_DP = 40, GAP_DP = 8, LEAST_DP = 150, CORNER_DP = 16;
    private static final int VIDEO_BITS = 2_000_000, SOUND_BITS = 96_000;
    private static final long PRECAPTURE_MS = 1_200, CLOCK_MS = 500;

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
    private View veil;
    private ImageView flashButton, modeButton, lensButton;
    private TextView clock;
    private OrientationEventListener turning;
    private int held = OrientationEventListener.ORIENTATION_UNKNOWN;

    private String cameraId;
    private boolean front, bothLenses, hasFlash;
    private int sensor;
    private CameraCharacteristics traits;
    private CameraDevice device;
    private CameraCaptureSession session;
    private Surface previewSurface;
    private Size previewSize, videoSize;
    private ImageReader reader;
    private MediaRecorder recorder;
    private File videoFile;
    private long recordStart;
    private String flash = BubbleMedia.FLASH_OFF;
    private boolean videoMode, shooting, waitingAe, aeStarted, closed;
    /** A lens is being opened (no second one meanwhile); the recorder runs (a press before that is ignored). */
    private boolean opening, rolling;
    /** A photo whose picture never came frees the shutter after this. */
    private static final long PHOTO_LATE_MS = 5_000;
    private int aeFrames;
    private float zoom = 1f, zoomMin = 1f, zoomMax = 1f;

    BubbleCamera(Context context, WindowManager windows, int thumbPx, Listener listener) {
        this.context = context;
        this.windows = windows;
        this.thumbPx = thumbPx;
        this.listener = listener;
    }

    /** Android allows the camera to this app (asked once through BubblePick). */
    static boolean allowed(Context context) {
        return context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    private int dp(int value) { return Math.round(value * context.getResources().getDisplayMetrics().density); }

    /** Where it stands for this panel (screen px: left, top, width, height). */
    int[] beside(int panelX, int panelY, int panelWidth, int panelHeight, int screenWidth, int screenHeight) {
        return BubbleMedia.beside(panelX, panelY, panelWidth, panelHeight, screenWidth, screenHeight, dp(GAP_DP), dp(LEAST_DP));
    }

    /** The main thread: the preview at `at` (beside); false when this phone has no camera to open. */
    boolean open(int[] at) {
        cameras = context.getSystemService(CameraManager.class);
        if (cameras == null || !choose(false)) return false;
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

    /** The bubble's mark: a photo, a video's start or its end. */
    void press() {
        if (closed) return;
        if (recorder != null) { if (rolling) stopVideo(true); return; } // until it runs, a press would cut the start
        if (videoMode) startVideo();
        else photo();
    }

    // ------------------------------------------------------------------ the window

    @SuppressLint("ClickableViewAccessibility")
    private boolean makeWindow(int[] at) {
        FrameLayout box = new FrameLayout(context);
        box.setId(R.id.autark_camera);
        box.setBackgroundColor(Color.BLACK);
        box.setOutlineProvider(new ViewOutlineProvider() {
            @Override public void getOutline(View v, Outline outline) { outline.setRoundRect(0, 0, v.getWidth(), v.getHeight(), dp(CORNER_DP)); }
        });
        box.setClipToOutline(true);
        TextureView texture = new TextureView(context);
        texture.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
            @Override public void onSurfaceTextureAvailable(SurfaceTexture surface, int width, int height) { openLens(); }
            @Override public void onSurfaceTextureSizeChanged(SurfaceTexture surface, int width, int height) { fit(); }
            @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture surface) { lensAway(); return true; }
            @Override public void onSurfaceTextureUpdated(SurfaceTexture surface) {}
        });
        ScaleGestureDetector pinch = new ScaleGestureDetector(context, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            @Override public boolean onScale(ScaleGestureDetector detector) {
                float next = BubbleMedia.pinch(zoom, detector.getScaleFactor(), zoomMin, zoomMax);
                if (next != zoom) { zoom = next; repeat(); }
                return true;
            }
        });
        texture.setOnTouchListener((v, event) -> { pinch.onTouchEvent(event); return true; });
        box.addView(texture, new FrameLayout.LayoutParams(-1, -1));
        veil = new View(context);
        veil.setBackgroundColor(Color.WHITE);
        veil.setAlpha(0f);
        box.addView(veil, new FrameLayout.LayoutParams(-1, -1));
        box.addView(button(R.id.autark_action_close_camera, R.drawable.ic_todo_close, "Close camera", this::closeByHand), corner(Gravity.TOP | Gravity.START));
        flashButton = button(R.id.autark_action_flash, R.drawable.ic_todo_flash_off, "Flash off", this::nextFlash);
        box.addView(flashButton, corner(Gravity.TOP | Gravity.END));
        modeButton = button(R.id.autark_action_record_video, R.drawable.ic_todo_video, "Video", this::switchMode);
        box.addView(modeButton, corner(Gravity.BOTTOM | Gravity.START));
        lensButton = button(R.id.autark_action_switch_camera, R.drawable.ic_todo_switch_camera, "Switch camera", this::switchLens);
        box.addView(lensButton, corner(Gravity.BOTTOM | Gravity.END));
        clock = new TextView(context);
        clock.setTextColor(Color.WHITE);
        clock.setTextSize(13);
        clock.setPadding(dp(8), dp(3), dp(8), dp(3));
        GradientDrawable pill = new GradientDrawable();
        pill.setColor(Color.argb(170, 0, 0, 0));
        pill.setCornerRadius(dp(12));
        clock.setBackground(pill);
        clock.setVisibility(View.GONE);
        FrameLayout.LayoutParams clockAt = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        clockAt.topMargin = dp(GAP_DP) + (dp(BUTTON_DP) - dp(22)) / 2;
        box.addView(clock, clockAt);
        WindowManager.LayoutParams window = new WindowManager.LayoutParams(at[2], at[3],
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED | WindowManager.LayoutParams.FLAG_SECURE,
                PixelFormat.TRANSLUCENT);
        window.gravity = Gravity.TOP | Gravity.START;
        window.x = at[0];
        window.y = at[1];
        TodoButton.inScreen(window);
        try { windows.addView(box, window); } catch (RuntimeException refused) { return false; }
        frame = box;
        params = window;
        view = texture;
        showLens();
        return true;
    }

    private ImageView button(int id, int drawable, String says, Runnable action) {
        ImageView button = new ImageView(context);
        button.setId(id);
        button.setImageResource(drawable);
        button.setColorFilter(Color.WHITE);
        button.setContentDescription(says);
        button.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        button.setPadding(dp(9), dp(9), dp(9), dp(9));
        GradientDrawable round = new GradientDrawable();
        round.setShape(GradientDrawable.OVAL);
        round.setColor(Color.argb(140, 0, 0, 0));
        button.setBackground(round);
        button.setOnClickListener(v -> { if (!closed) action.run(); });
        return button;
    }

    private FrameLayout.LayoutParams corner(int gravity) {
        FrameLayout.LayoutParams at = new FrameLayout.LayoutParams(dp(BUTTON_DP), dp(BUTTON_DP), gravity);
        at.setMargins(dp(GAP_DP), dp(GAP_DP), dp(GAP_DP), dp(GAP_DP));
        return at;
    }

    /** The buttons say what this lens can and what runs. */
    private void showLens() {
        if (flashButton == null) return;
        flashButton.setVisibility(hasFlash ? View.VISIBLE : View.GONE);
        flashButton.setImageResource(BubbleMedia.FLASH_ON.equals(flash) ? R.drawable.ic_todo_flash
                : BubbleMedia.FLASH_AUTO.equals(flash) ? R.drawable.ic_todo_flash_auto : R.drawable.ic_todo_flash_off);
        flashButton.setContentDescription("Flash " + flash);
        boolean running = recorder != null;
        lensButton.setVisibility(bothLenses && !running ? View.VISIBLE : View.GONE);
        modeButton.setVisibility(running ? View.GONE : View.VISIBLE);
        modeButton.setImageResource(videoMode ? R.drawable.ic_todo_camera : R.drawable.ic_todo_video);
        modeButton.setContentDescription(videoMode ? "Photo" : "Video");
    }

    // ------------------------------------------------------------------ the lens

    /** The back lens first (or the front one when asked); false without any. */
    private boolean choose(boolean wantFront) {
        String back = null, frontId = null, other = null;
        try {
            for (String id : cameras.getCameraIdList()) {
                Integer facing = cameras.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) { if (back == null) back = id; }
                else if (facing != null && facing == CameraCharacteristics.LENS_FACING_FRONT) { if (frontId == null) frontId = id; }
                else if (other == null) other = id;
            }
        } catch (CameraAccessException | RuntimeException none) {
            return false;
        }
        if (back == null) back = other;
        bothLenses = back != null && frontId != null;
        cameraId = wantFront ? (frontId != null ? frontId : back) : (back != null ? back : frontId);
        if (cameraId == null) return false;
        front = cameraId.equals(frontId);
        return true;
    }

    @SuppressLint("MissingPermission") // allowed() is asked before the camera opens
    private void openLens() {
        if (closed || opening || view == null || view.getSurfaceTexture() == null) return;
        if (reader != null) { reader.close(); reader = null; }
        try {
            traits = cameras.getCameraCharacteristics(cameraId);
            StreamConfigurationMap map = traits.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            if (map == null) { fail("The camera did not open."); return; }
            Integer mounted = traits.get(CameraCharacteristics.SENSOR_ORIENTATION);
            sensor = mounted == null ? 90 : mounted;
            Boolean flashes = traits.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
            hasFlash = flashes != null && flashes;
            previewSize = pick(map.getOutputSizes(SurfaceTexture.class), PREVIEW_LONGEST);
            videoSize = pick(map.getOutputSizes(MediaRecorder.class), VIDEO_LONGEST);
            Size photo = pick(map.getOutputSizes(ImageFormat.JPEG), PHOTO_LONGEST);
            if (previewSize == null || photo == null) { fail("The camera did not open."); return; }
            zoomBounds();
            reader = ImageReader.newInstance(photo.getWidth(), photo.getHeight(), ImageFormat.JPEG, 2);
            reader.setOnImageAvailableListener(this::photoReady, work);
            showLens();
            fit();
            opening = true;
            cameras.openCamera(cameraId, lensState, main);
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

    private static Size pick(Size[] sizes, int longest) {
        if (sizes == null || sizes.length == 0) return null;
        int[] widths = new int[sizes.length], heights = new int[sizes.length];
        for (int i = 0; i < sizes.length; i++) { widths[i] = sizes[i].getWidth(); heights[i] = sizes[i].getHeight(); }
        int at = BubbleMedia.size(widths, heights, longest);
        return at < 0 ? null : sizes[at];
    }

    private void zoomBounds() {
        zoomMin = 1f;
        zoomMax = 1f;
        if (Build.VERSION.SDK_INT >= 30) {
            Range<Float> ratio = traits.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE);
            if (ratio != null) { zoomMin = ratio.getLower(); zoomMax = ratio.getUpper(); }
        }
        if (zoomMax <= 1f) {
            Float digital = traits.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM);
            if (digital != null) zoomMax = Math.max(1f, digital);
        }
        zoom = BubbleMedia.zoom(1f, zoomMin, zoomMax);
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

    /** The upright picture fills the preview, cut at the edges, in every turn of the screen. */
    @SuppressWarnings("deprecation")
    private void fit() {
        if (view == null || previewSize == null) return;
        int width = view.getWidth(), height = view.getHeight();
        if (width <= 0 || height <= 0) return;
        int rotation = windows.getDefaultDisplay().getRotation();
        boolean sideways = sensor % 180 != 0;
        int uprightW = sideways ? previewSize.getHeight() : previewSize.getWidth();
        int uprightH = sideways ? previewSize.getWidth() : previewSize.getHeight();
        Matrix matrix = new Matrix();
        float cx = width / 2f, cy = height / 2f;
        if (rotation == Surface.ROTATION_90 || rotation == Surface.ROTATION_270) {
            RectF window = new RectF(0, 0, width, height);
            RectF buffer = new RectF(0, 0, uprightW, uprightH);
            buffer.offset(cx - buffer.centerX(), cy - buffer.centerY());
            matrix.setRectToRect(window, buffer, Matrix.ScaleToFit.FILL);
            float scale = Math.max(height / (float) uprightW, width / (float) uprightH);
            matrix.postScale(scale, scale, cx, cy);
            matrix.postRotate(90 * (rotation - 2), cx, cy);
        } else {
            float[] fill = BubbleMedia.fill(width, height, uprightW, uprightH);
            matrix.setScale(fill[0], fill[1], cx, cy);
            if (rotation == Surface.ROTATION_180) matrix.postRotate(180, cx, cy);
        }
        view.setTransform(matrix);
    }

    @SuppressWarnings("deprecation") // the list form runs from Android 8 on
    private void startSession(boolean recording) {
        if (closed || device == null || view == null) return;
        SurfaceTexture texture = view.getSurfaceTexture();
        if (texture == null) return;
        closeSession();
        texture.setDefaultBufferSize(previewSize.getWidth(), previewSize.getHeight());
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
            boolean video = recorder != null;
            CaptureRequest.Builder request = device.createCaptureRequest(video ? CameraDevice.TEMPLATE_RECORD : CameraDevice.TEMPLATE_PREVIEW);
            request.addTarget(previewSurface);
            if (video) request.addTarget(recorder.getSurface());
            common(request, video || videoMode);
            session.setRepeatingRequest(request.build(), watch, main);
        } catch (CameraAccessException | IllegalArgumentException | IllegalStateException error) {
            /* the session went meanwhile: the next one sets it */
        }
    }

    private void common(CaptureRequest.Builder request, boolean video) {
        int[] focus = traits.get(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES);
        int wanted = video ? CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO : CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE;
        if (focus != null) for (int mode : focus) if (mode == wanted) { request.set(CaptureRequest.CONTROL_AF_MODE, wanted); break; }
        request.set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO);
        if (!hasFlash || BubbleMedia.FLASH_OFF.equals(flash)) {
            request.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
            request.set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_OFF);
        } else if (video) {
            request.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
            request.set(CaptureRequest.FLASH_MODE, BubbleMedia.FLASH_ON.equals(flash) ? CaptureRequest.FLASH_MODE_TORCH : CaptureRequest.FLASH_MODE_OFF);
        } else {
            request.set(CaptureRequest.CONTROL_AE_MODE, BubbleMedia.FLASH_ON.equals(flash)
                    ? CaptureRequest.CONTROL_AE_MODE_ON_ALWAYS_FLASH : CaptureRequest.CONTROL_AE_MODE_ON_AUTO_FLASH);
        }
        if (Build.VERSION.SDK_INT >= 30 && traits.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE) != null) {
            request.set(CaptureRequest.CONTROL_ZOOM_RATIO, zoom);
        } else if (zoom > 1f) {
            Rect active = traits.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
            if (active != null) {
                int[] cut = BubbleMedia.crop(active.width(), active.height(), zoom);
                request.set(CaptureRequest.SCALER_CROP_REGION, new Rect(active.left + cut[0], active.top + cut[1], active.left + cut[2], active.top + cut[3]));
            }
        }
    }

    /** How far a photo or video is turned upright now. */
    @SuppressWarnings("deprecation")
    private int turn() {
        return BubbleMedia.jpegTurn(held, windows.getDefaultDisplay().getRotation() * 90, sensor, front);
    }

    // ------------------------------------------------------------------ the buttons

    private void nextFlash() {
        flash = BubbleMedia.nextFlash(flash);
        showLens();
        repeat();
    }

    private void switchMode() {
        if (recorder != null || shooting) return;
        videoMode = !videoMode;
        showLens();
        repeat();
        listener.mode(videoMode ? VIDEO : PHOTO);
    }

    private void switchLens() {
        if (recorder != null || shooting || opening || !bothLenses) return; // a second tap waits for the first lens
        closeSession();
        if (device != null) { device.close(); device = null; }
        if (reader != null) { reader.close(); reader = null; }
        if (!choose(!front)) { fail("The camera did not open."); return; }
        openLens();
    }

    private void closeByHand() {
        close();
        listener.closed(null);
    }

    // ------------------------------------------------------------------ photos

    private void photo() {
        if (session == null || device == null || shooting || !listener.room()) return;
        shooting = true;
        blink();
        if (hasFlash && !BubbleMedia.FLASH_OFF.equals(flash)) precapture();
        else still();
    }

    /** The flash measures first (Android's precapture); the photo follows its answer or the clock. */
    private void precapture() {
        try {
            CaptureRequest.Builder request = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            request.addTarget(previewSurface);
            common(request, false);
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
            common(request, false);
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
                got = BubblePick.photo(context, raw, thumbPx);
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

    /** A short white veil over the preview: the photo is taken. */
    private void blink() {
        if (veil == null) return;
        veil.animate().cancel();
        veil.setAlpha(0.45f);
        veil.animate().alpha(0f).setDuration(220);
    }

    // ------------------------------------------------------------------ videos

    @SuppressWarnings("deprecation") // MediaRecorder() before Android 12
    @SuppressLint("MissingPermission") // the microphone only when Android allows it (checked here)
    private void startVideo() {
        if (session == null || device == null || recorder != null || shooting || videoSize == null || !listener.room()) return;
        MediaRecorder taking = null;
        try {
            videoFile = BubblePick.newFile(context, "video", "mp4");
            taking = Build.VERSION.SDK_INT >= 31 ? new MediaRecorder(context) : new MediaRecorder();
            boolean sound = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            if (sound) taking.setAudioSource(MediaRecorder.AudioSource.CAMCORDER);
            taking.setVideoSource(MediaRecorder.VideoSource.SURFACE);
            taking.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            taking.setOutputFile(videoFile.getPath());
            taking.setVideoEncodingBitRate(VIDEO_BITS);
            taking.setVideoFrameRate(30);
            taking.setVideoSize(videoSize.getWidth(), videoSize.getHeight());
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
        showLens();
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
        clock.setVisibility(View.VISIBLE);
        main.post(clockTick);
    }

    private final Runnable clockTick = new Runnable() {
        @Override public void run() {
            if (recorder == null || clock == null) return;
            clock.setText("● " + BubbleChat.clock(SystemClock.elapsedRealtime() - recordStart));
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
        if (clock != null) clock.setVisibility(View.GONE);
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
            showLens();
            startSession(false);
            listener.mode(videoMode ? VIDEO : PHOTO);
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
        showLens();
        listener.mode(videoMode ? VIDEO : PHOTO);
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
        if (thread != null) thread.quitSafely();
    }
}
