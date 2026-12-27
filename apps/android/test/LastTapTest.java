// Owns: host checks of LastTap and its wiring. During an agent's step even a finger may need to retry.
// After the step a new touch on the glass counts; without it the person can retry after ten seconds.
// Never: a device test.
package com.teydralab.autark.android;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

public final class LastTapTest {
    /** Any time long after the phone's start; `acted` and `shell` are 0 while nothing of the kind ever happened. */
    private static final long T = 5_000_000;
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static void says(String expected, String got, String what) { check(expected == null ? got == null : expected.equals(got), what + ": " + got); }

    private static String read(String file) throws Exception {
        Path base = Paths.get(System.getProperty("autark.android"), "app/src");
        return new String(Files.readAllBytes(base.resolve(file.replace("*", "java/com/teydralab/autark/android"))), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static LastTap press(LastTap tap, LastTap.From from, long down, long up) {
        tap.touched(from, LastTap.DOWN, down);
        tap.touched(from, LastTap.UP, up);
        return tap;
    }

    private static LastTap finger(long down) { return press(new LastTap(), LastTap.From.GLASS, down, down + 80); }

    private static void whoseDevice() {
        for (int device : new int[] { -1, 0 }) for (boolean glass : new boolean[] { false, true })
            check(LastTap.from(device, glass, false) == LastTap.From.PROGRAM, "no real device behind it: " + device);
        check(LastTap.from(4, true, false) == LastTap.From.GLASS, "the phone's own glass, by finger or pen");
        check(LastTap.from(4, true, true) == LastTap.From.OTHER, "a touch pad or a second screen beside the phone");
        check(LastTap.from(9, false, true) == LastTap.From.OTHER, "a mouse or a keyboard");
    }

    /** Nobody but the person: no way of pressing is asked for anything. */
    private static void thePerson() {
        says(null, new LastTap().by(0, 0, T), "nothing pressed that the window saw (TalkBack, Voice Access)");
        says(null, finger(T).by(0, 0, T + 90), "a finger");
        says(null, press(new LastTap(), LastTap.From.OTHER, T, T + 80).by(0, 0, T + 90), "a mouse");
        says(null, new LastTap().by(T, 0, T + LastTap.NEAR_MS), "without a touch, once the agent has been still for a while");
        says(null, new LastTap().by(0, T, T), "commands run through Full access, and nothing pressed for them");
    }

    /** An agent worked on this phone: the finger that comes after it counts at once. */
    private static void anAgent() {
        says("agent", new LastTap().by(T, 0, T + 200), "right after an agent's step, and no finger");
        says("agent", new LastTap().by(T, 0, T + LastTap.NEAR_MS - 1), "a call the page held back without a link");
        says("agent", new LastTap().by(T, 0, T), "while its step runs");
        says(null, finger(T + 1).by(T, 0, T + 90), "the finger came down after the agent's step");
        says("agent", finger(T).by(T + 500, 0, T + 700), "the agent's step came after the finger");
        says("agent", finger(T).by(T + 40, 0, T + 90), "the agent's step ended while the finger was down");
        says("agent", press(new LastTap(), LastTap.From.OTHER, T + 100, T + 180).by(T, 0, T + 200), "a mouse is no finger on the glass: it waits a moment");
    }

    /** A program's press: the phone names an agent only where Full access worked near it; else the PC is asked whether it was its own. */
    private static void aProgram() {
        LastTap sent = press(new LastTap(), LastTap.From.PROGRAM, T, T + 60);
        says("sent", sent.by(0, 0, T + 80), "sent by a program this phone cannot name");
        says("agent", sent.by(0, T + 80, T + 80), "while Full access is open");
        says("agent", sent.by(0, T - 3_000, T + 80), "a moment after Full access closed");
        says("sent", sent.by(0, T - LastTap.NEAR_MS, T + 80), "Full access closed long before: a mirrored phone");
        says(null, sent.by(0, 0, T + 60 + LastTap.NEAR_MS), "long ago");
        says(null, press(sent, LastTap.From.GLASS, T + 300, T + 380).by(0, T + 400, T + 400), "then a finger on the glass, Full access still open");
        says("agent", press(sent, LastTap.From.PROGRAM, T + 500, T + 560).by(0, T + 600, T + 600), "then the program again");
    }

    /** A finger counts from the moment it came down, and only as a whole tap. */
    private static void theFinger() {
        LastTap tap = new LastTap();
        tap.touched(LastTap.From.GLASS, LastTap.DOWN, T);
        press(tap, LastTap.From.PROGRAM, T + 100, T + 150);
        tap.touched(LastTap.From.GLASS, LastTap.UP, T + 200);
        says("agent", tap.by(0, T + 210, T + 210), "a finger that was down before the program's press does not cover it");
        tap = new LastTap();
        tap.touched(LastTap.From.GLASS, LastTap.DOWN, T + 10);
        says("agent", tap.by(T, 0, T + 20), "a finger still down has pressed nothing yet");
        tap.touched(LastTap.From.GLASS, LastTap.CANCEL, T + 30);
        tap.touched(LastTap.From.GLASS, LastTap.UP, T + 40);
        says("agent", tap.by(T, 0, T + 50), "a touch Android took back is no tap");
        tap = finger(T + 10);
        tap.touched(LastTap.From.GLASS, 2, T + 100);
        tap.touched(LastTap.From.PROGRAM, 2, T + 110);
        says(null, tap.by(T, 0, T + 120), "a move changes nothing");
        tap.touched(LastTap.From.PROGRAM, LastTap.CANCEL, T + 130);
        says(null, tap.by(T, 0, T + 140), "a program's touch taken back pressed nothing");
    }

    private static void wiring() throws Exception {
        String port = read("main/*/NativePort.java"), main = read("main/*/MainActivity.java");
        String frame = port.substring(port.indexOf("private void linkFrame("), port.indexOf("target.fromPage(map);"));
        check(frame.contains("tap.by(UseService.acted(), FullAccess.used(), SystemClock.elapsedRealtime())")
                && frame.contains("if (by != null) map.put(\"tap\", by); else map.remove(\"tap\");"), "the app's word goes on every call of the page, and the page's own never");
        check(port.contains("LastTap.from(event.getDeviceId(), glass, on == null || Build.VERSION.SDK_INT >= 29 && on.isExternal())"), "Android 9 and older cannot say whether a device is external");
        check(port.contains("FLAG_FROM_SYSTEM) == 0) return false;"), "the on-screen keyboard's keys are typing");
        String touch = main.substring(main.indexOf("public boolean dispatchTouchEvent("), main.indexOf("private FeedbackKeys.To feedbackTo()"));
        int seen = touch.indexOf("if (port != null) port.touched(event);");
        check(seen > 0 && seen < touch.indexOf("return super.dispatchTouchEvent(event);"), "a touch is seen before the page gets it");
        String key = touch.substring(touch.indexOf("public boolean dispatchKeyEvent("));
        check(key.indexOf("if (port != null) port.touched(event);") > 0 && key.indexOf("port.touched(event);") < key.indexOf("super.dispatchKeyEvent(event)"), "and so is a key");
        String full = read("site/*/shell/FullAccess.java");
        check(full.contains("return OPEN.isEmpty() ? ended : SystemClock.elapsedRealtime();")
                && full.indexOf("ended = SystemClock.elapsedRealtime(); OPEN.remove(key);") > 0, "Full access says how long its last connection is gone, with no moment between");
        check(read("play/*/shell/FullAccess.java").contains("public static long used() { return 0; }"), "Google Play's app has none");
    }

    public static void main(String[] args) throws Exception {
        whoseDevice();
        thePerson();
        anAgent();
        aProgram();
        theFinger();
        wiring();
        System.out.println("LastTapTest: " + assertions + " assertions passed");
    }
}
