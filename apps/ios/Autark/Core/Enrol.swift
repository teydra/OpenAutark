// Owns: the one-time re-enrolment of a phone paired before identity-sync P5 (it has its id and pins, no certificate) – it asks on the
// first open channel to a device ({t:'enrol'}, one channel asked at a time; the desktop's devices/rendezvous/phone.ts answers), takes
// the {t:'enrolled', …} answer off that channel (never the page's) and turns it, checked (Membership), into the pairing with its
// certificate, row, company and the company's PCs as its pins. An answer with `error`, one that does not check out, or a channel that
// closed unanswered: the next channel asks again. Ported from relay/Enrol.java.
// Never: asks once the phone has a certificate, keeps an answer from a channel it did not ask, or stores anything (the caller keeps the new pairing).
import Foundation

final class Enrol {
    private let myPub: String
    private let lock = NSLock()
    /// The channel whose answer is awaited (nil: none).
    private var asked: PeerChannel?
    /// An answer heard and not yet applied.
    private var heard: (pc: String, message: JSONObject)?

    init(seed: Bytes) { myPub = Crypto.b64url(Crypto.ed25519Public(seed: seed)) }

    /// A channel to a device is open: a phone without a certificate asks it, unless another asked channel still waits.
    func opened(_ channel: PeerChannel, member: Bool) {
        lock.lock()
        if member || heard != nil || (asked.map { !$0.isClosed } ?? false) { lock.unlock(); return }
        asked = channel
        lock.unlock()
        channel.send(["t": "enrol"])
    }

    /// True when `message` is an enrolment answer (it never goes to the page); an answer without error from the asked channel is kept for apply().
    func heard(_ channel: PeerChannel?, _ fp: String, _ message: JSONObject) -> Bool {
        if message["t"] as? String != "enrolled" { return false }
        lock.lock(); defer { lock.unlock() }
        guard let channel = channel, channel === asked else { return true }
        asked = nil
        if message["error"] == nil { heard = (fp, message) }
        return true
    }

    /// The pairing with what the answer gives, once. A list from phoneUse.attach takes precedence over the grant's snapshot.
    func apply(_ paired: Paired, keepingPcs: Bool) -> Paired? {
        lock.lock(); let answer = heard; heard = nil; lock.unlock()
        // The company list may have changed between hearing the answer and applying it.
        guard let answer = answer, paired.company == nil, paired.pcs.contains(where: { $0.fingerprint == answer.pc }),
              let company = Membership.of(answer.message, myPub: myPub) else { return nil }
        let pcs = keepingPcs ? paired.pcs : Membership.pcs(answer.message)
        return Paired(relay: paired.relay, seed: paired.seed, deviceId: paired.deviceId, pcs: pcs.isEmpty ? paired.pcs : pcs, company: company)
    }
}
