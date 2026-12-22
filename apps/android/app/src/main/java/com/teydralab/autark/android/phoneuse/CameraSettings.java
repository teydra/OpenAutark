// Owns: what the bubble's camera is set to and the rules behind it (Stanislaus, 20./22.12.2026: many settings like a normal
// camera): flash, photo or video, the self-timer, the photo's shape, its size, the grid, brightness, white balance, the
// lens's own HDR and night, the zoom's steps; where the picture lies in the preview, the square's cut and where a tap lies
// on the sensor. The last choice lasts as long as the service; brightness, white balance and the scene start anew with each
// opening, because they belong to the light of one place. The numbers of the tones and scenes are Camera2's own.
// Never: Android classes (host-tested by CameraSettingsTest), a setting this lens cannot do (Lens says what it can).
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

final class CameraSettings {
    /** A photo's shape: the sensor's own 4:3, 16:9 or square. A video is always 16:9. */
    static final int FOUR_THREE = 0, WIDE = 1, SQUARE = 2;
    /** White balance (CONTROL_AWB_MODE): by itself, daylight, cloudy, bulb, tube. */
    static final int TONE_AUTO = 1, TONE_BULB = 2, TONE_TUBE = 3, TONE_SUN = 5, TONE_CLOUD = 6;
    private static final int[] TONES = {TONE_AUTO, TONE_SUN, TONE_CLOUD, TONE_BULB, TONE_TUBE};
    /** The lens's own programs (CONTROL_SCENE_MODE). */
    static final int SCENE_OFF = 0, SCENE_NIGHT = 5, SCENE_HDR = 18;
    private static final int[] SCENES = {SCENE_OFF, SCENE_HDR, SCENE_NIGHT};
    private static final int[] TIMERS = {0, 3, 10};
    /** The longest side of a photo and of a video, usual and large. */
    static final int PHOTO_USUAL = 2048, PHOTO_LARGE = 4096, VIDEO_USUAL = 1280, VIDEO_LARGE = 1920;

    /** What this lens can; what it cannot is not offered. */
    static final class Lens {
        boolean flash, both;
        int lightMin, lightMax;
        int[] tones = {}, scenes = {};
        float zoomMin = 1f, zoomMax = 1f;
        /** The sizes as people read them ("3M", "12M", "HD", "FHD"); both the same: there is nothing to choose. */
        String usual = "", large = "";
    }

    String flash = BubbleMedia.FLASH_OFF;
    boolean video, grid, big;
    int timer, light, tone = TONE_AUTO, scene = SCENE_OFF;
    private int photoShape = FOUR_THREE;

    /** The camera opens again: what belonged to the light of the last place is gone. */
    void fresh() {
        video = false;
        light = 0;
        tone = TONE_AUTO;
        scene = SCENE_OFF;
    }

    /** Another lens: what it cannot do goes back to the camera's own choice. */
    void fit(Lens lens) {
        light = Math.max(lens.lightMin, Math.min(light, lens.lightMax));
        if (!has(lens.tones, tone)) tone = TONE_AUTO;
        if (!has(lens.scenes, scene)) scene = SCENE_OFF;
    }

    int shape() { return video ? WIDE : photoShape; }
    int longest() { return video ? (big ? VIDEO_LARGE : VIDEO_USUAL) : big ? PHOTO_LARGE : PHOTO_USUAL; }
    void nextShape() { photoShape = (photoShape + 1) % 3; }
    void nextTimer() { timer = next(TIMERS, TIMERS, timer); }
    void nextTone(Lens lens) { tone = next(TONES, lens.tones, tone); }
    void nextScene(Lens lens) { scene = next(SCENES, lens.scenes, scene); }

    /** The one after `now` in `order` that the lens offers; the first of the order is always there. */
    private static int next(int[] order, int[] offered, int now) {
        int at = 0;
        for (int i = 0; i < order.length; i++) if (order[i] == now) at = i;
        for (int step = 1; step < order.length; step++) {
            int candidate = order[(at + step) % order.length];
            if (candidate == order[0] || has(offered, candidate)) return candidate;
        }
        return order[0];
    }

    static boolean has(int[] offered, int one) {
        for (int each : offered) if (each == one) return true;
        return false;
    }

    // whether there is something to choose at all with this lens

    static boolean choosesTone(Lens lens) {
        for (int tone : TONES) if (tone != TONE_AUTO && has(lens.tones, tone)) return true;
        return false;
    }

    static boolean choosesScene(Lens lens) { return has(lens.scenes, SCENE_HDR) || has(lens.scenes, SCENE_NIGHT); }
    static boolean choosesSize(Lens lens) { return !lens.usual.equals(lens.large); }
    static boolean choosesLight(Lens lens) { return lens.lightMax > lens.lightMin; }

