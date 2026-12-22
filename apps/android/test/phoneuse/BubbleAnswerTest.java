// Whether the app below answered a touch beside the bubble's open panel (BubbleAnswer): times, packages and event types only.
package com.teydralab.autark.android.phoneuse;

import static com.teydralab.autark.android.phoneuse.BubbleAnswer.*;

public final class BubbleAnswerTest {
    private static final String APP = "com.example.shop", SELF = "com.teydralab.autark.android", HOME = "com.example.launcher",
            BARS = "com.android.systemui", KEYS = "com.example.keyboard";
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static BubbleAnswer touched(long at, boolean keyboard) {
        BubbleAnswer answer = new BubbleAnswer(SELF, HOME, BARS, KEYS);
        answer.touched(at, keyboard);
        return answer;
    }

    public static void main(String[] args) {
        check(touched(1000, false).heard(CLICKED, APP, 1080, true, 0), "a button keeps the panel");
        check(touched(1000, false).heard(LONG_CLICKED, APP, 1450, true, 0), "a held button too");
        check(!touched(1000, false).heard(CLICKED, APP, 1080, false, 0), "a click on plain text (a web page) is no button");
        check(touched(1000, false).heard(SCROLLED, APP, 1200, false, 0), "scrolling is work in the app");
        check(touched(1000, false).heard(WINDOW_CAME, APP, 1200, false, 0), "a page or a dialog that opened");
        check(touched(1000, true).heard(SELECTION_CHANGED, APP, 1200, false, 0), "a text field that took the caret");

        // an app without click events: its change counts when it stood still before
        check(touched(1000, false).heard(CONTENT_CHANGED, APP, 1200, false, SUBTREE), "the page changed after the touch");
        BubbleAnswer video = new BubbleAnswer(SELF, HOME, BARS, KEYS);
        video.heard(CONTENT_CHANGED, APP, 900, false, SUBTREE);
        video.touched(1000, false);
        check(!video.heard(CONTENT_CHANGED, APP, 1100, false, SUBTREE) && video.waiting(), "a page that moves by itself says nothing");
        check(video.heard(CLICKED, APP, 1150, true, 0) && !video.waiting(), "its button still does");
        BubbleAnswer still = new BubbleAnswer(SELF, HOME, BARS, KEYS);
        still.heard(CONTENT_CHANGED, APP, 400, false, SUBTREE);
        still.touched(1000, false);
        check(still.heard(CONTENT_CHANGED, APP, 1100, false, SUBTREE), "it stood still for long enough");
        check(!touched(1000, true).heard(CONTENT_CHANGED, APP, 1100, false, SUBTREE), "the page grows because the keyboard closed");
        check(touched(1000, true).heard(CONTENT_CHANGED, APP, 1100, false, SUBTREE | 0x2), "a text that changed is an answer, keyboard or not");

        // what came before the touch, or is no app
        BubbleAnswer late = touched(1000, false);
        check(!late.heard(CLICKED, APP, 990, true, 0) && late.waiting(), "an older click, delivered late");
        check(!touched(1000, false).heard(CLICKED, BARS, 1100, true, 0), "the system's bars");
        check(!touched(1000, false).heard(WINDOW_CAME, KEYS, 1100, false, 0), "the keyboard's own window");
        check(!touched(1000, false).heard(CONTENT_CHANGED, SELF, 1100, false, 0x2), "the panel's own change");
        check(touched(1000, false).heard(CLICKED, SELF, 1100, true, 0), "a button of the Autark app below");
        check(!touched(1000, false).heard(WINDOW_CAME, HOME, 1100, false, 0) && !touched(1000, false).heard(CONTENT_CHANGED, HOME, 1100, false, 0x2),
                "the Home gesture leaves the panel behind");
        check(touched(1000, false).heard(CLICKED, HOME, 1100, true, 0) && touched(1000, false).heard(SCROLLED, HOME, 1100, false, 0), "an app's icon opens it under the panel");
        check(!touched(1000, false).heard(CLICKED, null, 1100, true, 0), "nobody's event");

        BubbleAnswer once = touched(1000, false);
        check(once.heard(CLICKED, APP, 1100, true, 0) && !once.heard(SCROLLED, APP, 1200, false, 0), "one touch, one answer");
        BubbleAnswer over = touched(1000, false);
        over.done();
        check(!over.heard(CLICKED, APP, 1100, true, 0), "a touch that is settled");
        check(WAIT_MS >= 500 && WAIT_MS <= 800 && (TYPES & WINDOW_CAME) == 0, "it folds soon; a window's coming is heard anyway");
        System.out.println(assertions + " bubble answer assertions passed.");
    }
}
