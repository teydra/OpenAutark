// Owns: the phone's channels to the PCs of its company (B-084 M1) – one per pinned PC that is online, at most CAP – with
// the pause before a failed PC is tried again (PhoneConnection.backoff per PC, the one waiting rule phoneuse/Again: the
// FRONT pace only while the app is in front and no channel serves the page, else the LINK pace – Einfach-Runde 2 point 27,
// was a minute after five steps; 29.11.2026: also after a channel that ended within 5 s of opening – the LINK pace, one
// more step for each in a row – so a tunnel that keeps dying is not redialled every second, each time with the page's
// whole state asked again; 1.12.2026: a PC coming online again – as after each new server link of this phone – keeps
// that pause, only check() ends it) and which one the
// page uses (owner 27.11.2026: no PC picker, every PC is the same): the first channel that is up, in the phone's order;
// the page stays on it for as long as it is open, and when it drops the page goes to the next open one at once. A PC
// that refused the page (refuse) is passed over for as long as another linked PC has not refused – each PC
// refuses at most once per connection, so the page never circles; with every linked PC refused, the page stays where
// it is (it says 'Not paired'). 11.12.2026: a linked PC that is BEHIND – its welcome names a lower link protocol than
// another linked PC's, the number the PCs' own version floor (desktop runtime/devices/floor.ts) is measured in – is passed
// over the same way, also when the page already sits on it (a laptop that updates later than the other PCs must not keep
// the phone out of the company: it still links and serves the page, with a page that says 'behind'); with every linked
// PC at the same protocol nothing changes. One rule: each linked PC ranks refused (2), else behind (1), else 0; the page goes to
// the first PC of the best rank and stays on its PC while that rank is the best. A PC's rank changes only when a channel
// comes or goes or the PC refuses (once), so the page never circles. One exception to the rank: a ring is answered on the
// PC that rang – the page is pinned to it (want) for PIN_MS: it goes there as soon as that PC's channel is open – also one
// that comes back after a link flap, and also when that PC is behind – and stays while the pin holds, unless that PC
// refused the page while another did not; a pin never blocks the page (no open channel to that PC: the page rides the
// rank). 7.1.7, the same for a running live voice, ahead of a ring's pin: its session is held by the PC it began on, and what
// that PC tells the voice reaches only a page there – so while the voice runs (held) the page comes back to that PC as soon
// as its channel is open again.
// Never: opens or closes a channel itself (PhoneConnection does), or knows what a channel is beyond "closed".
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.phoneuse.Again;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Predicate;

final class PcLinks<C> {
    /** Channels kept at once: idle tunnels over the one meeting-server socket, a handful of bytes each per ping. */
    static final int CAP = 8;
    /** A channel that ends sooner than this after it opened counts as a failure (the same 5 s as the desktop UI's connection.ts). */
    static final long SHORT_LIVED_MS = 5_000;

    private final Predicate<C> closed;
    private final Map<String, C> channels = new LinkedHashMap<>();
    private final Map<String, Integer> fails = new HashMap<>();
    private final Map<String, Long> retryAt = new HashMap<>();
    /** The link protocol each PC named in its welcome (0: not known – host tests that name none). */
    private final Map<String, Integer> protocols = new HashMap<>();
    /** Channels that ended within SHORT_LIVED_MS of opening, in a row, per PC. */
    private final Map<String, Integer> flaps = new HashMap<>();
    /** The channel last opened to each PC and when. */
    private final Map<String, Life> lives = new HashMap<>();

    private final class Life {
        final C channel;
        final long at;
        Life(C channel, long at) { this.channel = channel; this.at = at; }
    }
    private final Set<String> refused = new HashSet<>();
    private String used;
    /** The PC the page is pinned to (want) and until when (ms, pinNow's clock); null: none. */
    private String wanted;
    private long wantedUntil;
    /** The page's live voice (its chat) and the PC it began on; null: none runs. */
    private String voice;
    private String holder;

