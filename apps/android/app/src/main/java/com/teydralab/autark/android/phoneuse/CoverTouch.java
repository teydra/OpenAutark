// Owns: whose touch the black cover (DarkCover) heard, and how big its opening for the AI's own gesture is. Android gives a
// service's gesture and ADB's touches no device; a finger on the glass has one.
// Never: keeps or tells where a touch was.
package com.teydralab.autark.android.phoneuse;

final class CoverTouch {
    enum Whose {
        /** Somebody is at the phone: it locks. */
        FINGER,
        /** The AI's own touch met the cover instead of the page below. */
        MINE,
        NOBODY
    }

    /** MotionEvent.ACTION_*, so that this runs without a phone. */
    static final int DOWN = 0, OUTSIDE = 4, POINTER_DOWN = 5;
    /** So many pixels around the one where a stroke begins, for Android's rounding. */
    private static final int AROUND = 2;

    private CoverTouch() { }

    /** `passing`: a step of the AI touches right now; else every touch on the cover is somebody's. */
    static Whose whose(int action, int device, boolean passing) {
        if (action == OUTSIDE) return device > 0 ? Whose.FINGER : Whose.NOBODY; // it went to the page below or a window above
        if (action != DOWN && action != POINTER_DOWN) return Whose.NOBODY;
        return passing && device <= 0 ? Whose.MINE : Whose.FINGER;
    }

    /** The opening for a stroke that begins at x, y: left, top, right, bottom. */
    static int[] opening(float x, float y) {
        int left = (int) Math.floor(x) - AROUND, top = (int) Math.floor(y) - AROUND;
        return new int[] { left, top, left + 2 * AROUND + 1, top + 2 * AROUND + 1 };
    }
}
