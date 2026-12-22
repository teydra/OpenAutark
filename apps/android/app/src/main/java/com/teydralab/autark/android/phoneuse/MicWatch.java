// Owns: whether Autark's own page records, which a listener in the same app would hear too: from the moment the page is given
// the microphone (PhoneChrome) until the recordings that began then are over – a call, a dictation, a voice message, a meeting,
// whether or not the page says so ('voice.live'). And the moment another recording or a phone call ends, when a microphone
// "Hey Autark" lost is worth asking for at once. Pure (MicWatchTest); TodoButton gives it Android's list and the clock.
// Never: what is recorded, or another app's recording as a reason to stop (Android itself decides who hears then).
package com.teydralab.autark.android.phoneuse;

import java.util.HashSet;
import java.util.Set;

final class MicWatch {
    /** So long after the page got the microphone a new recording is taken for its own. */
    static final long GIVEN_MS = 5_000;
    private long until = Long.MIN_VALUE;
    private Set<Integer> known = new HashSet<>();
    private final Set<Integer> page = new HashSet<>();
    private boolean talking;

    /** The page is given the microphone now. */
    void given(long now) { until = now + GIVEN_MS; }

    /** The page has the microphone, or is about to. */
    boolean page(long now) { return now < until || !page.isEmpty(); }

    /** Android's list of running recordings (session ids) without the bubble's own; true when one of them ended. */
    boolean records(long now, Set<Integer> running) {
        for (int one : running) if (now < until && !known.contains(one)) page.add(one);
        page.retainAll(running);
        boolean ended = !running.containsAll(known);
        known = new HashSet<>(running);
        return ended;
    }

    /** Another app or the page records now: Android gives a listener digital silence meanwhile, and the sound back after it. */
    boolean others() { return !known.isEmpty(); }

    /** Each look: whether a phone or internet call goes on; true when it just ended. */
    boolean call(boolean on) {
        boolean ended = talking && !on;
        talking = on;
        return ended;
    }
}