    PcLinks(Predicate<C> closed) { this.closed = closed; }

    /** `fp` refused the page; true when that is news (null: no PC, nothing changes). */
    synchronized boolean refuse(String fp) { return fp != null && refused.add(fp); }

    /** A new channel to `fp`. */
    synchronized void put(String fp, C channel) { put(fp, channel, System.currentTimeMillis()); }

    /** A new channel to `fp`, opened at `now`, to a PC whose protocol is not known. */
    synchronized void put(String fp, C channel, long now) { put(fp, channel, now, 0); }

    /** A new channel to `fp`, opened at `now`, to a PC whose welcome named link protocol `protocol` (PeerChannel.peerProtocol). */
    synchronized void put(String fp, C channel, long now, int protocol) {
        channels.put(fp, channel);
        protocols.put(fp, protocol);
        fails.remove(fp);
        retryAt.remove(fp);
        lives.put(fp, new Life(channel, now));
    }

    /**
     * The channel `channel` to `fp` ended at `now` (its listener calls this before the loop prunes it). One that ended within
     * SHORT_LIVED_MS of opening is a failure like a refused open: the next one waits the LINK pace of the one waiting rule
     * (phoneuse/Again: 1, 2, 4, 8, 16, 30 s, one more step for each in a row; main had its own 1, 2, 5, 15, 30 s table), so a
     * PC whose channels keep dying is not redialled – with the page asking for its whole state each time – once a second.
     * A channel that held longer, or that a better one replaced, starts the steps over.
     */
    synchronized void ended(String fp, C channel, long now) {
        Life life = lives.get(fp);
        if (life == null || life.channel != channel) return; // replaced (a direct channel took the tunnel's place) or counted
        lives.remove(fp);
        if (now - life.at >= SHORT_LIVED_MS) { flaps.remove(fp); return; }
        int count = flaps.merge(fp, 1, Integer::sum);
        retryAt.put(fp, now + Again.againIn(count, Again.LINK));
    }

    /** Opening a channel to `fp` failed: it waits its backoff before the next try – short only while the app is in front and
     *  no channel serves the page (the person waits for it); while one does, a PC that keeps failing waits the LINK pace. */
    synchronized void failed(String fp, long now, boolean front) {
        int count = fails.merge(fp, 1, Integer::sum);
        retryAt.put(fp, now + PhoneConnection.backoff(count - 1, front && live() == 0));
    }

    /** Forgets closed channels; returns the open ones of PCs that are no longer pinned (the caller closes them). */
    synchronized List<C> prune(List<String> pinned) {
        List<C> gone = new ArrayList<>();
        for (String fp : new ArrayList<>(channels.keySet())) {
            C channel = channels.get(fp);
            if (closed.test(channel)) channels.remove(fp);
            else if (!pinned.contains(fp)) { channels.remove(fp); gone.add(channel); }
        }
        return gone;
    }

    /** The PCs in `order` to open a channel to now: online, without one, due, and within CAP. */
    synchronized List<String> toOpen(List<String> order, Predicate<String> online, long now) {
        List<String> out = new ArrayList<>();
        int room = CAP - live();
        for (String fp : order) {
            if (out.size() >= room) break;
            Long at = retryAt.get(fp);
            if (live(fp) || !online.test(fp) || (at != null && at > now)) continue;
            out.add(fp);
        }
        return out;
    }

    /** Milliseconds until the next failed PC is due (Long.MAX_VALUE when none waits). */
    synchronized long nextRetry(long now) {
        long next = Long.MAX_VALUE;
        for (long at : retryAt.values()) if (at > now) next = Math.min(next, at - now);
        return next;
    }

    /** The app came back or the network changed: every failed PC is due again, its backoff and flap pause start over. */
    synchronized void retryNow() { fails.clear(); retryAt.clear(); flaps.clear(); }

