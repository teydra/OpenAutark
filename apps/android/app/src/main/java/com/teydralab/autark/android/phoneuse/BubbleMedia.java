// Owns: the rules of the bubble's own photo row and camera (Stanislaus, 20.12.2026: "Büroklammer: Bilder aus der
// Zwischenablage und der Galerie als kleine Vorschau, kein Sprung in eine App"; "Kamera als Vorschau über der App, nie
// die Kamera-App, mehrere Fotos und Videos, Blitz, Linse wechseln, Zoom"): whether the gallery row may read the phone's
// pictures, may ask Android first or stays away; the flash's next setting; the zoom's bounds and the sensor's crop for a
// zoom on Androids without a zoom ratio; a video's name in the draft; how a photo is turned upright, which of the lens's
// sizes is taken and where the preview stands beside the panel (never over it while there is room). The camera's settings
// are CameraSettings.
// Pure, so a host test pins it. Never: Android classes.
package com.teydralab.autark.android.phoneuse;

final class BubbleMedia {
    private BubbleMedia() {}

    /** The gallery row may read the pictures now, may ask Android once (its tile), or shows no gallery at all. */
    static final String READ = "read", ASK = "ask", NONE = "none";

    /**
     * sdk: Android's API level; allFiles: "all files" access (website build, Android 11+); images: READ_MEDIA_IMAGES
     * granted (13+); selected: READ_MEDIA_VISUAL_USER_SELECTED granted (14+, the person picked some photos); legacy:
     * READ_EXTERNAL_STORAGE granted (up to 12); declared: the build asks for the permission that fits this Android
     * (the Play build declares none – there only Android's picker reads a photo).
     */
    static String galleryAccess(int sdk, boolean allFiles, boolean images, boolean selected, boolean legacy, boolean declared) {
        if (sdk >= 30 && allFiles) return READ;
        if (sdk >= 33 ? images || (sdk >= 34 && selected) : legacy) return READ;
        return declared ? ASK : NONE;
    }

    /** The flash's settings in their tap order; a video lights with the torch while "on". */
    static final String FLASH_OFF = "off", FLASH_AUTO = "auto", FLASH_ON = "on";

    static String nextFlash(String now) {
        if (FLASH_OFF.equals(now)) return FLASH_AUTO;
        if (FLASH_AUTO.equals(now)) return FLASH_ON;
        return FLASH_OFF;
    }

    /** A zoom inside what the lens can (min 1 without a zoom ratio); a pinch multiplies it by `scale`. */
    static float zoom(float wanted, float min, float max) {
        float low = min > 0 ? min : 1f, high = Math.max(low, max);
        if (Float.isNaN(wanted)) return low;
        return Math.max(low, Math.min(high, wanted));
    }

    static float pinch(float now, float scale, float min, float max) {
        return zoom(now * (scale > 0 ? scale : 1f), min, max);
    }

    /** The sensor's middle 1/zoom as left, top, right, bottom (SCALER_CROP_REGION, Android 8 to 10). */
    static int[] crop(int width, int height, float zoom) {
        float z = Math.max(1f, zoom);
        int w = Math.max(1, Math.round(width / z)), h = Math.max(1, Math.round(height / z));
        int left = (width - w) / 2, top = (height - h) / 2;
        return new int[] { left, top, left + w, top + h };
    }

    /** A video's name for the agent, like the photos' (BubbleChat.photoName): the sentence, a number from the second on. */
    static final String VIDEO = "Video taken with the phone camera";

    static String videoName(int index) { return index <= 1 ? VIDEO + ".mp4" : VIDEO + " (" + index + ").mp4"; }

    /** The longest a video from the bubble runs; at the limit it ends and is attached. */
    static final long VIDEO_LONGEST_MS = 3 * 60_000;

    /**
     * How far a photo or video is turned to stand upright (JPEG_ORIENTATION, MediaRecorder's hint): `device` is the
     * phone's own turn in degrees (OrientationEventListener, clockwise; -1 unknown – then the screen's `display` turn
     * counts), `sensor` the lens's mounting (SENSOR_ORIENTATION); the front lens turns the other way (Android's formula).
     */
    static int jpegTurn(int device, int display, int sensor, boolean front) {
        int held = device < 0 ? (360 - ((display % 360) + 360) % 360) % 360 : ((device + 45) / 90 * 90) % 360;
        return front ? (sensor - held + 360) % 360 : (sensor + held) % 360;
    }

    /**
     * Of the lens's sizes (`widths[i]` x `heights[i]`) the largest in this shape (`ratio`, long side by short side) whose
     * longest side is at most `longest`; else the largest at most `longest`; else the smallest. -1 without sizes.
     */
    static int size(int[] widths, int[] heights, int longest, float ratio) {
        int fitting = -1, any = -1, small = -1;
        for (int i = 0; i < widths.length && i < heights.length; i++) {
            int w = widths[i], h = heights[i], area = w * h, side = Math.max(w, h);
            if (w <= 0 || h <= 0) continue;
            if (small < 0 || area < widths[small] * heights[small]) small = i;
            if (side > longest) continue;
            if (any < 0 || area > widths[any] * heights[any]) any = i;
            boolean shaped = Math.abs(side / (float) Math.min(w, h) - ratio) < 0.03f;
            if (shaped && (fitting < 0 || area > widths[fitting] * heights[fitting])) fitting = i;
        }
        return fitting >= 0 ? fitting : any >= 0 ? any : small;
    }

    /**
     * Where the camera's preview stands (screen px, left, top, width, height): above or below the panel and as wide, or
     * left or right of it (a wide screen) – where the whole picture (`tall`: its height by its width) shows largest –,
     * between `top` and `bottom` (the status bar's and the navigation bar's edge), never over the panel while the least
     * preview fits somewhere. With no such room it stands at the top over the see-through panel.
     */
    static int[] beside(int panelX, int panelY, int panelWidth, int panelHeight, int screenWidth, int top, int bottom,
            int margin, int leastWidth, int leastHeight, float tall) {
        int first = Math.max(top, margin), last = bottom - margin, panelRight = panelX + panelWidth, panelBottom = panelY + panelHeight;
        int width = Math.max(1, Math.min(Math.max(panelWidth, leastWidth), screenWidth - 2 * margin));
        int x = Math.max(margin, Math.min(panelX, screenWidth - margin - width));
        int[] wide = { width, width, panelX - 2 * margin, screenWidth - panelRight - 2 * margin }; // above, below, left, right
        int[] high = { panelY - margin - first, last - panelBottom - margin, last - first, last - first };
        int best = -1;
        float most = 0;
        for (int i = 0; i < 4; i++) {
            if (wide[i] < Math.min(leastWidth, width) || high[i] < leastHeight) continue;
            float shown = Math.min(wide[i], high[i] / tall);
            if (shown > most) { most = shown; best = i; }
        }
        if (best < 0) return new int[] { x, first, width, Math.max(1, Math.min(Math.round(width * tall), (bottom - top) / 2)) };
        if (best > 1) width = Math.max(leastWidth, Math.min(wide[best], Math.round(high[best] / tall)));
        int height = Math.max(leastHeight, Math.min(high[best], Math.round(width * tall)));
        if (best == 0) return new int[] { x, panelY - margin - height, width, height };
        if (best == 1) return new int[] { x, panelBottom + margin, width, height };
        int y = Math.max(first, Math.min(panelBottom, last) - height);
        return new int[] { best == 2 ? panelX - margin - width : panelRight + margin, y, width, height };
    }
}
