// Owns: the data of a pairing (one PC as the phone keeps it, what pairing gives the phone) and the static half of PhoneConnection –
// pairing a new phone key with the company a code names (identity-sync P5: a Company ID or My ID; RelayLink.find checks each
// device's certificate, RemotePair runs the request – the devices found are asked in order until one answers, a stale entry does not
// end the search), the pairing it keeps (its id, the company's PCs from the grant as pins, the certificate, row and company),
// reading the pinned PCs back from storage or phoneUse.attach (with their direct addresses), whether two lists pin the same PCs, and
// the order the phone dials in (its pins, then the company's unpinned devices as the fallback). Ported from relay/PhonePairing.java
// and PhoneConnection.java's data classes. iPhone (as the iPhone web app's pair.ts): the phone locks while the person walks to the
// other device and iOS ends its socket – the wait for Accept registers the same key again and asks remote3 for the same session
// (at most waitReconnects times), and says honestly when the other device no longer knows the request.
// Never: keeps state, stores anything, or reaches a device outside the pairing request.
import Foundation

/// One PC of the company as the phone keeps it.
public struct Pc: Equatable {
    public let fingerprint: String
    public let publicKey: String
    public let name: String
    public let deviceId: String
    /// The PC's peer listener addresses (http(s) base URLs, at most 8): the direct way dials `<address>/peer/phone`, the tunnel is the way back.
    public let addresses: [String]

    public init(fingerprint: String, publicKey: String, name: String?, deviceId: String?, addresses: [String] = []) {
        self.fingerprint = fingerprint
        self.publicKey = publicKey
        self.name = name ?? "PC"
        self.deviceId = deviceId ?? ""
        self.addresses = addresses
    }
}

/// What pairing gives the phone (kept in the keychain by the caller). identity-sync P8: no token – the link names the phone.
public struct Paired: Equatable {
    public let relay: String
    public let seed: String
    public let deviceId: String
    public let pcs: [Pc]
    /// P5: the certificate, row and company (Membership); nil for a phone paired before until it re-enrolled (Enrol).
    public let company: Membership?

    public init(relay: String, seed: String, deviceId: String, pcs: [Pc], company: Membership? = nil) {
        self.relay = relay; self.seed = seed; self.deviceId = deviceId; self.pcs = pcs; self.company = company
    }

    /// The PCs as JSON (app storage).
    public var pcsJson: String {
        let rows: [Any] = pcs.map { pc in
            var row: JSONObject = ["fingerprint": pc.fingerprint, "publicKey": pc.publicKey, "name": pc.name, "deviceId": pc.deviceId]
            if !pc.addresses.isEmpty { row["addresses"] = pc.addresses as [Any] }
            return row
        }
        return Json.write(rows)
    }

    /// PCs from storage JSON or from phoneUse.attach's `pcs` (keys fingerprint, publicKey, name, deviceId); bad rows are skipped.
    public static func pcsOf(_ value: Any?) -> [Pc] { PhonePairing.pcsOf(value) }

    public func withPcs(_ next: [Pc]) -> Paired { Paired(relay: relay, seed: seed, deviceId: deviceId, pcs: next, company: company) }
}

/// A pairing in progress; cancel() ends it (the other device hears it).
public final class Pairing {
    private let lock = NSLock()
    private var cancelledFlag = false
    private var link: RelayLink?
    private var found: RelayLink.Found?
    private var exchange: RemotePair?

    public init() {}

    /// Returns at once; the other device hears it on a thread of its own.
    public func cancel() {
        lock.lock(); cancelledFlag = true; lock.unlock()
        spawn("autark-pair-cancel") { self.end() }
    }

    /// Closes the link; after cancel() only when the device asked was told (≤ 3 s), else an Accept there would still add this phone.
    fileprivate func end() {
        lock.lock(); let asked = cancelledFlag ? exchange : nil; let current = link; lock.unlock()
        asked?.cancel()
        current?.close() // the one from before the cancel: a link made meanwhile is the pairing thread's to close
    }

    /// The pairing thread's end. A cancel that met a link already lost goes out once more over a fresh one.
    fileprivate func finish(fresh: () throws -> (RelayLink, RelayLink.Found)) {
        end()
        lock.lock(); let asked = cancelledFlag ? exchange : nil; lock.unlock()
        if let asked = asked, asked.untold, let (next, target) = try? fresh() {
            attach(next)
            finds(target)
            asked.cancel()
            next.close()
        }
        lock.lock(); exchange = nil; link = nil; found = nil; lock.unlock()
    }

