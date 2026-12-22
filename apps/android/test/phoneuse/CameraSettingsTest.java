// What the bubble's camera is set to (CameraSettings): what each button does next, only what the lens can, and where the
// picture, the square and a tap lie. Numbers only, no camera.
package com.teydralab.autark.android.phoneuse;

import java.util.Arrays;

public final class CameraSettingsTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static void equal(Object expected, Object actual, String what) { check(expected.equals(actual), what + ": " + actual); }
    private static void equal(float[] expected, float[] actual, String what) { // to a hundredth of a pixel
        boolean same = expected.length == actual.length;
        for (int i = 0; same && i < expected.length; i++) same = Math.abs(expected[i] - actual[i]) < 0.01f;
        check(same, what + ": " + Arrays.toString(actual));
    }
    private static void equal(int[] expected, int[] actual, String what) { check(Arrays.equals(expected, actual), what + ": " + Arrays.toString(actual)); }

    public static void main(String[] args) {
        choices();
        lens();
        sizes();
        zoom();
        places();
        System.out.println("CameraSettings: " + assertions + " checks passed.");
    }

    private static void choices() {
        CameraSettings set = new CameraSettings();
        equal(CameraSettings.FOUR_THREE, set.shape(), "a photo starts with the whole sensor");
        set.nextShape();
        equal(CameraSettings.WIDE, set.shape(), "then 16:9");
        set.nextShape();
        equal(CameraSettings.SQUARE, set.shape(), "then the square");
        set.video = true;
        equal(CameraSettings.WIDE, set.shape(), "a video is always 16:9");
        set.video = false;
        equal(CameraSettings.SQUARE, set.shape(), "and the photo keeps its own shape");
        set.nextShape();
        equal(CameraSettings.FOUR_THREE, set.shape(), "round again");

        set.nextTimer();
        equal(3, set.timer, "3 seconds");
        set.nextTimer();
        equal(10, set.timer, "10 seconds");
        set.nextTimer();
        equal(0, set.timer, "no timer");

        equal(2048, set.longest(), "the usual photo");
        set.big = true;
        equal(4096, set.longest(), "a large photo");
        set.video = true;
        equal(1920, set.longest(), "a large video");
        set.big = false;
        equal(1280, set.longest(), "the usual video");

        set.big = set.grid = true;
        set.light = 2;
        set.tone = CameraSettings.TONE_SUN;
        set.scene = CameraSettings.SCENE_NIGHT;
        set.nextTimer();
        set.fresh();
        check(!set.video && set.light == 0 && set.tone == CameraSettings.TONE_AUTO && set.scene == CameraSettings.SCENE_OFF, "a new opening starts without the last place's light");
        check(set.big && set.grid && set.timer == 3, "but keeps the size, the grid and the timer");
    }

    private static void lens() {
        CameraSettings set = new CameraSettings();
        CameraSettings.Lens can = new CameraSettings.Lens();
        check(!CameraSettings.choosesTone(can) && !CameraSettings.choosesScene(can) && !CameraSettings.choosesLight(can) && !CameraSettings.choosesSize(can), "a lens without extras offers none");
        set.nextTone(can);
        set.nextScene(can);
        check(set.tone == CameraSettings.TONE_AUTO && set.scene == CameraSettings.SCENE_OFF, "and stays on its own choice");

        can.tones = new int[] {CameraSettings.TONE_AUTO, CameraSettings.TONE_BULB};
        can.scenes = new int[] {CameraSettings.SCENE_NIGHT};
        can.lightMin = -4;
        can.lightMax = 4;
        can.usual = "3M";
        can.large = "12M";
        check(CameraSettings.choosesTone(can) && CameraSettings.choosesScene(can) && CameraSettings.choosesLight(can) && CameraSettings.choosesSize(can), "what it can is offered");
        set.nextTone(can);
        equal(CameraSettings.TONE_BULB, set.tone, "daylight and cloudy are passed over: this lens has only the bulb");
        set.nextTone(can);
        equal(CameraSettings.TONE_AUTO, set.tone, "and back");
        set.nextScene(can);
        equal(CameraSettings.SCENE_NIGHT, set.scene, "no HDR here: night comes next");

        set.light = 9;
        CameraSettings.Lens front = new CameraSettings.Lens();
        front.lightMin = -2;
        front.lightMax = 2;
        set.fit(front);
        check(set.light == 2 && set.scene == CameraSettings.SCENE_OFF, "the other lens takes over only what it can");
    }

    private static void sizes() {
        equal("3M", CameraSettings.photoSays(4000, 3000, 2048, CameraSettings.FOUR_THREE), "the usual 4:3 photo");
        equal("12M", CameraSettings.photoSays(4000, 3000, 4096, CameraSettings.FOUR_THREE), "the large one is never blown up");
        equal("9M", CameraSettings.photoSays(4000, 3000, 4096, CameraSettings.SQUARE), "the square is what is kept of it");
        equal("FHD", CameraSettings.videoSays(1920, 1080), "1080 lines");
        equal("HD", CameraSettings.videoSays(1280, 720), "720 lines");
        equal("SD", CameraSettings.videoSays(640, 480), "less");
    }

    private static void zoom() {
        equal(new float[] {0.6f, 1f, 2f, 5f}, CameraSettings.steps(0.6f, 10f), "a wide lens: four steps at most");
        equal(new float[] {1f, 2f, 5f, 10f}, CameraSettings.steps(1f, 10f), "no wide lens: up to ten");
        equal(new float[] {1f}, CameraSettings.steps(1f, 1f), "no zoom at all");
        float[] steps = CameraSettings.steps(0.6f, 10f);
        equal(0, CameraSettings.stepAt(steps, 0.7f), "between .6 and 1");
        equal(1, CameraSettings.stepAt(steps, 1.7f), "between 1 and 2");
        equal(3, CameraSettings.stepAt(steps, 9f), "above the last");
        equal("2×", CameraSettings.zoomSays(2f), "a whole step");
        equal("1.7×", CameraSettings.zoomSays(1.68f), "in between");
        equal(".6×", CameraSettings.zoomSays(0.6f), "below one");
    }

    private static void places() {
        equal(new float[] {0, 100, 300, 500}, CameraSettings.shown(300, 600, 1080, 1440), "a tall view: bars above and below, nothing cut");
        equal(new float[] {75, 0, 525, 600}, CameraSettings.shown(600, 600, 1080, 1440), "a square view: bars at the sides");
        equal(new float[] {0, 0, 0, 600}, CameraSettings.shown(0, 600, 1080, 1440), "no size yet");
        float[] whole = {0, 100, 300, 500};
        equal(new float[] {0, 150, 300, 450}, CameraSettings.kept(whole, CameraSettings.SQUARE), "the square is the middle");
        check(CameraSettings.kept(whole, CameraSettings.WIDE) == whole, "any other shape keeps all of it");

        int[] area = {0, 0, 4000, 3000};
        equal(new int[] {1820, 1320, 2180, 1680}, CameraSettings.onSensor(0.5f, 0.5f, 90, false, area, 4f / 3f), "the middle is the middle");
        // upright phone, sensor lying (turn 90): the picture's top is the sensor's left, its right is the sensor's top
        int[] top = CameraSettings.onSensor(0.5f, 0f, 90, false, area, 4f / 3f);
        check(top[0] == 0 && top[1] == 1320, "the picture's top: " + Arrays.toString(top));
        int[] right = CameraSettings.onSensor(1f, 0.5f, 90, false, area, 4f / 3f);
        check(right[0] == 1820 && right[1] == 0, "the picture's right: " + Arrays.toString(right));
        int[] mirrored = CameraSettings.onSensor(1f, 0.5f, 90, true, area, 4f / 3f);
        check(mirrored[0] == 1820 && mirrored[3] == 3000, "the front lens shows a mirror: " + Arrays.toString(mirrored));
        int[] wide = CameraSettings.onSensor(1f, 0.5f, 90, false, area, 16f / 9f);
        check(wide[1] == 375 - 180, "a 16:9 stream uses the sensor's middle: " + Arrays.toString(wide));
    }
}
