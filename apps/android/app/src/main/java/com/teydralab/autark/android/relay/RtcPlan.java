// Owns: when the phone tries the WebRTC way to its page's PC (F25 stage 2, 16.11.2026) – sparing the battery: one try per
// tunnel channel to that PC, and one more after each check() (the app came back, the network changed); a try that fails
// waits for the next of those, never for a timer. A way that carried the page and then ended is tried again after the SEND
// pace of the one waiting rule (phoneuse/Again: 5 s doubling to 60 s, as the iPhone web app's RtcPlan in ui/hosted/rtc.ts;
// Einfach-Runde 2 point 27, was 30 s, 2 min, 10 min) – check() starts that over. A PC that does not answer hello in time
// (RtcWay.HELLO_MS; one that hangs for seconds looks like an older one) gets one more try a moment later (the second step
// of the LINK pace, 2 s – main 6d2d9591), then none on that channel; a PC that says no (off, another version) or that
// ends the try before any offer (it could not guard its WebRTC) gets no further try at once on that channel; a refusal of this phone's key on the data channel ends the tries for the whole connection.
// Never: starts a try itself (PhoneConnection does), keeps a timer, or knows a PC beyond its channel.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.phoneuse.Again;

final class RtcPlan {
    private boolean refused;
    private Object triedOn;
    private Object declinedOn;
    private Object oldOn;
    private boolean checked;
    private long againAt;
    private int lost;

    /** True when a try on channel `a` (the page's tunnel channel) is due now. */
    synchronized boolean due(Object a, long now) {
        if (refused || a == null || a == declinedOn) return false;
        if (a != triedOn || checked) return true;
        return againAt != 0 && now >= againAt;
    }

    /** A try started on `a`. */
    synchronized void started(Object a) {
        triedOn = a;
        checked = false;
        againAt = 0;
    }

    /** The try or way on `a` ended with `outcome` (RtcWay's words); `wasReady` when it had carried the page. */
    synchronized void ended(Object a, String outcome, boolean wasReady, long now) {
        if ("refused".equals(outcome)) { refused = true; return; }
        if ("old".equals(outcome) && a == triedOn && a != oldOn) { oldOn = a; againAt = now + Again.againIn(2, Again.LINK); return; } // a hang of seconds: once more soon
        if ("off".equals(outcome) || "version".equals(outcome) || "old".equals(outcome) || "nooffer".equals(outcome)) { declinedOn = a; return; }
        if (wasReady && a == triedOn) againAt = now + Again.againIn(++lost, Again.SEND);
    }

    /** The app came back or the network changed: one more try is due, and a lost way's pause starts over. */
    synchronized void check() {
        checked = true;
        lost = 0;
    }

    /** Milliseconds until a lost way is tried again (Long.MAX_VALUE: nothing waits). */
    synchronized long nextAgain(long now) {
        return againAt == 0 || refused ? Long.MAX_VALUE : Math.max(0, againAt - now);
    }
}