    /**
     * A PC came online at the meeting server – which every PC does again each time this phone's own server link registers
     * anew. A PC whose open failed is due at once; one whose channels keep dying within SHORT_LIVED_MS keeps its flap pause
     * and step. F25 p14 (1.12.2026, relay-only): 39 tunnels in 116 s, each reopened 52–497 ms after the last one ended –
     * the flap pause never held, because presence(true) after each re-registration cleared it (retryNow) and the page then
     * asked for its whole state again (MBs through the relay) on every new tunnel.
     */
    synchronized void cameOnline() {
        fails.clear();
        retryAt.keySet().removeIf(fp -> !flaps.containsKey(fp));
    }

    /** The clock a pin runs on (ms): it only goes forward, also when the phone's time is set. Never compared with another clock. */
    private static long pinNow() { return System.nanoTime() / 1_000_000; }

    /** Pins the page to `fp` for `ms` from now (want). */
    void wantFor(String fp, long ms) { want(fp, pinNow() + ms); }

    /** The page is pinned to `fp` until `until` – a ring is answered on the PC that rang. At each pick the page rides it when its
     *  channel is open (a channel that comes back after a flap takes the page again); after `until` the pin is gone and the
     *  page never jumps, in the middle of something else. */
    synchronized void want(String fp, long until) { wanted = fp; wantedUntil = until; }

    /** The page's live voice runs in this chat (null: none any more). The PC the page is on as one begins holds it; the page telling
     *  the same voice again (it does at each return to the screen, also from another PC) changes nothing. */
    synchronized void held(String chat) {
        if (java.util.Objects.equals(voice, chat)) return;
        voice = chat;
        holder = chat == null ? null : used;
    }

    /** Settles the page's PC (see the header) and returns its channel, or null when none is up. */
    synchronized C pick(List<String> order) { return pick(order, pinNow()); }

    /** The same at `now` (the clock the pin runs on). */
    synchronized C pick(List<String> order, long now) {
        int newest = 0; // the highest link protocol among the linked PCs: a PC below it is behind
        for (String fp : order) if (live(fp)) newest = Math.max(newest, protocol(fp));
        int best = Integer.MAX_VALUE;
        for (String fp : order) if (live(fp)) best = Math.min(best, rank(fp, newest));
        if (wanted != null && now >= wantedUntil) wanted = null;
        // A whole group can be removed at once. The first close must not move the page to another one awaiting its close.
        for (String fp : new String[] { holder, wanted }) if (fp != null && order.contains(fp) && live(fp) && (!refused.contains(fp) || best == 2)) { used = fp; return channels.get(fp); }
        if (used != null && order.contains(used) && live(used) && rank(used, newest) == best) return channels.get(used); // the page stays on an open channel
        used = null;
        for (String fp : order) if (live(fp) && rank(fp, newest) == best) { used = fp; break; }
        return used == null ? null : channels.get(used);
    }

    /** 0 is best: refused is 2 (the page cannot work there at all – every refusing PC alike, so a page that says 'Not paired'
     *  stays put), else behind is 1. */
    private int rank(String fp, int newest) {
        return refused.contains(fp) ? 2 : protocol(fp) < newest ? 1 : 0;
    }

    private int protocol(String fp) { return protocols.getOrDefault(fp, 0); }

    /** The page's channel now (open), or null. */
    synchronized C used() { return used != null && live(used) ? channels.get(used) : null; }

    /** The page's PC now, or null. */
    synchronized String usedPc() { return used != null && live(used) ? used : null; }

    /** True when the channel to `fp` is open. */
    synchronized boolean live(String fp) {
        C channel = channels.get(fp);
        return channel != null && !closed.test(channel);
    }

    /** Open channels. */
    synchronized int live() {
        int count = 0;
        for (C channel : channels.values()) if (!closed.test(channel)) count++;
        return count;
    }

    /** Every channel kept (stop() closes them). */
    synchronized List<C> all() { return new ArrayList<>(channels.values()); }

    /** The open channel to this PC, or null. */
    synchronized C open(String fp) { return live(fp) ? channels.get(fp) : null; }
}
