// Owns: host checks of RecordPlace – the recording's controls beside the camera cutout in the status bar's band, never over
// it, below the status bar when they do not fit, no jumping back once they grew, and how long a line stays (task 2.1.74).
// Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class RecordPlaceTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static boolean clear(int[] at, int pillW, int cutLeft, int cutRight, int margin) {
        return at[0] + pillW + margin <= cutLeft || at[0] >= cutRight + margin;
    }

    public static void main(String[] args) {
        // Galaxy S23 portrait: 1080 px wide, density 2.8125, status bar 84 px, a centred punch hole 505..575 px.
        int w = 1080, bar = 84, cl = 505, cr = 575, m = 17, h = 112;

        // before Start (Start, ✕): right of the hole, centred in its gap, at the top edge (taller than the bar)
        int[] start = RecordPlace.place(w, bar, cl, cr, 300, h, m, 300);
        check(start[2] == RecordPlace.RIGHT, "Start and ✕ fit right of the hole");
        check(start[0] == 592 + (1063 - 592 - 300) / 2 && start[1] == 0, "centred in the right gap, at the top: " + start[0] + "," + start[1]);
        check(clear(start, 300, cl, cr, m) && start[0] + 300 <= w - m, "not over the hole, not off the edge");

        // a shorter pill sits in the middle of the bar's height
        int[] small = RecordPlace.place(w, bar, cl, cr, 200, 60, m, 200);
        check(small[1] == (84 - 60) / 2 && small[2] == RecordPlace.RIGHT, "a pill lower than the bar is centred in it");

        // too wide for the right gap, but the left gap is wider (hole off to the right)
        int[] left = RecordPlace.place(w, bar, 800, 870, 500, h, m, 500);
        check(left[2] == RecordPlace.LEFT && clear(left, 500, 800, 870, m) && left[0] >= m, "left of the hole when only that gap fits: " + left[0]);

        // Save, Pause, Try again, ✕: fits no gap -> just below the status bar, centred
        int[] wide = RecordPlace.place(w, bar, cl, cr, 700, h, m, 700);
        check(wide[2] == RecordPlace.BELOW && wide[1] == bar + m && wide[0] == (w - 700) / 2, "below the status bar when beside the hole is too narrow");
        check(wide[1] + h < 2340 / 2, "the lower half (pattern dots) stays free");

        // once it needed more room it stays below, even when the buttons shrink again (Try again -> Start)
        int[] back = RecordPlace.place(w, bar, cl, cr, 300, h, m, 700);
        check(back[2] == RecordPlace.BELOW && back[0] == (w - 300) / 2, "no jump back into the band");

        // exactly fitting gap counts as fitting
        int gap = 1063 - 592;
        check(RecordPlace.place(w, bar, cl, cr, gap, h, m, gap)[2] == RecordPlace.RIGHT, "a pill as wide as the gap fits");
        check(RecordPlace.place(w, bar, cl, cr, gap + 1, h, m, gap + 1)[2] == RecordPlace.BELOW, "one pixel more fits neither equal gap: below");

        // no cutout: the band's right half
        int[] none = RecordPlace.place(w, bar, RecordPlace.NO_CUTOUT, 0, 300, h, m, 300);
        check(none[2] == RecordPlace.RIGHT && none[0] >= w / 2 + m && none[1] == 0, "no cutout: right half of the band");

        // Android cannot say where a cutout is: below the status bar, never guessing over a notch
        int[] unknown = RecordPlace.place(w, bar, RecordPlace.UNKNOWN, 0, 300, h, m, 300);
        check(unknown[2] == RecordPlace.BELOW && unknown[1] == bar + m, "unknown cutout: below the status bar");

        // a corner punch hole (left top): the right gap is large
        int[] corner = RecordPlace.place(w, bar, 40, 110, 600, h, m, 600);
        check(corner[2] == RecordPlace.RIGHT && clear(corner, 600, 40, 110, m), "corner hole: right of it");

        // a screen narrower than the pill (huge font on a tiny phone): x never negative
        int[] tiny = RecordPlace.place(400, bar, 180, 220, 500, h, m, 500);
        check(tiny[2] == RecordPlace.BELOW && tiny[0] == 0, "never off the left edge");

        // no status bar (landscape, hidden): top edge
        check(RecordPlace.place(2340, 0, RecordPlace.NO_CUTOUT, 0, 300, h, m, 300)[1] == 0, "no status bar: at the top");

        // the text window goes just under the controls
        check(RecordPlace.textY(0, h, m) == h + m && RecordPlace.textY(bar + m, h, m) == bar + 2 * m + h, "text under the controls");

        // how long a line stays: grows with its length, 2.5 s to 8 s
        check(RecordPlace.showMs("") == 2500 && RecordPlace.showMs(null) == 2500, "an empty line: 2.5 s");
        check(RecordPlace.showMs("Saved.") == 2500 + 6 * 60, "Saved.: about 2.9 s");
        check(RecordPlace.showMs("Lock the phone, open the unlock screen, then tap Start.") < RecordPlace.showMs("Lock the phone, open the unlock screen, then tap Start. Then draw slowly."), "longer lines stay longer");
        StringBuilder longLine = new StringBuilder();
        for (int i = 0; i < 300; i++) longLine.append('x');
        check(RecordPlace.showMs(longLine.toString()) == 8000, "at most 8 s");

        System.out.println("RecordPlaceTest: " + assertions + " assertions passed");
    }
}
