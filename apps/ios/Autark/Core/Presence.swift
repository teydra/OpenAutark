// Owns: which devices this phone sees online at the meeting server, with their box keys (RelayLink's ready list and presence
// frames): the PCs it pins (key from the app, box signed by that key) and – identity-sync P5, once it registered with protocol 2 –
// the other devices of its company the server shows it ("mates"), as the desktop's relay-client.ts seen(): an entry counts only
// when its key is its fingerprint's (sha256 of the raw key), its box is signed by that key and its certificate is for that key and
// signed by this phone's company key. The pins keep the app's order; mates are in the order they came. Ported from relay/Presence.java.
// My ID: the person's own connection says again whom it pins (keep); whoever is not pinned any more is gone at once.
// Never: takes an unpinned entry without a certificate of this company, or trusts a box its own key did not sign.
import Foundation

final class Presence {
    /// fingerprint → raw Ed25519 key of each pinned PC, in the app's order.
    private var pins: [(String, Bytes)]
    /// The company key whose certificate an unpinned device must show (nil: pins only).
    private let company: String?
    private let lock = NSLock()
    /// Box keys of the devices online now (pinned and mates).
    private var boxes = [String: String]()
    /// Unpinned devices of the company online now: fingerprint → raw key, in the order they came.
    private var mateList = [(String, Bytes)]()

    init(pins: [(String, Bytes)], company: String?) {
        self.pins = pins
        self.company = company
    }

    /// The pinned fingerprints, in the app's order (the hello's `peers`).
    var pinned: [String] { lock.lock(); defer { lock.unlock() }; return pins.map { $0.0 } }

    /// The raw key of a pinned device.
    func key(_ fp: String?) -> Bytes? {
        lock.lock(); defer { lock.unlock() }
        return pins.first(where: { $0.0 == fp })?.1
    }

    /// Pins exactly these from now on.
    func keep(_ pins: [(String, Bytes)]) {
        lock.lock(); defer { lock.unlock() }
        self.pins = pins
        boxes = boxes.filter { had in pins.contains { $0.0 == had.key } || mateList.contains { $0.0 == had.key } }
    }

    /// An online entry {fp, box, boxSig, pub?, cert?}: true when that device is news (it was not online before).
    func seen(_ entry: JSONObject) -> Bool {
        guard let fp = Json.str(entry, "fp") else { return false }
        var pub = key(fp)
        var mate = false
        if pub == nil, let company = company, let key = Json.str(entry, "pub"), key.count <= 64,
           let cert = Proofs.cert(entry["cert"], key: key), cert.company == company,
           let raw = Crypto.fromB64url(key), raw.count == 32, Crypto.fingerprint(raw) == fp {
            pub = raw
            mate = true
        }
        guard let key = pub, let box = Json.str(entry, "box"), RelayLink.boxSigned(pub: key, box: box, boxSig: Json.str(entry, "boxSig")) else { return false }
        lock.lock(); defer { lock.unlock() }
        if mate && !mateList.contains(where: { $0.0 == fp }) { mateList.append((fp, key)) }
        return boxes.updateValue(box, forKey: fp) == nil
    }

    /// `fp` left: true when it was online.
    func gone(_ fp: String?) -> Bool {
        guard let fp = fp else { return false }
        lock.lock(); defer { lock.unlock() }
        mateList.removeAll { $0.0 == fp }
        return boxes.removeValue(forKey: fp) != nil
    }

    func box(_ fp: String?) -> String? {
        guard let fp = fp else { return nil }
        lock.lock(); defer { lock.unlock() }
        return boxes[fp]
    }

    func online(_ fp: String?) -> Bool { box(fp) != nil }

    var any: Bool { lock.lock(); defer { lock.unlock() }; return !boxes.isEmpty }

    /// Unpinned devices of the company online now (fingerprint, raw key), in the order they came.
    var mates: [(String, Bytes)] { lock.lock(); defer { lock.unlock() }; return mateList }

    func clear() { lock.lock(); boxes.removeAll(); mateList.removeAll(); lock.unlock() }
}
