// Owns: where the recording's small controls sit and how long a line of its text stays (owner 21.12.2026, task 2.1.74: the
// big red field hid the buttons behind it and took the taps meant for them). The controls go into the status bar's band –
// its icons hold no buttons – beside the camera cutout, never over it: first in the gap right of it, else left of it, else
// just below the status bar; a pattern's dots in the lower half stay free either way. Pure arithmetic in pixels, no
// Android types, so a host test checks it (RecordPlaceTest). Never: reads the screen or a touch.
package com.teydralab.autark.android.phoneuse;

final class RecordPlace {
    /** Android says there is no cutout at the top: the band is free but for the status icons. */
    static final int NO_CUTOUT = -1;
    /** Android cannot say (below Android 10 there is no display-wide cutout): the controls go below the status bar. */
    static final int UNKNOWN = -2;
    /** Where place() put the controls: index 2 of its answer. */
    static final int RIGHT = 0, LEFT = 1, BELOW = 2;

    private RecordPlace() {}

    /**
     * The controls' top-left corner {x, y, where} in screen pixels. cutLeft/cutRight: the cutout's span at the top, or
     * NO_CUTOUT/UNKNOWN in cutLeft. roomFor: the width they need room for, at least pillW – the widest they have been, so
     * that a state with more buttons does not make them jump back and forth. Beside the cutout they sit centred in their gap
     * (away from the cutout and the screen's rounded corners) and centred in the status bar's height (at the top edge when
     * they are taller than it).
     */
    static int[] place(int screenW, int statusBar, int cutLeft, int cutRight, int pillW, int pillH, int margin, int roomFor) {
        int need = Math.max(pillW, roomFor);
        int bandY = Math.max(0, (statusBar - pillH) / 2);
        if (cutLeft != UNKNOWN) {
            if (cutLeft == NO_CUTOUT || cutRight <= cutLeft) { cutLeft = screenW / 2; cutRight = screenW / 2; }
            int rightFrom = cutRight + margin, rightTo = screenW - margin;
            if (rightTo - rightFrom >= need) return new int[] { rightFrom + (rightTo - rightFrom - pillW) / 2, bandY, RIGHT };
            int leftFrom = margin, leftTo = cutLeft - margin;
            if (leftTo - leftFrom >= need) return new int[] { leftFrom + (leftTo - leftFrom - pillW) / 2, bandY, LEFT };
        }
        return new int[] { Math.max(0, (screenW - pillW) / 2), Math.max(0, statusBar) + margin, BELOW };
    }

    /** The text window's top edge: just under the controls. */
    static int textY(int pillY, int pillH, int margin) {
        return pillY + pillH + margin;
    }

    /** How long a line stays: 2.5 s, plus 60 ms per character to read it, at most 8 s. */
    static long showMs(String line) {
        int length = line == null ? 0 : line.length();
        return Math.min(8000L, 2500L + 60L * length);
    }
}