    public var cancelled: Bool { lock.lock(); defer { lock.unlock() }; return cancelledFlag }

    /// The app came back to the front while the code is shown: a dead meeting-server socket ends now (one ping, 2 s), so the wait
    /// registers again at once instead of after its own timeout.
    public func resumed() { lock.lock(); let current = link; lock.unlock(); current?.probe() }

    fileprivate func attach(_ link: RelayLink) { lock.lock(); self.link = link; lock.unlock() }
    fileprivate func finds(_ found: RelayLink.Found) { lock.lock(); self.found = found; lock.unlock() }
    fileprivate func asks(_ exchange: RemotePair) { lock.lock(); self.exchange = exchange; lock.unlock() }
    fileprivate var current: (link: RelayLink, found: RelayLink.Found)? {
        lock.lock(); defer { lock.unlock() }
        guard let link = link, let found = found else { return nil }
        return (link, found)
    }
}

/// Shows the code while a person compares it on a device of the company; `joining`: "Joining Teydra Lab as Ana's device".
public typealias CodeHandler = (_ code: String, _ pcName: String, _ joining: String) -> Void

public enum PhonePairing {
    /// How often the wait for Accept registers again in a row before it gives up (iOS ends the socket of a locked phone).
    public static let waitReconnects = 4
    public static let lostText = "The connection broke while you were accepting. If you accepted, the company may now list an unused iPhone: remove it in Settings › Devices, then enter the code again."
    public static let notFound = "No device with this code is online. Open Autark on a device of that company – its Devices page shows the Company ID and My ID."

    /// Pairs a new phone key with the company `typed` names (a Company ID or My ID): the code shows through `codes`, then a person accepts on a device of the company.
    /// `have` and `mark` are what the phone says about itself (AboutPhone); `back`: it was in this company before, its goodbye for the fresh key;
    /// `person`: who joins with a Company ID (RemotePair).
    public static func pair(relay: String, code typed: String, name: String, pairing: Pairing, connector: WebSocketConnector, have: [String] = [], mark: String? = nil,
                            back: ((_ pub: String) -> JSONObject?)? = nil, person: String? = nil, codes: CodeHandler) throws -> Paired {
        let code = typed.filter { !$0.isWhitespace && $0 != "-" }
        if !Crypto.codeOk(code) { throw AutarkError("Enter the 9-digit Company ID or My ID.") }
        let seed = Crypto.newSeed()
        var link = RelayLink(seed: seed, pins: [], connector: connector, events: nil)
        pairing.attach(link)
        var asking: RelayLink.Found?
        defer {
            pairing.finish {
                let next = RelayLink(seed: seed, pins: [], connector: connector, events: nil)
                do {
                    try next.connect(url: relay)
                    guard let there = try next.find(code: code).first(where: { $0.fingerprint == asking?.fingerprint }) else { throw AutarkError(notFound) }
                    return (next, there)
                } catch { next.close(); throw error }
            }
        }
        try link.connect(url: relay)
        let found = try link.find(code: code)
        if found.isEmpty { throw AutarkError(notFound) }
        let deviceId = RemotePair.newDeviceId()
        var first: Error?
        for device in found { // that person's own devices first (RelayLink.find); a person accepts on any device of the company
            if pairing.cancelled { break }
            var target = device
            asking = device
            pairing.finds(device)
            var reconnected = false
            let send: RemotePair.Transport = { [weak pairing] body, timeoutMs in // weak: the pairing holds the exchange that holds this
                guard let pairing = pairing else { throw AutarkError("Cancelled.") }
                if body["kind"] as? String == "remoteCancel" { // from cancel()'s thread: it never touches what the wait below changes
                    guard let now = pairing.current else { throw AutarkError("Cancelled.") }
                    return try now.link.request(now.found, body: ["op": "pair", "body": body] as JSONObject, timeoutMs: timeoutMs)
                }
                if pairing.cancelled { throw AutarkError("Cancelled.") }
                var tries = 0
                while true {
                    do { return try link.request(target, body: ["op": "pair", "body": body] as JSONObject, timeoutMs: timeoutMs) } catch {
                        if body["kind"] as? String != "remote3" || pairing.cancelled || tries >= waitReconnects { throw tries > 0 && !pairing.cancelled ? AutarkError(lostText) : error }
                        tries += 1
                        link.close()
                        if tries > 1 { Thread.sleep(forTimeInterval: Double(tries - 1)) } // the network may need a moment after unlock
                        if pairing.cancelled { throw AutarkError("Cancelled.") } // finish() tells the other device
                        let next = RelayLink(seed: seed, pins: [], connector: connector, events: nil)
                        link = next
                        pairing.attach(next)
                        do {
                            try next.connect(url: relay)
                            target = try next.find(code: code).first(where: { $0.fingerprint == target.fingerprint }) ?? target
                            pairing.finds(target)
                            reconnected = true
                        } catch { if tries >= waitReconnects { throw AutarkError(lostText) } }
                        if pairing.cancelled { throw AutarkError("Cancelled.") }
                    }
                }
            }
            let exchange = RemotePair(transport: send, seed: seed, deviceId: deviceId, name: name, have: have, mark: mark, back: back?(Crypto.b64url(Crypto.ed25519Public(seed: seed))), person: person)
            pairing.asks(exchange)
            let asked: RemotePair.Asked
            do { asked = try exchange.ask(code: code, found: device) } catch { if first == nil { first = error }; continue }
            if pairing.cancelled { break }
            codes(asked.code, asked.pcName, asked.joining)
            let accepted: RemotePair.Accepted
            do { accepted = try exchange.awaitAccept(asked, cancelled: { pairing.cancelled }) } catch let error as AutarkError {
                if reconnected && error.message == "Nobody accepted it in time." { throw AutarkError(lostText) }
                throw error
            }
            var pcs = accepted.pcs
            if !pcs.contains(where: { $0.fingerprint == device.fingerprint }) {
                pcs.insert(Pc(fingerprint: device.fingerprint, publicKey: Crypto.b64url(device.publicKey), name: asked.pcName, deviceId: asked.pcDeviceId), at: 0)
            }
            return Paired(relay: relay, seed: Crypto.b64url(seed), deviceId: accepted.deviceId, pcs: pcs, company: accepted.company)
        }
        throw first ?? AutarkError("Cancelled.")
    }