    static String shapeSays(int shape) { return shape == WIDE ? "16:9" : shape == SQUARE ? "1:1" : "4:3"; }

    /** A photo's size as cameras say it (megapixels), once it is at most `longest` long and cut to its shape. */
    static String photoSays(int width, int height, int longest, int shape) {
        float scale = Math.min(1f, longest / (float) Math.max(1, Math.max(width, height)));
        float w = width * scale, h = height * scale, side = Math.min(w, h);
        return Math.max(1, Math.round((shape == SQUARE ? side * side : w * h) / 1_000_000f)) + "M";
    }

    static String videoSays(int width, int height) {
        int lines = Math.min(width, height);
        return lines >= 1080 ? "FHD" : lines >= 720 ? "HD" : "SD";
    }

    // ------------------------------------------------------------------ the zoom's steps

    /** The steps offered: the lens's widest below 1, then 1, 2, 5 and 10 as far as it goes, at most four. */
    static float[] steps(float min, float max) {
        List<Float> steps = new ArrayList<>();
        if (min < 0.95f) steps.add(min);
        for (float step : new float[] {1f, 2f, 5f, 10f}) if (step >= min && step <= max + 0.01f && steps.size() < 4) steps.add(step);
        float[] out = new float[steps.size()];
        for (int i = 0; i < out.length; i++) out[i] = steps.get(i);
        return out;
    }

    /** The step the zoom stands at: the last one not above it. */
    static int stepAt(float[] steps, float zoom) {
        int at = 0;
        for (int i = 0; i < steps.length; i++) if (zoom >= steps[i] - 0.05f) at = i;
        return at;
    }

    /** "2×", "1.7×", ".6×". */
    static String zoomSays(float zoom) {
        float tenth = Math.round(zoom * 10) / 10f;
        String number = tenth == Math.round(tenth) ? String.valueOf(Math.round(tenth)) : String.format(Locale.ROOT, "%.1f", tenth);
        return (number.startsWith("0.") ? number.substring(1) : number) + "×";
    }

    // ------------------------------------------------------------------ the picture in the preview

    /** How long the picture's long side is against its short one. */
    static float ratio(int shape) { return shape == WIDE ? 16f / 9f : 4f / 3f; }

    /** Where the whole picture lies in the view (left, top, right, bottom): as large as fits, in the middle, nothing cut. */
    static float[] shown(int viewWidth, int viewHeight, int width, int height) {
        if (viewWidth <= 0 || viewHeight <= 0 || width <= 0 || height <= 0) return new float[] {0, 0, Math.max(0, viewWidth), Math.max(0, viewHeight)};
        float scale = Math.min(viewWidth / (float) width, viewHeight / (float) height);
        float w = width * scale, h = height * scale, left = (viewWidth - w) / 2f, top = (viewHeight - h) / 2f;
        return new float[] {left, top, left + w, top + h};
    }

    /** The part of `whole` a photo of this shape keeps: all of it, or the square in its middle. */
    static float[] kept(float[] whole, int shape) {
        if (shape != SQUARE) return whole;
        float w = whole[2] - whole[0], h = whole[3] - whole[1], side = Math.min(w, h);
        float left = whole[0] + (w - side) / 2f, top = whole[1] + (h - side) / 2f;
        return new float[] {left, top, left + side, top + side};
    }

    /**
     * A tap on the picture as a small square of the sensor (left, top, right, bottom): `u`, `v` from 0 to 1 over the whole
     * picture as shown, `turn` how far the sensor's picture is turned clockwise to stand so, `front` mirrored. `area` is
     * the part of the sensor in use (left, top, width, height), of which the stream takes the middle in its own `ratio`.
     */
    static int[] onSensor(float u, float v, int turn, boolean front, int[] area, float ratio) {
        float x = front ? 1f - u : u, a, b;
        switch (((turn % 360) + 360) % 360) {
            case 90: a = v; b = 1f - x; break;
            case 180: a = 1f - x; b = 1f - v; break;
            case 270: a = 1f - v; b = x; break;
            default: a = x; b = v;
        }
        float w = area[2], h = area[3];
        float usedW = Math.min(w, h * ratio), usedH = Math.min(h, w / ratio);
        float half = Math.min(w, h) * 0.06f;
        float cx = area[0] + (w - usedW) / 2f + a * usedW, cy = area[1] + (h - usedH) / 2f + b * usedH;
        cx = Math.max(area[0] + half, Math.min(cx, area[0] + w - half));
        cy = Math.max(area[1] + half, Math.min(cy, area[1] + h - half));
        return new int[] {Math.round(cx - half), Math.round(cy - half), Math.round(cx + half), Math.round(cy + half)};
    }
}
