// Owns: one lens of this phone as the bubble's camera uses it: which one is opened (the back first), what it can
// (CameraSettings.Lens: flash, brightness, white balance, its own HDR and night, zoom), its sizes for the shape and size that
// are set, a request's flash, focus, light, colour, scene and zoom, and where a tap lies on its sensor.
// Never: the open camera and its session (BubbleCamera), a choice of the person's (CameraSettings), a view.
package com.teydralab.autark.android.phoneuse;

import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.graphics.SurfaceTexture;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.MeteringRectangle;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.MediaRecorder;
import android.os.Build;
import android.util.Range;
import android.util.Size;

final class CameraLens {
    /** The sensor's photo may be a little longer than what is kept of it (BubblePick makes it smaller). */
    private static final int PHOTO_SPARE = 552;
    /** A preview beside a photo of any size is at most 1080 lines high (Camera2 promises no more). */
    private static final int PREVIEW_LINES = 1080;

    final String id;
    final boolean front;
    /** How far the sensor is turned in the phone. */
    final int sensor;
    final CameraSettings.Lens can = new CameraSettings.Lens();
    /** Null until sizes(). */
    Size preview, photo, video;
    private final CameraCharacteristics traits;
    private final StreamConfigurationMap map;
    private final Range<Float> zoomRatio;

