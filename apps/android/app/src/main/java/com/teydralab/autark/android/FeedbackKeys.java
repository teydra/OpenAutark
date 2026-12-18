// Owns: what volume up + down together (VolumePair) mean on the screen that shows: on the page it hears the press; while the
// page loads, its feedback page opens once it is up; on the native pairing screens (18.12.2026) the company already on this
// phone opens its feedback page and the pairing waits behind it (MainActivity.feedbackWhilePairing) – without one nobody can
// take the feedback yet, which is said. Everywhere else the keys stay Android's. Never: Android, or the keys' timing.
package com.teydralab.autark.android;

final class FeedbackKeys {
    enum To { PAGE, WHEN_LOADED, BEHIND_PAIRING, NO_COMPANY, ANDROID }

    /** Said on the pairing screens of a phone without a company. */
    static final String NO_COMPANY_TEXT = "Feedback works once this phone is connected to a company.";

    private FeedbackKeys() {}

    /** `setup`: a native screen shows instead of the page; `pairing`: it is a pairing screen; `pageUp`: the page has loaded;
     *  `company`: the current company's link is open, so its page can load. */
    static To to(boolean setup, boolean pairing, boolean pageUp, boolean company) {
        if (!setup) return pageUp ? To.PAGE : To.WHEN_LOADED;
        if (!pairing) return To.ANDROID;
        return company ? To.BEHIND_PAIRING : To.NO_COMPANY;
    }
}
