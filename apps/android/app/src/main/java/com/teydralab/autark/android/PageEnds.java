// Owns: where the app opens its page again after the page's process ended (MainActivity.rendererGone). The first time it is the
// place the person was at. When the process ends there again within AGAIN_MS, that place is what ends it – a mini-app or a
// dashboard in it takes the whole page along, because a WebView has one process for all its frames – and the app opens its
// start page instead. When even that goes on ending, each further try waits PAUSE_MS. An end behind another app counts for none of
// this: Android itself ends the page there when the phone is short of memory, so the place stays and only its opening may wait.
// Pure, so a host test pins it (PhoneRoutesTest). Never: opens a page (MainActivity does).
package com.teydralab.autark.android;

import java.util.HashMap;
import java.util.Map;

final class PageEnds {
    /** An end at the same place within this time counts as the same trouble. */
    static final long AGAIN_MS = 60_000;
    static final long PAUSE_MS = 5_000;
    /** The start page may end this often within AGAIN_MS before a try waits. */
    static final int AT_ONCE = 2;

    /** Each place's last end; the start page has its own count. */
    private final Map<String, Long> ended = new HashMap<>();
    private int starts;
    private long lastStart;
    private boolean endedBehind;
    private long lastBehind;

    /** The place to open after an end at `place` (null: the start page), at `now` in milliseconds. */
    String next(String place, long now) {
        ended.values().removeIf(at -> now - at > AGAIN_MS);
        if (place == null) {
            starts = starts > 0 && now - lastStart <= AGAIN_MS ? starts + 1 : 1;
            lastStart = now;
            return null;
        }
        return ended.put(place, now) == null ? place : null;
    }

    /** An end while the app is behind: whether its page opens again now. Ended there within AGAIN_MS before, it rests until the person is back. */
    boolean openBehind(long now) {
        boolean again = endedBehind && now - lastBehind <= AGAIN_MS;
        endedBehind = true;
        lastBehind = now;
        return !again;
    }

    /** How long that opening waits. */
    long pause(String place) { return place == null && starts > AT_ONCE ? PAUSE_MS : 0; }
}
