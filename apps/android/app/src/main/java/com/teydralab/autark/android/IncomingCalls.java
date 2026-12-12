// The native ring lifetime is independent of where the call is shown (card, expanded screen or shade). A Decline silences
// the ring at once but is only final when the PC answered it: until then the ring stays, and a send that got lost leaves it
// there to tap again. Pure Java, so a host test pins it. Main thread only.
package com.teydralab.autark.android;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class IncomingCalls<T> {
    /** NONE: it rings. SENDING: declined here, the PC has not answered. FAILED: the decline got lost; Decline sends it again. */
    enum Decline { NONE, SENDING, FAILED }

    /** Sends calls.decline for `id`; answers true when the PC ended the ring (or says it is over), false when nothing
     *  arrived. A late true after a timeout's false still counts. */
    interface Wire { void decline(String id, Answer answer); }
    interface Answer { void over(boolean yes); }

    /** What the surfaces do: `changed` redraws, `over` closes them all. */
    interface Surfaces { void changed(String id); void over(String id); }

    private static final class Entry<T> {
        final T call;
        final long ends;
        Decline decline = Decline.NONE;
        int attempt;
        Entry(T call, long ends) { this.call = call; this.ends = ends; }
    }

    private final Map<String, Entry<T>> rings = new LinkedHashMap<>();
    /** Rings the person declined on a notice while this process did not hold them (Android killed the app): when the ring comes back
     *  (calls.live after the reconnect) it enters as a lost decline, which the restore sends again – it never rings. */
    private final java.util.Set<String> declinedEarly = new java.util.LinkedHashSet<>();

    boolean add(String id, T call, long now, long left) {
        if (left <= 0 || rings.containsKey(id)) return false;
        Entry<T> entry = new Entry<>(call, now + left);
        if (declinedEarly.remove(id)) entry.decline = Decline.FAILED;
        rings.put(id, entry);
        return true;
    }

    /** The person said no to a ring this process does not hold (yet): it comes in already declined, to be sent again. */
    void declineEarly(String id) { declinedEarly.add(id); }

    /** The ring's time is over: the early decline is no longer needed. */
    void forgetEarly(String id) { declinedEarly.remove(id); }

    long left(String id, long now) {
        Entry<T> entry = rings.get(id);
        return entry == null ? 0 : Math.max(0, entry.ends - now);
    }

    T get(String id, long now) {
        Entry<T> entry = rings.get(id);
        return entry != null && now < entry.ends ? entry.call : null;
    }

    T latest(long now) {
        T shown = null;
        for (Entry<T> entry : rings.values()) if (now < entry.ends) shown = entry.call;
        return shown;
    }

    T remove(String id) {
        Entry<T> entry = rings.remove(id);
        return entry == null ? null : entry.call;
    }
    List<String> ids() { return new ArrayList<>(rings.keySet()); }

    Decline declineOf(String id) {
        Entry<T> entry = rings.get(id);
        return entry == null ? Decline.NONE : entry.decline;
    }

    /** The person said no. False: no such ring any more, or its decline is on the way already. */
    boolean decline(String id, long now, Wire wire, Surfaces surfaces) {
        Entry<T> entry = rings.get(id);
        if (entry == null || now >= entry.ends || entry.decline == Decline.SENDING) return false;
        entry.decline = Decline.SENDING;
        int attempt = ++entry.attempt;
        surfaces.changed(id);
        wire.decline(id, (over) -> {
            if (rings.get(id) != entry) return; // the ring ended meanwhile
            if (over) { surfaces.over(id); return; }
            if (entry.decline != Decline.SENDING || entry.attempt != attempt) return; // an older send's late failure
            entry.decline = Decline.FAILED;
            surfaces.changed(id);
        });
        return true;
    }

    /** Back on the link: of the rings known when the PC was asked, those it no longer rings. */
    static List<String> gone(Collection<String> asked, Collection<String> ringing) {
        List<String> gone = new ArrayList<>(asked);
        gone.removeAll(ringing);
        return gone;
    }
}
