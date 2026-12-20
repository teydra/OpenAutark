// Owns: when the to-do bubble keeps the screen on (owner 29.11.2026: on the lock screen the display went off 3 s after the
// last touch – in the middle of a hold; one go with the bubble takes 10–15 s). The screen stays on until GRACE_MS after
// the person's last moment with the bubble: a touch on it, a key typed into its field, or the finger still holding the
// dot (its take records only while the finger is there). A hold counts only up to LONGEST_MS after its touch, so a press
// that never lifts (a pocket) cannot keep the screen on for good – and when the screen goes then, the hold's take goes on
// in the panel (TodoButton.holdCut). The panel's mic and an audio recording count like that finger – and past LONGEST_MS
// for as long as somebody is heard (spoke, 19.12.2026, owner: long dictations without a limit): a dark screen locks the
// phone, and where the bubble is not on the lock screen (BubbleLock) that ended every take after about five minutes. SPOKE_MS
// without a word let the screen go. A send and a call do not keep it on (owner 29.11.2026: they go on with the screen dark,
// and the panel is there again when it comes back).
// TodoButton carries it out as FLAG_KEEP_SCREEN_ON on its own window (Android's own way, no permission, also over the lock
// screen): the flag goes with the window, and once it clears the phone's own timeout counts from there.
// A take "Hey Autark" started counts like the panel's mic only once its first seconds held the words (WakeCheck, review of
// PR 837): a wrong reaction must not hold the screen, and one nobody could check ends on its own quiet (WakeCheck.QUIET_MS).
// Never: turns the screen on, keeps it on without a touch on the bubble or the checked words first, or changes the brightness.
package com.teydralab.autark.android.phoneuse;

final class ScreenAwake {
    /** After the last moment with the bubble (owner: one go takes 10–15 s). */
    static final long GRACE_MS = 15_000;
    /** A hold keeps the screen on at most this long after its touch (a long dictation into the dot takes a few minutes). */
    static final long LONGEST_MS = 5 * 60_000;
    /** A take in the panel goes on keeping it on while its last word is no older than this: thinking in between is fine. */
    static final long SPOKE_MS = 2 * 60_000;
    /** How often the window asks again while the screen stays on: a hold ends without a touch on the window. */
    static final long CHECK_MS = 1_000;

    /** The last touch and the last moment with the bubble (a monotonic clock, ms); long before any reading: none yet. */
    private long touched = -LONGEST_MS;
    private long active = -LONGEST_MS;
    private long spoke = -LONGEST_MS;

    /** The person touched the bubble or typed into it at `now`. */
    void touched(long now) {
        touched = now;
        active = now;
    }

    /** The last word in the panel's running take came at `at` (never a hold's: a pocket speaks too). */
    void spoke(long at) { spoke = Math.max(spoke, at); }

    /** Whether the screen stays on at `now`; `holding`: the finger still holds the dot, or the panel's take records. */
    boolean on(long now, boolean holding) {
        if (holding && (now - touched < LONGEST_MS || now - spoke < SPOKE_MS)) active = now;
        return now - active < GRACE_MS;
    }
}
