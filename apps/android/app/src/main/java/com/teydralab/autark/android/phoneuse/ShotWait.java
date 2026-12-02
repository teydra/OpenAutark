// Owns: how long the screenshot of a Send may take (TodoButton.captureAtSend, UseService.capture): the time both overlays
// need to go off the screen and Android to hand the picture over, plus – when the person typed – the time the keyboard
// needs to close (Mika, emulator API 34 and the S9, 29.11.2026: every first Send tap with the keyboard open said "no
// screenshot", because the keyboard's closing took longer than the old 650 ms for everything together; the second tap, the
// keyboard gone by then, always worked). Past the keyboard's limit the picture is taken all the same: a page with the
// keyboard in it is what the person asked for, "no screenshot" is not. Pure, so a host test pins it. Never: Android classes.
package com.teydralab.autark.android.phoneuse;

final class ShotWait {
    private ShotWait() {}

    /** Both overlays hidden (each waits for a frame to reach the screen) and Android's own screenshot. */
    static final long HIDE_MS = 1_500;
    /** The keyboard closing: its animation plus the window leaving, on a slow screen too (software GPU of the emulator). */
    static final long KEYBOARD_MS = 2_500;
    /** After the keyboard is gone the page below it lays itself out again; the picture waits for that. */
    static final long KEYBOARD_SETTLE_MS = 160;

    /** When the whole capture of a Send started at `now` must be over. */
    static long deadline(long now, boolean keyboardWasOpen) {
        return now + HIDE_MS + (keyboardWasOpen ? KEYBOARD_MS : 0);
    }

    /** Until when the capture waits for the keyboard to go: the rest is for hiding the overlays and the screenshot. */
    static long keyboardLimit(long deadline) { return deadline - HIDE_MS; }

    /** Whether the capture should stop waiting for the keyboard (it is still up at `limit`: the picture is taken with it). */
    static boolean keyboardWaitOver(long now, long deadline) { return now >= keyboardLimit(deadline); }
}
