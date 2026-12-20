// Owns: host checks of the bubble's own photo row and camera rules (Stanislaus, 20.12.2026: pictures chosen inside the
// bubble, a camera preview over the app, never the camera app): who may read the gallery, the flash's order, the zoom's
// bounds and crop, a video's name, the upright turn of a photo, the preview's fill, the lens size and the preview's
// place beside the panel. Pure, run for real; and the wiring that keeps the person in the app, pinned in the sources.
// Never: a device test.
package com.teydralab.autark.android.phoneuse;

import java.util.Arrays;

public final class BubbleMediaTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static void equal(Object expected, Object actual, String what) { check(expected.equals(actual), what + ": " + actual); }

    private static void equal(int[] expected, int[] actual, String what) { check(Arrays.equals(expected, actual), what + ": " + Arrays.toString(actual)); }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    public static void main(String[] args) throws Exception {
        gallery();
        flashAndZoom();
        names();
        turns();
        preview();
        wiring();
        System.out.println("BubbleMediaTest: " + assertions + " checks passed.");
    }

    private static void gallery() {
        equal(BubbleMedia.READ, BubbleMedia.galleryAccess(30, true, false, false, false, false), "all files reads (website build, 11+)");
        equal(BubbleMedia.READ, BubbleMedia.galleryAccess(33, false, true, false, false, true), "13: the images permission reads");
        equal(BubbleMedia.READ, BubbleMedia.galleryAccess(34, false, false, true, false, true), "14: the person's chosen photos read");
        equal(BubbleMedia.ASK, BubbleMedia.galleryAccess(33, false, false, true, false, true), "13 has no chosen-photos access");
        equal(BubbleMedia.READ, BubbleMedia.galleryAccess(29, false, false, false, true, true), "up to 12: storage reads");
        equal(BubbleMedia.ASK, BubbleMedia.galleryAccess(29, true, false, false, false, true), "all files counts from 11 on");
        equal(BubbleMedia.ASK, BubbleMedia.galleryAccess(35, false, false, false, false, true), "declared, not granted: asks once");
        equal(BubbleMedia.NONE, BubbleMedia.galleryAccess(35, false, false, false, false, false), "the Play build shows no gallery");
        equal(BubbleMedia.NONE, BubbleMedia.galleryAccess(33, false, false, false, true, false), "storage counts only up to 12");
    }

    private static void flashAndZoom() {
        equal(BubbleMedia.FLASH_AUTO, BubbleMedia.nextFlash(BubbleMedia.FLASH_OFF), "off, then auto");
        equal(BubbleMedia.FLASH_ON, BubbleMedia.nextFlash(BubbleMedia.FLASH_AUTO), "auto, then on");
        equal(BubbleMedia.FLASH_OFF, BubbleMedia.nextFlash(BubbleMedia.FLASH_ON), "on, then off");
        equal(BubbleMedia.FLASH_OFF, BubbleMedia.nextFlash(null), "unknown starts off");
        check(BubbleMedia.zoom(3f, 1f, 8f) == 3f, "a zoom inside the lens stays");
        check(BubbleMedia.zoom(12f, 1f, 8f) == 8f && BubbleMedia.zoom(0.2f, 0.6f, 8f) == 0.6f, "the lens's bounds hold");
        check(BubbleMedia.zoom(Float.NaN, 0.6f, 8f) == 0.6f, "no number: the widest");
        check(BubbleMedia.zoom(2f, 0f, 0f) == 1f, "without a zoom ratio: 1");
        check(BubbleMedia.pinch(2f, 1.5f, 1f, 8f) == 3f && BubbleMedia.pinch(2f, 0f, 1f, 8f) == 2f, "a pinch multiplies, a broken scale keeps");
        check(BubbleMedia.pinch(6f, 2f, 1f, 8f) == 8f, "a pinch stops at the lens");
        equal(new int[] {0, 0, 4000, 3000}, BubbleMedia.crop(4000, 3000, 1f), "no zoom: the whole sensor");
        equal(new int[] {1000, 750, 3000, 2250}, BubbleMedia.crop(4000, 3000, 2f), "2x: the middle half");
        equal(new int[] {0, 0, 4000, 3000}, BubbleMedia.crop(4000, 3000, 0.5f), "never wider than the sensor");
    }

    private static void names() {
        equal("Video taken with the phone camera.mp4", BubbleMedia.videoName(1), "the first video");
        equal("Video taken with the phone camera (2).mp4", BubbleMedia.videoName(2), "the second counts");
        check(BubbleMedia.videoName(0).equals(BubbleMedia.videoName(1)), "no number below the second");
        check(BubbleMedia.VIDEO_LONGEST_MS == 180_000, "a video runs at most three minutes");
    }

    private static void turns() {
        equal(90, BubbleMedia.jpegTurn(0, 0, 90, false), "back lens, held upright");
        equal(0, BubbleMedia.jpegTurn(-1, 90, 90, false), "back lens, the screen turned left, the phone's turn unknown");
        equal(180, BubbleMedia.jpegTurn(90, 0, 90, false), "back lens, held turned right");
        equal(90, BubbleMedia.jpegTurn(30, 0, 90, false), "a slight tilt counts as upright");
        equal(270, BubbleMedia.jpegTurn(0, 0, 270, true), "front lens, upright");
        equal(0, BubbleMedia.jpegTurn(-1, 90, 270, true), "front lens, the screen turned left");
        equal(180, BubbleMedia.jpegTurn(90, 0, 270, true), "front lens turns the other way");
        equal(90, BubbleMedia.jpegTurn(350, 0, 90, false), "almost a full turn is upright");
    }

    private static void preview() {
        float[] wide = BubbleMedia.fill(1000, 1000, 1000, 500);
        check(wide[0] == 2f && wide[1] == 1f, "a wide picture in a square view is cut at the sides: " + Arrays.toString(wide));
        float[] tall = BubbleMedia.fill(1000, 500, 500, 1000);
        check(tall[0] == 1f && tall[1] == 4f, "a tall picture in a wide view is cut at the top and bottom: " + Arrays.toString(tall));
        float[] same = BubbleMedia.fill(600, 800, 300, 400);
        check(same[0] == 1f && same[1] == 1f, "the same shape fills as it is");
        float[] none = BubbleMedia.fill(0, 800, 300, 400);
        check(none[0] == 1f && none[1] == 1f, "no size yet: unscaled");

        int[] w = {4000, 1920, 1280, 640, 1440};
        int[] h = {3000, 1080, 720, 480, 1080};
        equal(1, BubbleMedia.size(w, h, 1920), "the largest 16:9 within the bound");
        equal(1, BubbleMedia.size(new int[] {4000, 1440, 640}, new int[] {3000, 1080, 480}, 1920), "no 16:9: the largest within");
        equal(1, BubbleMedia.size(new int[] {4000, 3000}, new int[] {3000, 2000}, 1920), "nothing within: the smallest");
        equal(-1, BubbleMedia.size(new int[0], new int[0], 1920), "no sizes");
        equal(0, BubbleMedia.size(new int[] {1080, 0}, new int[] {1920, 1080}, 1920), "upright 16:9 counts, a broken size not");

        // the panel low on the screen: the preview stands above it, as wide as the panel, at most 4:3 upright
        equal(new int[] {40, 76, 900, 1200},BubbleMedia.beside(40, 1300, 900, 700, 1080, 2340, 24, 300), "above a low panel");
        // the panel high on the screen: below it
        equal(new int[] {40, 724, 900, 1200}, BubbleMedia.beside(40, 100, 900, 600, 1080, 2340, 24, 300), "below a high panel");
        // a short space is filled, never more
        int[] tight = BubbleMedia.beside(40, 600, 900, 1300, 1080, 2340, 24, 300);
        check(tight[1] + tight[3] <= 600 - 24 && tight[1] >= 0 && tight[3] < 1200, "a short room above is filled, not passed: " + Arrays.toString(tight));
        // no room anywhere: at the top over the see-through panel
        equal(new int[] {24, 24, 1032, 1170}, BubbleMedia.beside(0, 200, 1080, 2000, 1080, 2340, 24, 300), "no room: the top, over the panel");
        int[] edge = BubbleMedia.beside(900, 1300, 900, 700, 1080, 2340, 24, 300);
        check(edge[0] + edge[2] <= 1080 - 24 && edge[0] >= 24, "never over the screen's edge: " + Arrays.toString(edge));
    }

    private static void wiring() throws java.io.IOException {
        String base = "app/src/main/java/com/teydralab/autark/android/phoneuse/";
        String camera = source(base + "BubbleCamera.java");
        String pick = source(base + "BubblePick.java");
        String button = source(base + "TodoButton.java");
        check(!camera.contains("ACTION_IMAGE_CAPTURE") && !pick.contains("ACTION_IMAGE_CAPTURE") && !button.contains("ACTION_IMAGE_CAPTURE"), "never the camera app");
        check(camera.contains("CameraDevice") && camera.contains("MediaRecorder"), "photos and videos come from the bubble's own camera");
        check(button.contains("camera != null ? PANEL_UNDER_CAMERA : 1f") && button.contains("PANEL_UNDER_CAMERA = 0.6f")
                && button.contains("panel.animate().alpha(panelRest())") && button.contains("shownPanel.setAlpha(alpha == 0f ? 0f : panelRest())"),
                "the panel stays, see-through, while the preview shows – also after a screenshot gave its alpha back");
        check(button.contains("|| camera != null;") && button.contains("if (off) { holdCut(); closeCamera(); }"),
                "the screen stays on while the preview shows, and a locked phone closes the camera");
        check(button.contains("if (busy) { cameraLater.add(got); cameraLaterEpoch = epoch; return; }") && button.contains("if (camera != null || busy) return;"),
                "a shot taken while Send reads the draft joins afterwards, not lost and not into the sent post");
        check(button.contains("BubblePick.micToAsk(service)") && pick.contains("MIC_ASKED"),
                "the microphone is asked once for a video's sound, also when the camera was allowed before");
        check(camera.contains("if (rolling) stopVideo(true); return;") && camera.contains("|| opening ||") && camera.contains("main.postDelayed(photoLate, PHOTO_LATE_MS)"),
                "the shutter waits for a running video, a lens switch waits for the lens, a lost photo frees the shutter");
        check(button.contains("if (camera != null) { camera.press(); return; }"), "the mark is the shutter while the camera is open");
        check(button.contains("if (camera != null && camera.covers(x, y)) return true;"), "a touch on the preview is the camera's, not a tap beside");
    }
}
