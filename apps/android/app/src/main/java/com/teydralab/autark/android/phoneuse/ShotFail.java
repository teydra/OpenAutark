// Owns: why the bubble got no picture of the page (Stanislaus, 18.12.2026: the phone only said that it failed): one plain sentence per
// reason with what the person can do, and a short word for the log, which tells Android's refusals and our own rules apart. Pure, so a
// host test pins it (test/phoneuse/ShotFailTest.java); BubbleCapture finds the window that lies over the page, UseService.capture
// throws the reason, TodoButton shows and logs it.
// The AI gets the same reason with the log's word beside it (forAi, 22.12.2026: it read "at most one per second" for every reason).
// Never: anything the page showed.
package com.teydralab.autark.android.phoneuse;

import java.util.Locale;

final class ShotFail extends Exception {
    private static final long serialVersionUID = 1L;

    /** The way out when no second try helps. Send has a better one (atSend). */
    private static final String PHOTO = "Attach a photo instead.";
    private static final String AGAIN = "Try again.";

    enum Why {
        OLD_ANDROID("Screenshots need Android 11 or newer.", PHOTO),
        BLIND("Without phone control Autark can't take a picture of this page.", PHOTO),
        TYPED_BEFORE("After typing in the bubble, this Android gives no screenshots until you restart the phone.", PHOTO),
        TYPING("The keyboard is just opening.", "Try again in a moment."),
        LOCKED("The phone is locked.", "Unlock it and try again."),
        COVERED("Another window lies over the app.", "Close it and try again."),
        TWO_APPS("Screenshots need one app that fills the screen.", "Close the second window and try again."),
        CHANGED("The screen changed at that moment.", AGAIN),
        TIMEOUT("The phone took too long for the screenshot.", AGAIN),
        EMPTY("The screenshot came out empty; some apps do not allow any.", PHOTO),
        PROTECTED("This app does not allow screenshots.", PHOTO),
        NO_ACCESS("Android blocks screenshots.", "Switch Autark off and on again in Settings > Accessibility."),
        TOO_SOON("Android allows one screenshot a second.", AGAIN),
        REFUSED("Android refused the screenshot.", "Try again, or switch Autark off and on again in Settings > Accessibility.");

        private final String what;
        private final String then;

        Why(String what, String then) { this.what = what; this.then = then; }
    }

    final Why why;
    /** The package of the window over the page (COVERED), or "". */
    final String pkg;
    private final String what;
    private final String log;

    private ShotFail(Why why, String what, String log, String pkg) {
        super(what + " " + why.then);
        this.why = why;
        this.what = what;
        this.log = log;
        this.pkg = pkg;
    }

    static ShotFail of(Why why) { return of(why, ""); }

    /** `detail`: for the log only (sizes, an exception's class), never what the page showed. */
    static ShotFail of(Why why, String detail) {
        return new ShotFail(why, why.what, why.name().toLowerCase(Locale.ROOT) + (detail.isEmpty() ? "" : " " + detail), "");
    }

    /** `name`: what the person knows the window as (its app's name); both may be missing. */
    static ShotFail covered(String name, String pkg) {
        String known = pkg == null ? "" : pkg;
        return new ShotFail(Why.COVERED, name == null || name.isEmpty() ? Why.COVERED.what : "\"" + name + "\" lies over the app.",
                "covered " + (known.isEmpty() ? "unknown" : known), known);
    }

    /** Android's own code, AccessibilityService.ERROR_TAKE_SCREENSHOT_*: 1 internal, 2 no access, 3 too soon, 4 display, 5 window, 6 a protected window. */
    static ShotFail refused(int code) {
        Why why = code == 2 ? Why.NO_ACCESS : code == 3 ? Why.TOO_SOON : code == 6 ? Why.PROTECTED : Why.REFUSED;
        return new ShotFail(why, why == Why.REFUSED ? "Android refused the screenshot (" + code + ")." : why.what, "refused " + code, "");
    }

    /** The whole sentence: what is wrong, then what helps. */
    String say() { return getMessage(); }

    /** Only what is wrong (the words already being spoken are kept, there is nothing to do yet). */
    String what() { return what; }

    /** For Send, whose page picture is missing: the panel offers "Send without screenshot" right there. */
    String atSend() { return "Not sent. " + what + " " + (PHOTO.equals(why.then) ? "Send it without the screenshot." : why.then); }

    /** For the AI, whose step gave no picture: what is wrong, the log's short word for it, and the way that works without one. */
    String forAi() { return "No screenshot: " + what + " (" + log + ") " + (why == Why.TOO_SOON ? "Try again in a second." : "phone.ui_tree reads the screen."); }

    String log() { return log; }
}
