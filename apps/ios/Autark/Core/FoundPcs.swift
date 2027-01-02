// Owns: the PCs of one connection on the public relays, as on Android (FoundPcs): which of them are followed, what shows a PC that this
// iPhone belongs to the company, the word that it was taken out, and waking a PC whose app is closed.
// Never: opens a channel or decides what a goodbye means (PhoneConnection does both).
import Foundation

final class FoundPcs: FoundSide {
    /// How long the helper of a PC that rests may take to answer.
    private static let wakeWithin: TimeInterval = 65

    private let finding: Finding
    /// Something is there to take.
    private let nudge: () -> Void
    /// The PC `fp` carries an entry saying that a device is out; `stored` once it is dealt with. On a thread of its own.
    private let gone: (_ fp: String, _ entry: JSONObject, _ stored: @escaping () -> Void) -> Void
    private let state = NSLock()
    private var found: Found?
    /// Whom `found` follows.
    private var follows = ""
    private var front = true, closed = false

    init(_ finding: Finding, nudge: @escaping () -> Void, gone: @escaping (String, JSONObject, @escaping () -> Void) -> Void) {
        self.finding = finding
        self.nudge = nudge
        self.gone = gone
    }

    /// What the connection uses now, following the PCs of `paired`; nil once closed.
    func now(_ paired: Paired) -> Found? {
        state.guarded {
            guard !closed, let seed = Crypto.fromB64url(paired.seed), seed.count == 32 else { return nil }
            if let old = found, old.isClosed { // a newer connection with the same device key took the relays: they come back once it ended
                if finding.follows(old.key) { return nil }
                found = nil
            }
            let begins = found == nil
            let way = found ?? Found(finding, seed: seed, side: self)
            if begins {
                found = way
                way.looking(front)
            }
            let row = paired.company?.row
            let wanted = paired.pcs.map { $0.publicKey }.joined(separator: " ") + "|" + (row.map { Json.write($0) } ?? "")
            if begins || wanted != follows {
                follows = wanted
                let rows = row.map { [Find.Fields(any: $0)] }
                way.follow(paired.pcs.map { Found.Peer(key: $0.publicKey, phone: false, rows: rows) })
                if begins { for pc in paired.pcs { way.need(pc.fingerprint) } }
            }
            return way
        }
    }

    func front(_ inFront: Bool) {
        let way = state.guarded { () -> Found? in
            front = inFront
            return found
        }
        way?.looking(inFront)
    }

    func close() {
        let way = state.guarded { () -> Found? in
            closed = true
            defer { found = nil }
            return found
        }
        way?.close()
    }

    // MARK: FoundSide

    func ready(_ fp: String) { nudge() }

    func word(_ fp: String, _ word: Find.Fields, _ stored: @escaping () -> Void) {
        switch word["w"]?.text {
        case "gone":
            guard let entry = word["entry"]?.object?.any else { return stored() }
            spawn("found-gone") { [gone] in gone(fp, entry, stored) }
        case "text":
            break // not shown on the iPhone yet: unconfirmed, so that the sender keeps it
        default:
            stored()
        }
    }

    /// Whether `entry` takes out the device `own`, signed by another device; whether that one may, the caller knows.
    static func removes(_ entry: JSONObject, own: String) -> Bool {
        guard Json.str(entry, "key") == own, let by = Json.str(entry, "by"), by != own, let sig = Json.str(entry, "sig"),
              let at = entry["at"] as? Double, at == at.rounded(), at >= 0, at <= 9_007_199_254_740_991 else { return false }
        return Proofs.signedBy(by, "wf-removed-v1|\(own)|\(Int64(at))|\(by)", sig)
    }

    // MARK: waking

    /// Wakes the PC whose helper key is `wakePub`. `before`: why it did not go over the meeting server; thrown again when nobody answers here.
    func wake(_ wakePub: String?, name: String, seed: Bytes, before: Error) throws {
        guard let wakePub = wakePub, let key = Crypto.fromB64url(wakePub), key.count == 32, let way = state.guarded({ found }) else { throw before }
        let helper = Crypto.fingerprint(key), nonce = Crypto.b64url(Crypto.random(18)), said = Future<String?>()
        way.wake(key, { topic in Find.Fields(any: Wake.body(seed: seed, wakeFp: helper, box: topic, at: way.wall(), nonce: nonce)) },
                 { _ = said.complete($0) })
        switch (try? said.get(timeout: FoundPcs.wakeWithin)) ?? nil {
        case "got"?: return
        case "closed"?: throw Wake.refused(name)
        default: throw before
        }
    }
}
