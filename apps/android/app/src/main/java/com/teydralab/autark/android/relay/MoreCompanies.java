// Owns: the phone's question for its account's other companies, so one created or joined on the PC later needs no new
// pairing: {t:'companies', have} goes to each pinned PC once when its channel opens and again when the app comes to the
// front, one PC at a time (two PCs must not both let the phone into the same company). `have` names the companies this
// phone has or was told to forget. The {t:'companies', companies} answer is taken off the asked channel only (never the
// page's); each grant in it must certify this phone's key by itself (RemotePair.Accepted.include). Which company admits
// the phone is that company's own decision on the PC (remote/service.ts linkPhone). A PC without this answer stays silent:
// after WAIT_MS the next one is asked.
// Never: asks without `have` (the caller knows the list; it is empty-handed after a find until the caller stored it), or stores.
package com.teydralab.autark.android.relay;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class MoreCompanies {
    static final long WAIT_MS = 20_000;
    private final String myPub;
    /** Open channels not asked since they opened or the app came to the front. */
    private final Set<PeerChannel> due = new LinkedHashSet<>();
    private List<String> have;
    private PeerChannel asked;
    private long askedAt;
    private Object heard;

    MoreCompanies(byte[] seed) { this.myPub = Crypto.b64url(Crypto.ed25519Public(seed)); }

    /** The companies the question names; null: do not ask. True when that changed. */
    synchronized boolean have(List<String> companies) {
        List<String> next = companies == null ? null : new ArrayList<>(companies);
        boolean changed = next == null ? have != null : !next.equals(have);
        have = next;
        return changed;
    }

    /** These channels are asked (again), one after the other. */
    synchronized void due(List<PeerChannel> channels) { due.removeIf(PeerChannel::isClosed); due.addAll(channels); }

    /** Asks the next channel when no question is open. Connection thread: the send runs outside the lock the app's main thread takes. */
    void ask(long now) {
        PeerChannel next = null;
        Map<String, Object> question;
        synchronized (this) {
            if (have == null || heard != null || (asked != null && !asked.isClosed() && now - askedAt < WAIT_MS)) return;
            asked = null;
            for (Iterator<PeerChannel> it = due.iterator(); next == null && it.hasNext(); it.remove()) {
                PeerChannel channel = it.next();
                if (!channel.isClosed()) next = channel;
            }
            if (next == null) return;
            asked = next;
            askedAt = now;
            question = Json.map("t", "companies", "have", new ArrayList<Object>(have));
        }
        next.send(question);
    }

    /** True when `message` is an answer (it never goes to the page); the asked channel's is kept for take(). */
    synchronized boolean heard(PeerChannel channel, Map<String, Object> message) {
        if (!"companies".equals(message.get("t"))) return false;
        if (channel == null || channel != asked) return true;
        asked = null;
        heard = message.get("companies");
        return true;
    }

    /** The pairings an answer gave, once: each with this phone's key, its own id and PCs. */
    synchronized List<PhoneConnection.Paired> take(PhoneConnection.Paired paired) {
        Object grants = heard;
        heard = null;
        List<PhoneConnection.Paired> out = new ArrayList<>();
        if (grants == null || paired.company == null) return out;
        RemotePair.Accepted answer = new RemotePair.Accepted(paired.deviceId, paired.company, paired.pcs);
        answer.include(grants, myPub);
        for (RemotePair.Accepted extra : answer.companies) out.add(new PhoneConnection.Paired(paired.relay, paired.seed, extra.deviceId, extra.pcs, extra.company));
        if (!out.isEmpty()) have = null; // the next PC hears the longer list, not this one
        return out;
    }
}
