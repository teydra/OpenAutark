// Owns: how long the screenshot of a Send may take (TodoButton.captureAtSend, UseService.capture): the time both overlays
// need to go off the screen and Android to hand the picture over, plus – when the person typed – the time the keyboard
// needs to close (Mika, emulator API 34 and the S9, 29.11.2026: every first Send tap with the keyboard open said "no
// screenshot", because the keyboard's closing took longer than the old 650 ms for everything together; the second tap, the
// keyboard gone by then, always worked). This budget only helps the page resize. Privacy depends on the capture
// source, never on this timeout or a hidden keyboard. Pure, so a host test pins it. Never: Android classes.
package com.teydralab.autark.android.phoneuse;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

final class ShotWait {
    private ShotWait() {}

    /** Both overlays hidden (each waits for a frame to reach the screen) and Android's own screenshot. */
    static final long HIDE_MS = 1_500;
    /** The keyboard closing: its animation plus the window leaving, on a slow screen too (software GPU of the emulator). */
    static final long KEYBOARD_MS = 2_500;
    /** After the keyboard is gone the page below it lays itself out again; the picture waits for that. */
    static final long KEYBOARD_SETTLE_MS = 160;
    /** A window Android stays silent about is asked again after this (24.12.2026, Android 16's emulator: in 3 of 20 sends the
     *  first request brought no picture within HIDE_MS, the next one after it was answered in 26 ms). Over the 333 ms Android
     *  wants between two requests, and early enough that the second one keeps most of HIDE_MS. */
    static final long SILENT_MS = 500;

    /** The picture of one window, asked for once or twice: the first that comes counts, whichever request brought it, and a
     *  refusal ends the wait only when no other request is still open. */
    static final class Answer<T> {
        private final CountDownLatch over = new CountDownLatch(1);
        private ShotFail none = ShotFail.of(ShotFail.Why.TIMEOUT);
        private T picture;
        private int open;

        synchronized void asked() { open++; }

        synchronized void came(T one) {
            open--;
            if (picture == null) picture = one;
            over.countDown();
        }

        synchronized void refused(ShotFail why) {
            open--;
            none = why;
            if (open == 0) over.countDown();
        }

        /** Whether it is over: a picture, or a refusal of all that was asked. */
        boolean await(long ms) throws InterruptedException { return over.await(ms, TimeUnit.MILLISECONDS); }

        synchronized T get() throws ShotFail {
            if (picture == null) throw none;
            return picture;
        }
    }

    /** A window on its way onto the screen (ShotHide): it came in time or it did not, one of the two and once. */
    static final class Entry {
        private final Runnable came, late;
        private boolean over;

        Entry(Runnable came, Runnable late) {
            this.came = came;
            this.late = late;
        }

        void came() { end(came); }
        void late() { end(late); }

        private void end(Runnable then) {
            if (over) return;
            over = true;
            then.run();
        }
    }

    /** When the whole capture of a Send started at `now` must be over. */
    static long deadline(long now, boolean keyboardWasOpen) {
        return now + HIDE_MS + (keyboardWasOpen ? KEYBOARD_MS : 0);
    }

    /** Bound every wait by the original deadline, even when another capture held the lock. */
    static long remaining(long now, long deadline, long limit) {
        return Math.max(0, Math.min(limit, deadline - now));
    }

    /** Until when the capture waits for the keyboard to go: the rest is for hiding the overlays and the screenshot. */
    static long keyboardLimit(long deadline) { return deadline - HIDE_MS; }

    /** Whether the capture should stop waiting for the keyboard (capture still needs a safe source). */
    static boolean keyboardWaitOver(long now, long deadline) { return now >= keyboardLimit(deadline); }
}
