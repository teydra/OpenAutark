// Owns: host checks of CoverTouch and its wiring – a real finger on the black cover is somebody's at any moment, the AI's own
// touches are not, the cover stays closed around the few pixels where a gesture begins, and the step then says why it ended.
// Never: a device test (the emulator proof).
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

public final class CoverTouchTest {
    private static final int MOVE = 2, UP = 1;
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String read(Path file) throws Exception {
        return new String(Files.readAllBytes(file), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    public static void main(String[] args) throws Exception {
        for (int device : new int[] { 1, 7 }) for (boolean passing : new boolean[] { false, true }) {
            check(CoverTouch.whose(CoverTouch.DOWN, device, passing) == CoverTouch.Whose.FINGER, "a finger on the cover, a step running: " + passing);
            check(CoverTouch.whose(CoverTouch.POINTER_DOWN, device, passing) == CoverTouch.Whose.FINGER, "a second finger, a step running: " + passing);
            check(CoverTouch.whose(CoverTouch.OUTSIDE, device, passing) == CoverTouch.Whose.FINGER, "a finger that Android sent below, a step running: " + passing);
        }
        for (int device : new int[] { -1, 0 }) {
            check(CoverTouch.whose(CoverTouch.DOWN, device, true) == CoverTouch.Whose.MINE, "the gesture's own touch that met the cover");
            check(CoverTouch.whose(CoverTouch.DOWN, device, false) == CoverTouch.Whose.FINGER, "between the steps nothing touches the cover for the AI");
            check(CoverTouch.whose(CoverTouch.OUTSIDE, device, true) == CoverTouch.Whose.NOBODY, "the gesture arrived below");
            check(CoverTouch.whose(CoverTouch.OUTSIDE, device, false) == CoverTouch.Whose.NOBODY, "its last touch, told a moment later");
        }
        for (int action : new int[] { MOVE, UP }) check(CoverTouch.whose(action, 7, true) == CoverTouch.Whose.NOBODY, "only a finger that comes down counts");

        int[] spot = CoverTouch.opening(540.6f, 1200.2f);
        check(spot[0] <= 540 && spot[2] > 541 && spot[1] <= 1200 && spot[3] > 1201, "the stroke's first point lies in the opening, rounded down or up");
        check(spot[2] - spot[0] == 5 && spot[3] - spot[1] == 5, "the opening is a few pixels, less than any finger");
        spot = CoverTouch.opening(0, 0);
        check(spot[0] < 0 && spot[2] > 0, "at the glass's edge too");

        Path base = Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/phoneuse");
        String cover = read(base.resolve("DarkCover.java")), service = read(base.resolve("UseService.java"));
        check(cover.contains("FLAG_WATCH_OUTSIDE_TOUCH"), "Android tells the cover of a finger that went below");
        check(!cover.contains("getX(") && !cover.contains("getY(") && !cover.contains("getRaw"), "the cover never asks where a finger was");
        check(!(cover + service).contains("setMotionEventSources"), "no motion sources: Android would keep the AI's own gestures from the app as well");
        check(service.contains("cover.passThrough(true, new float[] { stroke.points[0], stroke.points[1] })"), "the agent's own tap or swipe names where it begins");
        int replay = service.indexOf("private void replay("), after = service.indexOf("private static void passThrough(", replay);
        check(replay > 0 && after > replay, "the replay of a stored input is found");
        String stored = service.substring(replay, after);
        check(stored.contains("passThrough(shown, button, cover, true, null);") && !stored.contains("starts") && !stored.contains("cover.passThrough("),
                "a stored input names no place: Android shows a window's openings to ADB");
        int landed = service.indexOf("cover.landed();");
        check(landed > 0 && service.indexOf("if (covered && cover.fingered()) return Went.TOUCHED;") > landed
                && service.indexOf("return Went.TOUCHED;") < service.indexOf("return Went.THROUGH;"), "a finger is asked for before the step counts as done");
        check(service.contains("new UseError(\"conflict\", TOUCHED)") && service.contains("new UseError(\"unavailable\", TOUCHED)"), "a tap, a swipe and a replay say so");

        System.out.println("CoverTouchTest: " + assertions + " assertions passed");
    }
}
