// Owns: host checks of LockedTouch – a page an agent opened from the lock screen is not taken for the person's tap when they unlock
// late, and their own tap afterwards counts. Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class LockedTouchTest {
    private static int assertions;

    public static void main(String[] args) {
        LockedTouch touch = new LockedTouch();
        check(!touch.counts(0, 10_000), "nobody touched anything");
        touch.touched(false);
        check(!touch.counts(1, 10_000), "on an open phone the touch itself says how long it counts");

        touch.touched(true);
        check(touch.counts(3_600_000, 10_000), "still locked an hour later: what it opened is still held back");
        touch.unlocked(3_600_000);
        check(touch.counts(3_600_000, 10_000) && touch.counts(3_609_999, 10_000), "it opens with the unlock, and that is the agent's");
        touch.unlocked(3_605_000);
        check(!touch.counts(3_610_000, 10_000), "afterwards a tap is the person's own, and a second word of the unlock does not make it longer");

        touch.touched(true);
        check(touch.counts(4_000_000, 10_000), "the next touch on a locked phone counts anew");
        touch.touched(false);
        check(touch.counts(4_000_001, 10_000), "and a later one on an open screen takes nothing of that back");
        System.out.println("LockedTouchTest: " + assertions + " assertions passed");
    }

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }
}