    private CameraLens(String id, boolean front, boolean both, CameraCharacteristics traits) {
        this.id = id;
        this.front = front;
        this.traits = traits;
        map = traits.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
        Integer mounted = traits.get(CameraCharacteristics.SENSOR_ORIENTATION);
        sensor = mounted == null ? 90 : mounted;
        Boolean flashes = traits.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
        can.both = both;
        can.flash = flashes != null && flashes;
        Range<Integer> light = traits.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_RANGE);
        if (light != null) { can.lightMin = light.getLower(); can.lightMax = light.getUpper(); }
        can.tones = offered(CameraCharacteristics.CONTROL_AWB_AVAILABLE_MODES);
        can.scenes = offered(CameraCharacteristics.CONTROL_AVAILABLE_SCENE_MODES);
        zoomRatio = Build.VERSION.SDK_INT >= 30 ? traits.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE) : null;
        Float digital = traits.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM);
        if (zoomRatio != null) { can.zoomMin = zoomRatio.getLower(); can.zoomMax = zoomRatio.getUpper(); }
        if (can.zoomMax <= 1f && digital != null) can.zoomMax = Math.max(1f, digital);
    }

    private int[] offered(CameraCharacteristics.Key<int[]> key) {
        int[] modes = traits.get(key);
        return modes == null ? new int[0] : modes;
    }

    /** The back lens first (or the front one when asked); null without any. */
    static CameraLens find(CameraManager cameras, boolean wantFront) {
        String back = null, frontId = null, other = null;
        try {
            for (String id : cameras.getCameraIdList()) {
                Integer facing = cameras.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) { if (back == null) back = id; }
                else if (facing != null && facing == CameraCharacteristics.LENS_FACING_FRONT) { if (frontId == null) frontId = id; }
                else if (other == null) other = id;
            }
            if (back == null) back = other;
            String id = wantFront ? (frontId != null ? frontId : back) : (back != null ? back : frontId);
            return id == null ? null : new CameraLens(id, id.equals(frontId), back != null && frontId != null, cameras.getCameraCharacteristics(id));
        } catch (CameraAccessException | RuntimeException none) {
            return null;
        }
    }

    // ------------------------------------------------------------------ sizes

    /** The sizes for what is set now; false when the lens has none that work. */
    boolean sizes(CameraSettings set) {
        if (map == null) return false;
        float ratio = CameraSettings.ratio(set.shape());
        preview = pick(map.getOutputSizes(SurfaceTexture.class), Math.round(PREVIEW_LINES * ratio), ratio);
        Size[] photos = map.getOutputSizes(ImageFormat.JPEG), videos = map.getOutputSizes(MediaRecorder.class);
        Size large = pick(photos, CameraSettings.PHOTO_LARGE, ratio), usual = pick(photos, CameraSettings.PHOTO_USUAL + PHOTO_SPARE, ratio);
        if (usual != null && Math.max(usual.getWidth(), usual.getHeight()) < CameraSettings.PHOTO_USUAL * 9 / 10) usual = large; // nothing close below: the large one made smaller
        Size fullHd = pick(videos, CameraSettings.VIDEO_LARGE, ratio), hd = pick(videos, CameraSettings.VIDEO_USUAL, ratio);
        photo = set.big ? large : usual;
        video = set.big ? fullHd : hd;
        can.usual = set.video ? videoSays(hd) : photoSays(usual, CameraSettings.PHOTO_USUAL, set.shape());
        can.large = set.video ? videoSays(fullHd) : photoSays(large, CameraSettings.PHOTO_LARGE, set.shape());
        return preview != null && photo != null;
    }

    private static Size pick(Size[] sizes, int longest, float ratio) {
        if (sizes == null || sizes.length == 0) return null;
        int[] widths = new int[sizes.length], heights = new int[sizes.length];
        for (int i = 0; i < sizes.length; i++) { widths[i] = sizes[i].getWidth(); heights[i] = sizes[i].getHeight(); }
        int at = BubbleMedia.size(widths, heights, longest, ratio);
        return at < 0 ? null : sizes[at];
    }

    private static String photoSays(Size size, int longest, int shape) {
        return size == null ? "" : CameraSettings.photoSays(size.getWidth(), size.getHeight(), longest, shape);
    }

    private static String videoSays(Size size) { return size == null ? "" : CameraSettings.videoSays(size.getWidth(), size.getHeight()); }

    // ------------------------------------------------------------------ a request

    /** The settings, the zoom and the tapped place (spot; null: the camera measures and focuses by itself) in one request. */
    void dress(CaptureRequest.Builder request, CameraSettings set, boolean video, float zoom, MeteringRectangle[] spot) {
        boolean scene = set.scene != CameraSettings.SCENE_OFF && !video;
        request.set(CaptureRequest.CONTROL_MODE, scene ? CaptureRequest.CONTROL_MODE_USE_SCENE_MODE : CaptureRequest.CONTROL_MODE_AUTO);
        if (scene) request.set(CaptureRequest.CONTROL_SCENE_MODE, set.scene);
        if (CameraSettings.has(can.tones, set.tone)) request.set(CaptureRequest.CONTROL_AWB_MODE, set.tone);
        if (CameraSettings.choosesLight(can)) request.set(CaptureRequest.CONTROL_AE_EXPOSURE_COMPENSATION, set.light);
        boolean aimed = spot != null && focusesAt();
        int steady = video ? CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO : CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE;
        int focus = aimed ? CaptureRequest.CONTROL_AF_MODE_AUTO : steady;
        if (focuses(focus)) request.set(CaptureRequest.CONTROL_AF_MODE, focus);
        if (aimed) request.set(CaptureRequest.CONTROL_AF_REGIONS, spot);
        if (spot != null && regions(CameraCharacteristics.CONTROL_MAX_REGIONS_AE)) request.set(CaptureRequest.CONTROL_AE_REGIONS, spot);
        flash(request, set.flash, video);
        if (Build.VERSION.SDK_INT >= 30 && zoomRatio != null) {
            request.set(CaptureRequest.CONTROL_ZOOM_RATIO, zoom);
        } else if (zoom > 1f) {
            int[] cut = area(zoom);
            request.set(CaptureRequest.SCALER_CROP_REGION, new Rect(cut[0], cut[1], cut[0] + cut[2], cut[1] + cut[3]));
        }
    }

    private void flash(CaptureRequest.Builder request, String flash, boolean video) {
        if (!can.flash || BubbleMedia.FLASH_OFF.equals(flash)) {
            request.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
            request.set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_OFF);
        } else if (video) {
            request.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
            request.set(CaptureRequest.FLASH_MODE, BubbleMedia.FLASH_ON.equals(flash) ? CaptureRequest.FLASH_MODE_TORCH : CaptureRequest.FLASH_MODE_OFF);
        } else {
            request.set(CaptureRequest.CONTROL_AE_MODE, BubbleMedia.FLASH_ON.equals(flash)
                    ? CaptureRequest.CONTROL_AE_MODE_ON_ALWAYS_FLASH : CaptureRequest.CONTROL_AE_MODE_ON_AUTO_FLASH);
        }
    }

    // ------------------------------------------------------------------ a tap on the picture

    /** The lens can measure or focus at one place of the picture. */
    boolean aims() { return focusesAt() || regions(CameraCharacteristics.CONTROL_MAX_REGIONS_AE); }

    /** The lens can focus at one place (a trigger starts it). */
    boolean focusesAt() { return regions(CameraCharacteristics.CONTROL_MAX_REGIONS_AF) && focuses(CaptureRequest.CONTROL_AF_MODE_AUTO); }

    /** The place `u`, `v` (0 to 1 over the picture as shown, on a screen turned by `display` degrees) for dress(). */
    MeteringRectangle[] spot(float u, float v, int display, float zoom) {
        float ratio = preview.getWidth() / (float) preview.getHeight();
        int[] at = CameraSettings.onSensor(u, v, BubbleMedia.jpegTurn(-1, display, sensor, front), front, area(zoomRatio != null ? 1f : zoom), ratio);
        return new MeteringRectangle[] {new MeteringRectangle(new Rect(at[0], at[1], at[2], at[3]), MeteringRectangle.METERING_WEIGHT_MAX)};
    }

    /** The part of the sensor in use at this zoom: left, top, width, height. */
    private int[] area(float zoom) {
        Rect active = traits.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
        if (active == null) return new int[] {0, 0, 1, 1};
        int[] cut = BubbleMedia.crop(active.width(), active.height(), zoom);
        return new int[] {cut[0], cut[1], cut[2] - cut[0], cut[3] - cut[1]};
    }

    private boolean focuses(int mode) { return CameraSettings.has(offered(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES), mode); }

    private boolean regions(CameraCharacteristics.Key<Integer> key) {
        Integer most = traits.get(key);
        return most != null && most > 0;
    }
}
