// Owns: the rules of the bubble's own gallery, file list and camera (Stanislaus, 20.12.2026: "Büroklammer: Bilder aus der
// Zwischenablage und der Galerie als kleine Vorschau, kein Sprung in eine App"; "Kamera als Vorschau über der App, nie
// die Kamera-App, mehrere Fotos und Videos, Blitz, Linse wechseln, Zoom"): where the pictures come from (the phone's own
// list, Google's picker inside the panel, Android's question first, or its own sheet), their order and the words on them;
// which new picture counts as a screenshot for the open panel; which files are listed and the line under each; the
// flash's next setting; the zoom's bounds and the sensor's crop for a
// zoom on Androids without a zoom ratio; a video's name in the draft; how a photo is turned upright, which of the lens's
// sizes is taken and where the preview stands beside the panel (never over it while there is room). The camera's settings
// are CameraSettings.
// Pure, so a host test pins it. Never: Android classes.
package com.teydralab.autark.android.phoneuse;

final class BubbleMedia {
    private BubbleMedia() {}

    /** Whether a picture of the phone is a screenshot taken while the panel was open (BubbleShots): added and written from its
     *  opening to its closing (seconds) – an older one that only moves keeps its old written time – and lying in a folder
     *  named Screenshots ("Pictures/Screenshots/", Samsung's "DCIM/Screenshots/"; below Android 10 the whole file path). */
    static boolean screenshot(long added, long written, long opened, long closed, String path) {
        if (added < opened || added > closed || written < opened || path == null) return false;
        for (String part : path.split("/")) if (part.equalsIgnoreCase("Screenshots")) return true;
        return false;
    }

    /** The panel lists it itself; Google's picker stands inside the panel; Android asks once first; only Android's own sheet or picker. */
    static final String READ = "read", SYSTEM = "system", ASK = "ask", SHEET = "sheet";

    /**
     * Where the grid comes from. allFiles: "all files" access (website build, Android 11+); pictures, videos: allowed; chosen:
     * the person allowed some photos only (14+); embedded: Google's picker can stand in the panel, whole and without a
     * question; declared: the build may ask (the Play build may not: Google allows it only to apps that are about photos).
     */
    static String gallery(boolean allFiles, boolean pictures, boolean videos, boolean chosen, boolean embedded, boolean declared) {
        if (allFiles || (pictures && videos)) return READ;
        if (embedded) return SYSTEM;
        if (pictures || videos || chosen) return READ; // what the person allowed
        return declared ? ASK : SHEET;
    }

    /** The places 0..`size` of `taken` (ms), the newest first; the same moment keeps its order. */
    static int[] newestFirst(long[] taken, int size) {
        Integer[] order = new Integer[size];
        for (int i = 0; i < size; i++) order[i] = i;
        java.util.Arrays.sort(order, (a, b) -> Long.compare(taken[b], taken[a]));
        int[] places = new int[size];
        for (int i = 0; i < size; i++) places[i] = order[i];
        return places;
    }

    /** A video's length as every gallery writes it: 0:07, 12:03, 1:02:03; nothing for one that says none. */
    static String length(int ms) {
        if (ms <= 0) return "";
        int seconds = Math.max(1, Math.round(ms / 1000f)), minutes = seconds / 60;
        String end = String.format(java.util.Locale.ROOT, "%02d", seconds % 60);
        return minutes < 60 ? minutes + ":" + end : String.format(java.util.Locale.ROOT, "%d:%02d:%s", minutes / 60, minutes % 60, end);
    }

    /** Where a new month begins among `taken` (ms, the newest first): the places the fast scroll stops at. */
    static int[] months(long[] taken, java.time.ZoneId zone) {
        int[] starts = new int[taken.length];
        int found = 0;
        java.time.YearMonth last = null;
        for (int i = 0; i < taken.length; i++) {
            java.time.YearMonth month = java.time.YearMonth.from(java.time.Instant.ofEpochMilli(taken[i]).atZone(zone));
            if (month.equals(last)) continue;
            last = month;
            starts[found++] = i;
        }
        return java.util.Arrays.copyOf(starts, found);
    }

    /** The month a picture is from, at the fast scroll. */
    static String month(long at, java.time.ZoneId zone) {
        return java.time.format.DateTimeFormatter.ofPattern("MMM yyyy", java.util.Locale.ENGLISH).format(java.time.Instant.ofEpochMilli(at).atZone(zone));
    }

    /** Whether a file is one a person looks for: nothing hidden, no app's own backups and voice messages. */
    static boolean listed(String path, String name) {
        if (name == null || name.trim().isEmpty() || name.startsWith(".")) return false;
        for (String part : path.split("/")) {
            if (part.startsWith(".") || part.equals("Databases") || part.equals("Backups") || part.endsWith("Voice Notes")) return false;
        }
        return true;
    }

    /** The small line under a file: its folder, its size, its day. */
    static String fileLine(String path, long bytes, long at, long now, java.time.ZoneId zone) {
        String folder = "";
        for (String part : path.split("/")) if (!part.isEmpty()) folder = part;
        java.time.ZonedDateTime day = java.time.Instant.ofEpochMilli(at).atZone(zone), today = java.time.Instant.ofEpochMilli(now).atZone(zone);
        String when = day.toLocalDate().equals(today.toLocalDate()) ? "HH:mm" : day.getYear() == today.getYear() ? "d MMM" : "d MMM yyyy";
        return (folder.isEmpty() ? "" : folder + " · ") + size(bytes) + " · " + java.time.format.DateTimeFormatter.ofPattern(when, java.util.Locale.ENGLISH).format(day);
    }

    private static String size(long bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return bytes / 1024 + " KB";
        double mb = bytes / (1024d * 1024);
        return mb < 1024 ? String.format(java.util.Locale.ROOT, mb < 10 ? "%.1f MB" : "%.0f MB", mb) : String.format(java.util.Locale.ROOT, "%.1f GB", mb / 1024);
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
