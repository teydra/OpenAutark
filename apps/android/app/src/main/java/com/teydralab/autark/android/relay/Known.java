// Owns: which of the phone's PCs are dialed on their kept addresses without the meeting server's word, and when (25.12.2026,
// same Wi-Fi first: the phone lay beside its PC and still waited for the meeting server – until it answered, until it listed
// the PC, until its try had failed). While no server link is up: a PC with an address on one of this phone's own networks at
// once, every other known one as soon as the server is late (it failed last time, or its try runs for SERVER_MS) – so on mobile
// data nothing goes before the server. While the link is up and does not list a PC: on DirectAgain's steps, one count per PC.
// check() (resume, network change), a channel that ended and a new server link start the steps over. No timer of its own: the
// loop asks, and a phone asleep asks nothing.
// Never: dials (PhoneConnection.openDirect does), or decides who answered (the pinned handshake, PeerChannel).
package com.teydralab.autark.android.relay;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

final class Known {
    /** A try to reach the meeting server that runs for this long is late: a known PC on another network is dialed meanwhile too. */
    static final long SERVER_MS = 3_000;
    /** A dial that gave no channel speaks for this long: the tunnel then opens without the same dial once more. */
    static final long MISSED_MS = 5_000;

    private final Map<String, DirectAgain> paces = new ConcurrentHashMap<>();
    /** When a PC was last dialed without a channel. */
    private final Map<String, Long> missed = new ConcurrentHashMap<>();

    /** True when one of `addresses` is on a network this phone is on itself. */
    static boolean near(List<String> addresses) {
        List<int[]> nets = Door.nets.get();
        for (String address : addresses) if (DirectPipe.onNet(address, nets)) return true;
        return false;
    }

    /** Can `fp` be dialed without the server at all: it has a kept address and is not a runtime on this phone itself. */
    static boolean dialable(String fp, List<String> addresses) { return !addresses.isEmpty() && !OnThisPhone.belongs(fp); }

    /** Is `fp` dialed now? `up`: the server link stands, `listed`: and shows the PC (then it is opened the usual way); `late`: the server keeps the phone waiting. */
    boolean due(String fp, List<String> addresses, boolean up, boolean listed, boolean late) {
        if (!dialable(fp, addresses)) return false;
        return up ? !listed && pace(fp).due(Door.nowMs()) : late || near(addresses);
    }

    /** The dial goes out: a check() from now on asks for one more. */
    void begin(String fp) { pace(fp).begin(Door.nowMs()); }

    /** It gave no channel. */
    void failed(String fp) { missed.put(fp, Door.nowMs()); pace(fp).failed(Door.nowMs()); }

    /** Dialed a moment ago without a channel. */
    boolean missed(String fp) {
        Long at = missed.get(fp);
        return at != null && Door.nowMs() - at < MISSED_MS;
    }

    /** The phone came back or its network changed: every PC is due, and what a dial said before no longer counts. */
    void now() { missed.clear(); due(); }

    private void due() { for (DirectAgain pace : paces.values()) pace.now(); }

    /** The channel to `fp` ended: it is due. */
    void now(String fp) { pace(fp).now(); }

    /** A new server link stands: a PC it does not list is due, unless it was dialed a moment ago. */
    void linked() {
        due();
        for (String fp : missed.keySet()) if (missed(fp)) { begin(fp); pace(fp).failed(Door.nowMs()); }
    }

    /** How long until one of `fps` is due. */
    long waitMs(List<String> fps) {
        long wait = Long.MAX_VALUE, now = Door.nowMs();
        for (String fp : fps) wait = Math.min(wait, pace(fp).waitMs(now));
        return wait;
    }

    /** One that was never dialed is due at once. */
    private DirectAgain pace(String fp) { return paces.computeIfAbsent(fp, one -> { DirectAgain fresh = new DirectAgain(); fresh.now(); return fresh; }); }
}
