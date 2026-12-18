// Owns: for an interface older than 18.12.2026, whose feedback was a page of its settings (a newer one says 'feedback.closed'):
// when it has left that page backwards while a pairing waits behind it (MainActivity.visited): by a step
// back in its history, which lands only after Back was answered – the system's Back and the Back in the page's own header
// alike –, or, in an older interface, by opening the settings list. Going on from there (an accepted call, a notice's
// chat) is no Back. Never: Android, or the pairing itself.
package com.teydralab.autark.android;

final class FeedbackLeft {
    private static final String SETTINGS = "#/settings", FEEDBACK = SETTINGS + "/feedback";
    private boolean open;
    private int openAt;

    /** A page loads anew: nothing is open on it yet. */
    void pageLoads() { open = false; }

    /** The page reached `url`, the entry `at` of its history. True: the feedback page was just left backwards. */
    boolean visited(String url, int at) {
        int hash = url == null ? -1 : url.indexOf('#');
        String place = hash < 0 ? "" : url.substring(hash);
        boolean was = open;
        open = place.startsWith(FEEDBACK);
        boolean back = was && !open && (at < openAt || place.equals(SETTINGS));
        if (open) openAt = at;
        return back;
    }
}
