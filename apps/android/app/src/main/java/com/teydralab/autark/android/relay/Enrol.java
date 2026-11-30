// Owns: the one-time re-enrolment of a phone paired before identity-sync P5 (30.11.2026: it has its token and pins, no
// certificate) – it asks on the first open channel to a PC ({t:'enrol'}, one channel asked at a time; the desktop's
// devices/rendezvous/phone.ts answers), takes the {t:'enrolled', …} answer off that channel (never the page's) and turns
// it, checked (Membership), into the pairing with its certificate, row, company and the company's PCs as its pins. An
// answer with `error`, one that does not check out, or a channel that closed unanswered: the next channel asks again.
// Never: asks once the phone has a certificate, keeps an answer from a channel it did not ask, or stores anything (the
// caller keeps the new pairing).
package com.teydralab.autark.android.relay;

import java.util.List;
import java.util.Map;

final class Enrol {
    private final String myPub;
    /** The channel whose answer is awaited (null: none). */
    private PeerChannel asked;
    /** An answer heard and not yet applied. */
    private Map<String, Object> heard;

    Enrol(byte[] seed) { this.myPub = Crypto.b64url(Crypto.ed25519Public(seed)); }

    /** A channel to a PC is open: a phone without a certificate asks it, unless another asked channel still waits. */
    synchronized void opened(PeerChannel channel, boolean member) {
        if (member || heard != null || (asked != null && !asked.isClosed())) return;
        asked = channel;
        channel.send(Json.map("t", "enrol"));
    }

    /** True when `message` is an enrolment answer (it never goes to the page); an answer without error from the asked channel is kept for apply(). */
    synchronized boolean heard(PeerChannel channel, Map<String, Object> message) {
        if (!"enrolled".equals(message.get("t"))) return false;
        if (channel == null || channel != asked) return true;
        asked = null;
        if (message.get("error") == null) heard = message;
        return true;
    }

    /** The pairing with what the answer gives (certificate, row, company; its PCs as the pins), once; null when there is none or it does not check out. */
    synchronized PhoneConnection.Paired apply(PhoneConnection.Paired paired) {
        Map<String, Object> answer = heard;
        heard = null;
        if (answer == null || paired.company != null) return null;
        Membership company = Membership.of(answer, myPub);
        if (company == null) return null;
        List<PhoneConnection.Pc> pcs = Membership.pcs(answer);
        return new PhoneConnection.Paired(paired.relay, paired.seed, paired.deviceId, paired.token, pcs.isEmpty() ? paired.pcs : pcs, company);
    }
}
