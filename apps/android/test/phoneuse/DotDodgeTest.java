// Owns: host checks of DotDodge – the resting to-do button is hidden while the Autark app is in front (task_k8nekw1z; S9
// check 27.11.2026: it sat on the Tasks input "Add anything"; 16.12.2026: the side tab lay over the profile sheet) and
// returns when the app goes, the person pulls it out, or anything goes on at the dot; nothing is stored; and the wiring
// (MainActivity tells the service, TodoButton asks DotDodge, hides the window, tells the header icon, the dodge writes no
// preference). Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class DotDodgeTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    public static void main(String[] args) throws Exception {
        //                     front  rest   engaged touched popup
        check(DotDodge.docks(true, true, false, false, false), "the open app and a resting button: it is hidden");
        check(!DotDodge.docks(false, true, false, false, false), "another app in front: the button stays at its place");
        check(DotDodge.docks(false, true, false, false, true), "a popup over its place (the copy menu): it steps aside");
        check(DotDodge.docks(true, true, false, true, true), "also after a pull in the open app");
        check(!DotDodge.docks(false, true, true, false, true), "something goes on at the dot: it stays");
        check(!DotDodge.docks(false, false, false, false, true), "the panel is open: it stays");
        check(!DotDodge.docks(true, true, false, true, false), "the person pulled it out: it stays out for this visit");
        for (int mask = 0; mask < 32; mask++) {
            boolean front = (mask & 1) != 0, rest = (mask & 2) != 0, engaged = (mask & 4) != 0, touched = (mask & 8) != 0, popup = (mask & 16) != 0;
            check(DotDodge.docks(front, rest, engaged, touched, popup) == (rest && !engaged && (popup || front && !touched)), "mask " + mask);
        }
        check(DotDodge.LEAVE_MS > 0 && DotDodge.LEAVE_MS <= 500, "a short wait before the dot returns (no blink between two screens of the app)");
        check(DotDodge.POLL_MS >= 200 && DotDodge.POLL_MS <= 1_000, "the AI's start is noticed within a second");

        String main = source("app/src/main/java/com/teydralab/autark/android/MainActivity.java");
        check(main.contains("UseService.appFront(true)"), "MainActivity tells the service the app is in front");
        check(main.contains("UseService.appFront(false)"), "MainActivity tells it the app left the front");
        String button = source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java");
        check(button.contains("DotDodge.docks(appFront, dodging || look != Look.PANEL, engaged(), dodgeTouched, popup)"), "TodoButton asks DotDodge");
        check(button.contains("next == Look.PANEL || (dodging && next == Look.TAB) ? View.GONE : View.VISIBLE"), "the dodge hides the window");
        check(button.contains("boolean out() { return root != null && !dodging; }"), "the header icon shows a hidden button as in, so its pull brings it out");
        String dodge = button.substring(button.indexOf("private void settleDodge()"), button.indexOf("private static void inScreen("));
        check(dodge.contains("BubblePull.changed(service)"), "the header icon hears every hide and return");
        check(!dodge.contains("place.edit()") && !dodge.contains("putInt(") && !dodge.contains("putBoolean("), "the dodge stores nothing");
        String pull = button.substring(button.indexOf("void comeOut("), button.indexOf("void follow("));
        check(pull.contains("settleDodge();"), "a pull in the open app brings the hidden button out at once");
        // S9 16.12.2026: the header icon is the one switch – a second tap puts the bubble back where the pull found it
        check(pull.contains("pulledParked = place.getBoolean(HIDDEN, false);") && pull.contains("dodgeTouched = false;")
                && pull.contains("if (pulledParked) park(); else settleDodge();"), "the icon's second tap puts the bubble back in");
        String bubblePull = source("app/src/main/java/com/teydralab/autark/android/phoneuse/BubblePull.java");
        check(bubblePull.contains("if (todo != null && todo.out()) todo.goBack();"), "BubblePull.back hands the tap to the button");
        System.out.println("DotDodgeTest ok (" + assertions + " checks)");
    }
}