    /// PCs from storage JSON or phoneUse.attach's `pcs`; bad rows are skipped.
    public static func pcsOf(_ value: Any?) -> [Pc] {
        var out = [Pc]()
        guard let list = value as? [Any] else { return out }
        for item in list {
            guard out.count < 16, let row = item as? JSONObject, let fp = Json.str(row, "fingerprint"), let pub = Json.str(row, "publicKey") else { continue }
            if fp.count != 64 || !fp.allSatisfy({ $0.isHexDigit && !$0.isUppercase }) { continue }
            guard let key = Crypto.fromB64url(pub), Crypto.fingerprint(key) == fp else { continue }
            out.append(Pc(fingerprint: fp, publicKey: pub, name: Json.str(row, "name"), deviceId: Json.str(row, "deviceId"), addresses: addressesOf(row["addresses"])))
        }
        return out
    }

    /// A PC's addresses (http(s) base URLs, at most 8); anything else is skipped.
    public static func addressesOf(_ value: Any?) -> [String] {
        var out = [String]()
        guard let list = value as? [Any] else { return out }
        for item in list {
            guard let text = item as? String, out.count < DirectPipe.maxAddresses, !out.contains(text) else { continue }
            if DirectPipe.url(text) != nil { out.append(text) } // only what the direct way can dial
        }
        return out
    }

    /// The fingerprints the phone dials, in its order of preference: its pinned PCs; then (P5) the unpinned devices of its company the
    /// meeting server shows – while none of the pinned is online there, minus those whose channel failed on this server connection
    /// (`failed`: another phone of the company never answers one) – and always one whose channel stands.
    static func order(pins: [Pc], online: (String) -> Bool, mates: [String], live: (String) -> Bool, failed: Set<String>) -> [String] {
        var out = pins.map { $0.fingerprint }
        let pinnedOnline = out.contains(where: online)
        for fp in mates where !out.contains(fp) && (live(fp) || (!pinnedOnline && !failed.contains(fp))) { out.append(fp) }
        return out
    }

    /// True when both lists pin the same PC keys (order and names aside).
    public static func samePins(_ a: [Pc], _ b: [Pc]) -> Bool {
        Set(a.map { $0.fingerprint + " " + $0.publicKey }) == Set(b.map { $0.fingerprint + " " + $0.publicKey })
    }
}
