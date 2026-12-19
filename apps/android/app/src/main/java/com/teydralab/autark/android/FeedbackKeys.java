// Owns: what volume up + down together (VolumePair) mean on the screen that shows: on the page it hears the press; while the
// page loads, its feedback form opens once it is up; on the native pairing screens (18.12.2026) the company already on this
// phone opens its feedback form and the pairing waits behind it (MainActivity.feedbackWhilePairing); on every other native
// screen – the first pairing, "can't open its page", a Forget – the native form opens (feedback/FeedbackForm), which needs no
// company. Never: Android, or the keys' timing.
package com.teydralab.autark.android;

final class FeedbackKeys {
    enum To { PAGE, WHEN_LOADED, BEHIND_PAIRING, NATIVE }

    private FeedbackKeys() {}

    /** `setup`: a native screen shows instead of the page; `pairing`: it is a pairing screen; `pageUp`: the page has loaded;
     *  `company`: the current company's link is open, so its page can load. */
    static To to(boolean setup, boolean pairing, boolean pageUp, boolean company) {
        if (!setup) return pageUp ? To.PAGE : To.WHEN_LOADED;
        return pairing && company ? To.BEHIND_PAIRING : To.NATIVE;
    }
}
