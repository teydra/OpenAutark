// Owns: R26's rule (owner, request #83: the screen-share question for "Phone audio on" every time – make it last) – when a dictation take's yes to Android's
// screen-capture question may be kept for the next take (ProjectionKeep), and for how long. Plain Java for the host tests.
// Never: keeps a yes with the switch off, one that recorded nothing, one Android or the person ended, or an older one.
package com.teydralab.autark.android.phoneuse;

final class ProjectionHold {
    /** How long a kept yes lasts after the last take. */
    static final long HOLD_MS = 15 * 60_000L;

    private ProjectionHold() {}

    /** Whether a take that ended now may keep its projection. */
    static boolean mayPark(boolean switchOn, boolean recorded, boolean lost, boolean newest) {
        return switchOn && recorded && !lost && newest;
    }
}
