// Owns: the tunnels whose place a direct channel took (24.12.2026: a call that was running when the phone moved from the tunnel
// to a direct way ended with "not reachable", in both directions). Such a tunnel takes nothing new – the page, the app and the
// device use the newest channel – and stays only for what still belongs to it: at least GRACE_MS, because until the device has
// checked this phone's proof on the new way it goes on sending on the tunnel, and what it sent is still on its way; then until
// no call runs on it any more, either way (PageLink.whenQuiet); at most LIMIT_MS. The device's end of a link between two PCs does the
// same (desktop runtime/devices/mesh-direct.ts).
// When the direct channel ends while a tunnel is held here, the page does not go back to it: the device answers on its newest
// channel, and that is the dead one until it notices. A tunnel opened anew is its newest at once.
// A held tunnel costs nothing by itself: no pings, no timer in the loop, nothing that keeps the phone awake.
// 25.12.2026: a direct channel that owed an answer and got its place taken (PhoneConnection.standIns) stays here the same way.
// Never: chooses the page's channel (PcLinks) or opens one (PhoneConnection).
package com.teydralab.autark.android.relay;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

final class Leaving {
    /** The least a replaced tunnel stays: as long as a device keeps its own end of one (mesh-direct.ts GRACE_MS). */
    static final long GRACE_MS = 15_000;
    /** The longest it stays for a call: one may still come at the end of the grace, and so long a device waits for a phone's slowest answer, a recording (desktop runtime/secrets/input-sequence.ts RECORD_WAIT_MS). */
    static final long LIMIT_MS = GRACE_MS + 200_000;
    /** Those in use (host tests shorten them). */
    static volatile long graceMs = GRACE_MS, limitMs = LIMIT_MS;

    private final PageLink calls;
    /** Each held tunnel with the device it goes to. */
    private final Map<PeerChannel, String> held = new ConcurrentHashMap<>();

    Leaving(PageLink calls) { this.calls = calls; }

    /** A newer channel to `fp` took the place of `tunnel`. */
    void hold(String fp, PeerChannel tunnel) {
        held.put(tunnel, fp);
        if (tunnel.isClosed()) { held.remove(tunnel); return; } // it ended just before: ended() did not find it
        RelayLink.LATER.schedule(() -> { if (held.containsKey(tunnel)) calls.whenQuiet(tunnel, () -> close(tunnel)); }, graceMs, TimeUnit.MILLISECONDS);
        RelayLink.LATER.schedule(() -> calls.afterWrites(() -> close(tunnel)), limitMs, TimeUnit.MILLISECONDS);
    }

    /** `channel` ended, whoever ended it. */
    void ended(PeerChannel channel) { held.remove(channel); }

    /** Tunnels to devices that are not in `order` any more end now, as their channels do (PcLinks.prune). */
    void prune(List<String> order) {
        for (Map.Entry<PeerChannel, String> each : held.entrySet()) if (!order.contains(each.getValue())) close(each.getKey());
    }

    /** The device `fp` was taken off the list: its tunnels end now. */
    void drop(String fp) { for (Map.Entry<PeerChannel, String> each : held.entrySet()) if (each.getValue().equals(fp)) close(each.getKey()); }

    /** The connection ends: every held tunnel with it. */
    void closeAll() { for (PeerChannel each : new ArrayList<>(held.keySet())) close(each); }

    private void close(PeerChannel tunnel) { if (held.remove(tunnel) != null) tunnel.close(); }
}
