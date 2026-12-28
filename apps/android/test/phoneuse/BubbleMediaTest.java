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

    /** Only a screenshot taken while the panel was open joins the draft (BubbleShots). */
    private static void screenshots() {
        equal(true, BubbleMedia.screenshot(105, 105, 100, Long.MAX_VALUE, "Pictures/Screenshots/"), "new, while open");
        equal(true, BubbleMedia.screenshot(105, 105, 100, 105, "DCIM/Screenshots/"), "Samsung's folder, saved as the panel closed");
        equal(true, BubbleMedia.screenshot(101, 101, 100, 200, "/storage/emulated/0/Pictures/screenshots/Screenshot_1.png"), "a whole path, below Android 10");
        equal(false, BubbleMedia.screenshot(99, 99, 100, Long.MAX_VALUE, "Pictures/Screenshots/"), "older than the opening");
        equal(false, BubbleMedia.screenshot(110, 110, 100, 105, "Pictures/Screenshots/"), "taken after it closed");
        equal(false, BubbleMedia.screenshot(105, 40, 100, Long.MAX_VALUE, "Pictures/Screenshots/"), "an old one that only moved there");
        equal(false, BubbleMedia.screenshot(105, 105, 100, Long.MAX_VALUE, "DCIM/Camera/"), "a photo");
        equal(false, BubbleMedia.screenshot(105, 105, 100, Long.MAX_VALUE, "Pictures/Screenshots of others/"), "another folder");
        equal(false, BubbleMedia.screenshot(105, 105, 100, Long.MAX_VALUE, null), "no path");
    }

    public static void main(String[] args) throws Exception {
        screenshots();
        gallery();
        flashAndZoom();
        names();
        turns();
        preview();
        wiring();
        System.out.println("BubbleMediaTest: " + assertions + " checks passed.");
    }

    private static void gallery() {
        equal(BubbleMedia.READ, BubbleMedia.gallery(true, false, false, false, true, true), "all files lists everything itself (website build, 11+)");
        equal(BubbleMedia.READ, BubbleMedia.gallery(false, true, true, false, true, true), "pictures and videos allowed: everything too");
        equal(BubbleMedia.SYSTEM, BubbleMedia.gallery(false, false, false, false, true, false), "the Play build: Google's picker in the panel, every picture, no question");
        equal(BubbleMedia.SYSTEM, BubbleMedia.gallery(false, true, false, true, true, true), "it shows all of them, not only the part the person allowed");
        equal(BubbleMedia.READ, BubbleMedia.gallery(false, false, false, true, false, true), "without it: the photos the person chose");
        equal(BubbleMedia.READ, BubbleMedia.gallery(false, true, false, false, false, true), "without it: the pictures, though no videos");
        equal(BubbleMedia.ASK, BubbleMedia.gallery(false, false, false, false, false, true), "nothing allowed yet: asks once");
        equal(BubbleMedia.SHEET, BubbleMedia.gallery(false, false, false, false, false, false), "an older phone with the Play build: Android's own sheet");
        order();
        files();
    }

    /** Stanislaus, 22.12.2026: older pictures and videos too, not the last few. */
    private static void order() {
        java.time.ZoneId utc = java.time.ZoneId.of("UTC");
        long dec = java.time.Instant.parse("2026-12-20T10:00:00Z").toEpochMilli(), nov = java.time.Instant.parse("2026-11-02T10:00:00Z").toEpochMilli(),
                old = java.time.Instant.parse("2019-11-02T10:00:00Z").toEpochMilli();
        equal(new int[] {2, 0, 3, 1}, BubbleMedia.newestFirst(new long[] {nov, old, dec, nov, 99}, 4), "the newest first, the same moment in its order, no empty place");
        equal(new int[] {0, 2, 4}, BubbleMedia.months(new long[] {dec, dec - 1, nov, nov - 1, old}, utc), "each month once, the same month of another year apart");
        equal(new int[0], BubbleMedia.months(new long[0], utc), "no pictures, no months");
        equal("Nov 2019", BubbleMedia.month(old, utc), "the month at the fast scroll");
        equal("0:07", BubbleMedia.length(7_000), "a short video");
        equal("0:01", BubbleMedia.length(300), "never 0:00");
        equal("12:03", BubbleMedia.length(723_400), "minutes");
        equal("1:02:03", BubbleMedia.length(3_723_000), "an hour");
        equal("", BubbleMedia.length(0), "no length known");
    }

    private static void files() {
        java.time.ZoneId utc = java.time.ZoneId.of("UTC");
        long now = java.time.Instant.parse("2026-12-22T15:00:00Z").toEpochMilli();
        check(BubbleMedia.listed("Download/", "Invoice.pdf") && BubbleMedia.listed("Documents/Bills/", "a.txt"), "what a person put there");
        check(!BubbleMedia.listed("Download/", ".nomedia") && !BubbleMedia.listed("Download/", " ") && !BubbleMedia.listed("Download/", null) && !BubbleMedia.listed("Pictures/.thumbnails/", "1.jpg"), "nothing hidden");
        check(!BubbleMedia.listed("WhatsApp/Databases/", "msgstore.db") && !BubbleMedia.listed("WhatsApp/Media/WhatsApp Voice Notes/", "a.opus"), "no app's own backups");
        equal("Download · 1.5 MB · 14:00", BubbleMedia.fileLine("Download/", 1536 * 1024, now - 3_600_000, now, utc), "today: the time");
        equal("Bills · 12 KB · 1 Dec", BubbleMedia.fileLine("Documents/Bills/", 12 * 1024, java.time.Instant.parse("2026-12-01T10:00:00Z").toEpochMilli(), now, utc), "this year: the day");
        equal("20 B · 1 Dec 2024", BubbleMedia.fileLine("", 20, java.time.Instant.parse("2024-12-01T10:00:00Z").toEpochMilli(), now, utc), "older: with its year");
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
        float wide = 16f / 9f, tall = 4f / 3f;
        int[] w = {4000, 1920, 1280, 640, 1440};
        int[] h = {3000, 1080, 720, 480, 1080};
        equal(1, BubbleMedia.size(w, h, 1920, wide), "the largest 16:9 within the bound");
        equal(4, BubbleMedia.size(w, h, 1920, tall), "the largest 4:3 within the bound, though a 16:9 is larger");
        equal(1, BubbleMedia.size(new int[] {4000, 1440, 640}, new int[] {3000, 1080, 480}, 1920, wide), "no 16:9: the largest within");
        equal(1, BubbleMedia.size(new int[] {4000, 3000}, new int[] {3000, 2000}, 1920, wide), "nothing within: the smallest");
        equal(-1, BubbleMedia.size(new int[0], new int[0], 1920, wide), "no sizes");
        equal(0, BubbleMedia.size(new int[] {1080, 0}, new int[] {1920, 1080}, 1920, wide), "upright 16:9 counts, a broken size not");

        // the panel low on the screen: the preview stands above it, as wide as the panel and as tall as the whole picture
        equal(new int[] {40, 76, 900, 1200}, BubbleMedia.beside(40, 1300, 900, 700, 1080, 0, 2340, 24, 300, 300, tall), "above a low panel");
        equal(new int[] {40, 24, 900, 1252}, BubbleMedia.beside(40, 1300, 900, 700, 1080, 0, 2340, 24, 300, 300, wide), "a longer picture takes the room there is");
        // the panel high on the screen: below it
        equal(new int[] {40, 724, 900, 1200}, BubbleMedia.beside(40, 100, 900, 600, 1080, 0, 2340, 24, 300, 300, tall), "below a high panel");
        // the status bar and the navigation bar stay free
        equal(new int[] {40, 90, 900, 486}, BubbleMedia.beside(40, 600, 900, 1300, 1080, 90, 2340, 24, 300, 300, tall), "a short room above is filled up to the status bar, not passed");
        int[] over = BubbleMedia.beside(40, 100, 900, 1000, 1080, 90, 2200, 24, 300, 300, tall);
        check(over[1] == 1124 && over[1] + over[3] <= 2200 - 24, "below, it ends above the navigation bar: " + Arrays.toString(over));
        // a wide screen: beside the panel, and level with its foot
        equal(new int[] {24, 24, 1352, 1014}, BubbleMedia.beside(1400, 100, 900, 900, 2340, 0, 1080, 24, 300, 300, 1 / tall), "left of a panel on the right");
        int[] right = BubbleMedia.beside(40, 100, 900, 900, 2340, 0, 1080, 24, 300, 300, 1 / tall);
        check(right[0] == 964 && right[0] + right[2] <= 2340 - 24, "right of a panel on the left: " + Arrays.toString(right));
        // no room anywhere: at the top over the see-through panel
        equal(new int[] {24, 24, 1032, 1170}, BubbleMedia.beside(0, 200, 1080, 2000, 1080, 0, 2340, 24, 300, 300, tall), "no room: the top, over the panel");
        int[] edge = BubbleMedia.beside(900, 1300, 900, 700, 1080, 0, 2340, 24, 300, 300, tall);
        check(edge[0] + edge[2] <= 1080 - 24 && edge[0] >= 24, "never over the screen's edge: " + Arrays.toString(edge));
    }

    private static void wiring() throws java.io.IOException {
        String base = "app/src/main/java/com/teydralab/autark/android/phoneuse/";
        String camera = source(base + "BubbleCamera.java");
        String pick = source(base + "BubblePick.java");
        String button = source(base + "TodoButton.java");
        String shots = source(base + "BubbleShots.java");
        String phoneShot = button.substring(button.indexOf("private boolean phoneShot("), button.indexOf("private void phoneShotDenied()"));
        check(phoneShot.contains("clearShotHint();") && phoneShot.indexOf("clearShotHint();") < phoneShot.indexOf("joinTaken(got, target)")
                && button.contains("if (line != null && SHOT_HINT.contentEquals(line.getText())) say(\"\");")
                && button.contains("say(SHOT_HINT);") && button.contains("shots.leave();\n            clearShotHint();"), "when a phone screenshot comes through, only its stale permission hint goes away");
        check(shots.contains("if (System.currentTimeMillis() < wasUntil) read(wasOpened, wasClosed, was, false);") && shots.contains("wasUntil = lateUntil;")
                && shots.contains("lateUntil = System.currentTimeMillis() + LATE_MS;"), "a panel opened again soon still gets the screenshot of the time before");
        check(!camera.contains("ACTION_IMAGE_CAPTURE") && !pick.contains("ACTION_IMAGE_CAPTURE") && !button.contains("ACTION_IMAGE_CAPTURE"), "never the camera app");
        check(camera.contains("CameraDevice") && camera.contains("MediaRecorder"), "photos and videos come from the bubble's own camera");
        check(button.contains("camera != null ? PANEL_UNDER_CAMERA : 1f") && button.contains("PANEL_UNDER_CAMERA = 0.6f")
                && button.contains("panel.animate().alpha(panelRest())") && button.contains("shownPanel.setAlpha(alpha == 0f ? 0f : panelRest())"),
                "the panel stays, see-through, while the preview shows – also after a screenshot gave its alpha back");
        check(button.contains("|| camera != null || moon != null && moon.listens();") && button.contains("if (off) { holdCut(); closeCamera(); }"),
                "the screen stays on while the preview shows, and a locked phone closes the camera");
        check(button.contains("if (busy) { cameraLater.add(got); cameraLaterEpoch = epoch; return; }") && button.contains("if (camera != null || busy) return;"),
                "a shot taken while Send reads the draft joins afterwards, not lost and not into the sent post");
        check(button.contains("BubblePick.micToAsk(service)") && pick.contains("MIC_ASKED"),
                "the microphone is asked once for a video's sound, also when the camera was allowed before");
        check(camera.contains("if (rolling) stopVideo(true); return;") && camera.contains("|| opening ||") && camera.contains("main.postDelayed(photoLate, PHOTO_LATE_MS)"),
                "the shutter waits for a running video, a lens switch waits for the lens, a lost photo frees the shutter");
        // Stanislaus, 22.12.2026: the camera button is the shutter, the x beside it closes, the mark folds as always
        check(button.contains("shutter = icon(R.id.autark_action_photo, R.drawable.ic_todo_camera, \"Take a photo\", this::cameraTapped);")
                && button.contains("if (camera != null) { camera.press(); return; }"), "the camera button is the shutter while the camera is open");
        check(button.contains("if (camera != null) { cameraOff(); return; } // its x now") && button.contains("attach.setId(R.id.autark_action_close_camera);")
                && button.contains("attach.setId(R.id.autark_action_attach);"), "attach beside it is the x meanwhile, and attach again after it");
        check(button.contains("@Override public void moved() { if (camera != null) camera.move(cameraSpot(camera)); }"),
                "another shape finds its own place beside the panel");
        check(button.contains("for (View part : new View[] { quick, pick })") && button.contains("aside.add(part);") && button.contains("stepAside();"),
                "what stands open above the head makes room for the picture");
        check(button.contains("if (camera != null && camera.covers(x, y)) return true;"), "a touch on the preview is the camera's, not a tap beside");
    }
}
