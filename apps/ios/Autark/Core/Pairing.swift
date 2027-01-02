// Owns: the data of a pairing (one PC as the phone keeps it, what pairing gives the phone) and the static half of PhoneConnection –
// pairing a new phone key with the company a code names (identity-sync P5: a Company ID or My ID; RelayLink.find checks each
// device's certificate, RemotePair runs the request – the devices found are asked in order until one answers, a stale entry does not
// end the search; with the company's key from a link or from this phone itself only its devices count, with nine digits alone or a link
// another app opened the first that took the request up is the only one. This phone shows a code that the person types on the other
// device; an older device then shows its own, and nothing counts before the person typed that one here: Pairing.typed – three tries, an Accept that comes
// first waits over there; for a Company ID the person first says who joins: Pairing.whoJoins), the pairing it keeps (its id, the company's PCs from the grant as pins, the certificate, row and company),
// reading the pinned PCs back from storage or phoneUse.attach (with their direct addresses), whether two lists pin the same PCs, and
// the order the phone dials in (its pins, then the company's unpinned devices as the fallback). Ported from relay/PhonePairing.java
// and PhoneConnection.java's data classes. iPhone (as the iPhone web app's pair.ts): the phone locks while the person walks to the
// other device and iOS ends its socket – a step that got no answer makes the next one register the same key again and look that device up
// again; how long the wait for Accept goes on asking for the same session is RemotePair's.
// Never: keeps state, stores anything, reaches a device outside the pairing request, or gives out the four digits it waits for from an older device.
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
    /// The fingerprint of the device that answered this pairing and proved its key; nil once it was stored. What a grant lists besides proves nothing.
    public let by: String?

    public init(relay: String, seed: String, deviceId: String, pcs: [Pc], company: Membership? = nil, by: String? = nil) {
        self.relay = relay; self.seed = seed; self.deviceId = deviceId; self.pcs = pcs; self.company = company; self.by = by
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

    public func withPcs(_ next: [Pc]) -> Paired { Paired(relay: relay, seed: seed, deviceId: deviceId, pcs: next, company: company, by: by) }
}

/// A pairing in progress; cancel() ends it (the other device hears it).
public final class Pairing {
    private let lock = NSLock()
    private var cancelledFlag = false
    private var link: RelayLink?
    private var found: RelayLink.Found?
    private var exchange: RemotePair?
    /// The digits the person has to read on the other device, while that is open, and what runs once they typed them.
    private var expected: (code: String, same: () -> Void)?
    private var matched: Future<Bool>?
    private var wrongTries = 0
    /// Asks the person who joins, on the pairing's thread, when a Company ID needs a name; they answer with `joins`. `note`: why the company did not
    /// take the one before. nil: nobody is asked, and a device there accepts nobody without a name (requests.ts decide). Set before the pairing starts.
    var whoJoins: ((_ note: String?) -> Void)?
    private var joiner: Future<Joiner>?
    /// Both ways at once, while they run (PairLanes).
    private var both: PairLanes?
    /// What the new way puts on the screen. Set before the pairing starts.
    var shows: ((PairShow) -> Void)?
    /// What the device that let this phone in over the public relays waits for (stored).
    private var kept: Find.Asker.Kept?
    /// The pairing whose window of discovery steps this one uses: the server counts them by source.
    var sharing: Pairing?
    /// The request a device got over the meeting server; stays after its end. nil: none was found.
    private(set) var asked: RemotePair?
    /// It failed while the other device may still hold the request.
    private var broke = false
    /// How long the other device holds a request (RemotePair; shorter in tests).
    let limitMs: Int64
    /// The rest between two questions while the other device does not answer (RemotePair; shorter in tests).
    var lostPace = Again.link
    /// Runs on the pairing's thread after each try that opened no channel (RelayLink.request repeats it).
    var lostTry: () -> Void = {}
    /// One device got all its tries and none opened a channel. Touched on the pairing's thread only.
    var noPath = false
    /// A step got in only on its long try. Touched on the pairing's thread only.
    var slowPath = false

    // Discovery counts by source, not by socket. Share this window across candidates,
    // reconnects and name corrections. Never hold the pairing lock during sleep or I/O.
    var discoveryClock: () -> Int64 = Clock.steadyMs
    var discoverySleep: (Int64) -> Void = { Thread.sleep(forTimeInterval: Double($0) / 1000) }
    private var recent = [Int64]()
    private var inFlight = 0

    func discovery(cancelling: Bool, send: () throws -> JSONObject) throws -> JSONObject {
        if let sharing = sharing {
            return try sharing.discovery(cancelling: cancelling) {
                if !cancelling && cancelled { throw AutarkError("Cancelled.") }
                return try send()
            }
        }
        while true {
            lock.lock()
            if !cancelling && cancelledFlag {
                lock.unlock()
                throw AutarkError("Cancelled.")
            }
            let now = discoveryClock()
            recent.removeAll { now - $0 >= 60_300 }
            // Seven fast steps, then spread the next two over a minute: the PC
            // keeps a grant for just a minute after each new part. Reserve #10 for Back.
            var delay: Int64 = 0
            if cancelling {
                if recent.count + inFlight >= 10 {
                    lock.unlock()
                    throw AutarkError(RemotePair.tooMany)
                }
            } else {
                for n in 7...9 where recent.count >= n {
                    delay = max(delay, recent[recent.count - n] + Int64(n - 6) * 20_100 - now)
                }
            }
            if delay <= 0 {
                inFlight += 1
                lock.unlock()
                break
            }
            lock.unlock()
            discoverySleep(min(delay, 50))
        }
        defer {
            lock.lock()
            inFlight -= 1
            recent.append(discoveryClock()) // include lost replies, measured at receipt
            lock.unlock()
        }
        return try send()
    }

    public convenience init() { self.init(limitMs: RemotePair.requestMs) }
    init(limitMs: Int64) { self.limitMs = limitMs }

    /// Returns at once; the other device hears it on a thread of its own.
    public func cancel() {
        lock.lock(); cancelledFlag = true; expected = nil; let waiting = matched, who = joiner, lanes = both; lock.unlock()
        lanes?.stop()
        waiting?.fail(AutarkError("Cancelled."))
        who?.fail(AutarkError("Cancelled."))
        spawn("autark-pair-cancel") { self.end() }
    }

    /// The person said who joins (`whoJoins`): the pairing goes on.
    public func joins(_ who: Joiner) { lock.lock(); let waiting = joiner; lock.unlock(); waiting?.complete(who) }

    /// Waits for `joins`, as long as the person takes; a cancel ends it.
    func who(_ note: String?) throws -> Joiner {
        let answer = Future<Joiner>()
        lock.lock(); let ask = cancelledFlag ? nil : whoJoins; joiner = answer; lock.unlock()
        guard let ask = ask else { throw AutarkError("Cancelled.") }
        ask(note)
        return try answer.get(timeout: Date.distantFuture.timeIntervalSinceNow)
    }

    /// The company stands in this phone's list now, or it could not be put there: only then the device that let it in is done. Once.
    public func stored(_ ok: Bool) {
        lock.lock(); let waiting = kept; kept = nil; lock.unlock()
        if ok { waiting?.yes(nil) } else { waiting?.no() }
    }

    func keeps(_ kept: Find.Asker.Kept) { lock.lock(); self.kept = kept; lock.unlock() }

    func goes(both: PairLanes?) { lock.lock(); self.both = both; lock.unlock() }

    static let triesMax = 3
    static let notTyped = "The four digits were not entered in time. Try again."

    public enum Typed { case same, wrong, over }

    /// The person typed what the other device shows. `same`: the pairing goes on; `wrong`: look again; `over`: the third wrong try, the
    /// request ends and the other device hears it. nil: nothing is to compare now. Anything but four digits is no try.
    public func typed(_ text: String) -> Typed? {
        if let lanes = lock.guarded({ both }) {
            let result = lanes.typed(text)
            if result == .over { cancel() } // whoever answers under these digits is not theirs
            return result
        }
        let digits = text.compactMap { $0.wholeNumberValue }.map { String($0) }.joined()
        lock.lock()
        guard let open = expected, let waiting = matched else { lock.unlock(); return nil }
        if digits.count != 4 { lock.unlock(); return .wrong }
        if Crypto.constantEquals(Crypto.utf8(digits), Crypto.utf8(open.code)) {
            expected = nil
            lock.unlock()
            open.same()
            waiting.complete(true) // after `same`: the next step may already be the end
            return .same
        }
        wrongTries += 1
        let over = wrongTries >= Pairing.triesMax
        lock.unlock()
        if !over { return .wrong }
        cancel()
        return .over
    }

    fileprivate func expects(_ code: String, _ same: @escaping () -> Void) {
        lock.lock(); defer { lock.unlock() }
        if !cancelledFlag { expected = (code: code, same: same); matched = Future<Bool>() }
    }

    /// Waits until the person typed the right digits, at the latest until the other device's request is over (`ends`).
    fileprivate func matches(until ends: Int64) throws {
        lock.lock(); let waiting = matched; let off = cancelledFlag; lock.unlock()
        guard let answer = waiting, !off else { throw AutarkError("Cancelled.") }
        do { _ = try answer.get(timeout: Double(max(0, ends - Clock.steadyMs())) / 1000) } catch {
            lock.lock(); expected = nil; lock.unlock() // what is typed from now on is no try
            if (error as? AutarkError)?.message == "timeout" { throw AutarkError(Pairing.notTyped) }
            throw error
        }
    }

    /// Closes the link; after cancel() only when the device asked was told (≤ 3 s), else an Accept there would still add this phone.
    fileprivate func end() {
        lock.lock(); let asked = cancelledFlag ? exchange : nil; let current = link; lock.unlock()
        asked?.cancel()
        current?.close() // the one from before the cancel: a link made meanwhile is the pairing thread's to close
    }

    fileprivate func breaks() { lock.lock(); broke = true; lock.unlock() }

    /// The pairing thread's end. A cancel that met a link already lost goes out once more over a fresh one; for a pairing that broke, on a
    /// thread of its own, so that the person reads the reason at once.
    fileprivate func finish(fresh: @escaping () throws -> (RelayLink, RelayLink.Found)) {
        end()
        lock.lock(); let off = cancelledFlag; let asked = off || broke ? exchange : nil; lock.unlock()
        guard let left = asked, left.untold else { return clear() }
        let last: () -> Void = {
            if let (next, target) = try? fresh() {
                self.attach(next)
                self.finds(target)
                left.cancel()
                next.close()
            }
            self.clear()
        }
        if off { last() } else { spawn("autark-pair-end") { last() } }
    }

    private func clear() { lock.lock(); exchange = nil; link = nil; found = nil; lock.unlock() }

    public var cancelled: Bool { lock.lock(); defer { lock.unlock() }; return cancelledFlag }

    /// The app came back to the front while the code is shown: a dead meeting-server socket ends now (one ping, 2 s), so the wait
    /// registers again at once instead of after its own timeout.
    public func resumed() { lock.lock(); let current = link, lanes = both; lock.unlock(); current?.probe(); lanes?.resumed() }

    fileprivate func attach(_ link: RelayLink) { lock.lock(); self.link = link; lock.unlock() }
    fileprivate func finds(_ found: RelayLink.Found) { lock.lock(); self.found = found; lock.unlock() }
    fileprivate func asks(_ exchange: RemotePair) { lock.lock(); self.exchange = exchange; asked = exchange; lock.unlock() }
    fileprivate var current: (link: RelayLink, found: RelayLink.Found)? {
        lock.lock(); defer { lock.unlock() }
        guard let link = link, let found = found else { return nil }
        return (link, found)
    }
}

/// Shows the code while a person decides on a device of the company; `joining`: "Joining Teydra Lab as Ana's device". `there`: the person
/// types the code on `pcName` – four digits, or eight after nine typed ones or an opened link; else an older device shows the same four and has an Accept.
/// `code` is nil while the person has to type it from an older device (Pairing.typed) – what that one says of itself is not proven yet either.
public typealias CodeHandler = (_ code: String?, _ pcName: String, _ joining: String, _ there: Bool) -> Void

public enum PhonePairing {
    public static let notFound = "No device with this code is online. Open Autark on a device of that company and check the code there."

    /// Pairs a new phone key with the company `typed` names (a Company ID or My ID): the code shows through `codes`, then a person types it on a device of the company.
    /// `company`: the company's key, from its link or from this phone itself; without it (`digitsAlone`) the code has eight digits, and with an older device the person types its code here first (Pairing.typed).
    /// `opened`: the key came with a link another app opened. Only that company's devices are asked then, and the rest goes as without a key.
    /// `have` and `mark` are what the phone says about itself (AboutPhone); `back`: it was in this company before, its goodbye for the fresh key;
    /// `person`: who joins with a Company ID (RemotePair); without one the person is asked once a device of the company is found (Pairing.whoJoins), and
    /// again when the company does not take the name. A device that does not take the goodbye is asked once more, as by a new phone.
    /// `qr`: the text of a QR code that names its device instead of digits; only the way over the public relays knows those.
    /// Which way is used, when this process has public relays (Finding.here): a company whose key is known answers through the meeting
    /// server alone, since only there this phone can prove who it was. Nobody reached on the way back: then it asks both ways by number,
    /// as a new phone. Digits alone go both ways at once (PairLanes).
    public static func pair(relay: String, code typed: String, company: String? = nil, opened: Bool = false, name: String, pairing: Pairing, connector: WebSocketConnector, have: [String] = [],
                            mark: String? = nil, back: ((_ pub: String) -> JSONObject?)? = nil, person: String? = nil, qr: String? = nil, codes: @escaping CodeHandler) throws -> Paired {
        try pair(PairLanes.Ask(relay: relay, digits: typed, company: company, name: name, person: person, have: have, mark: mark, connector: connector), opened: opened, qr: qr, back: back,
                 pairing: pairing, door: Finding.here?.door, codes: codes)
    }

    /// `set`: a test's shorter waits.
    static func pair(_ given: PairLanes.Ask, opened: Bool = false, qr: String? = nil, back: ((_ pub: String) -> JSONObject?)? = nil, pairing: Pairing, door: PairLanes.Door?, set: (PairLanes) -> Void = { _ in },
                     codes: @escaping CodeHandler) throws -> Paired {
        func bothWays(_ door: @escaping PairLanes.Door, _ ask: PairLanes.Ask) throws -> Paired {
            let lanes = PairLanes(ask, pairing: pairing, door: door, codes: codes)
            set(lanes)
            return try lanes.run()
        }
        var ask = given
        if let text = qr {
            guard let code = Find.Qr.read(text), code.want == .company else { throw ConnectionAddress.incomplete }
            guard let door = door else { throw AutarkError(PairLanes.noQrDevice) }
            ask.qr = code
            ask.digits = ""
            return try bothWays(door, ask)
        }
        ask.digits = given.digits.filter { !$0.isWhitespace && $0 != "-" }
        if !Crypto.pairingCode(ask.digits) { throw AutarkError("Enter the 9-digit Company ID or My ID.") }
        if ask.company == nil, let door = door { return try bothWays(door, ask) }
        do {
            return try byServer(relay: ask.relay, code: ask.digits, company: ask.company, opened: opened, name: ask.name, pairing: pairing, connector: ask.connector, have: ask.have, mark: ask.mark, back: back,
                                person: ask.person, codes: codes)
        } catch {
            guard let door = door, back != nil, !pairing.cancelled, unreached(pairing, error) else { throw error }
            return try bothWays(door, ask)
        }
    }

    /// No device of the company was found over the meeting server, and the server had no other reason to say no.
    static func unreached(_ pairing: Pairing, _ error: Error) -> Bool {
        guard pairing.asked == nil, !RelayLink.needsUpdate(error) else { return false }
        let said = (error as? AutarkError)?.message
        return said != RemotePair.tooMany && said != RelayLink.several
    }

    private static func byServer(relay: String, code: String, company: String?, opened: Bool, name: String, pairing: Pairing, connector: WebSocketConnector, have: [String], mark: String?,
                                 back: ((_ pub: String) -> JSONObject?)?, person: String?, codes: @escaping CodeHandler) throws -> Paired {
        var back = back, joiner: Joiner?, answeredFor: String?
        while true { // each time over a new connection: the person took their time, and only the devices there now count
            do {
                return try attempt(relay: relay, code: code, company: company, opened: opened, name: name, pairing: pairing, connector: connector, have: have, mark: mark, back: back, person: person, joiner: joiner, answeredFor: answeredFor, codes: codes)
            } catch is RemotePair.AskAgain {
                back = nil
            } catch let nameless as RemotePair.Nameless {
                answeredFor = nameless.company
                joiner = try pairing.who(nameless.note)
            }
            if pairing.cancelled { throw AutarkError("Cancelled.") }
        }
    }

    /// Nothing here vouches for the company: the device that answers has to prove the last four of eight digits.
    static func digitsAlone(_ company: String?, opened: Bool) -> Bool { company == nil || opened }

    static func attempt(relay: String, code: String, company: String?, opened: Bool, name: String, pairing: Pairing, connector: WebSocketConnector, have: [String],
                                mark: String?, back: ((_ pub: String) -> JSONObject?)?, person: String?, joiner: Joiner?, answeredFor: String?, lanes: PairLanes? = nil, codes: @escaping CodeHandler) throws -> Paired {
        let seed = lanes?.seed ?? Crypto.newSeed()
        let asks = (lanes?.pairing ?? pairing).whoJoins != nil
        var link = RelayLink(seed: seed, pins: [], connector: connector, events: nil)
        pairing.attach(link)
        var asking: RelayLink.Found?
        defer {
            pairing.finish {
                let next = RelayLink(seed: seed, pins: [], connector: connector, events: nil)
                do {
                    try next.connect(url: relay)
                    guard let asked = asking, let there = try next.find(code: code, company: asked.cert?.company, device: asked.fingerprint, pairing: pairing, cancelling: true).first else { throw AutarkError(notFound) }
                    return (next, there)
                } catch { next.close(); throw error }
            }
        }
        try link.connect(url: relay)
        let found = try link.find(code: code, company: company, pairing: pairing)
        guard let cert = found.first?.cert else { throw AutarkError(notFound) }
        // Never send the answer to a different company that appeared under the same digits while the field was open.
        // Look up those digits as before, so that a newly ambiguous number still asks for the QR code.
        if let answeredFor = answeredFor, cert.company != answeredFor { throw AutarkError(notFound) }
        // the certificate says what the code means before anything is asked. A goodbye says itself who comes back.
        let who = joiner?.name ?? person
        let ofCompany = Crypto.matchesCompany(cert.company, code: code)
        if let lanes = lanes, !ofCompany { _ = try lanes.who(false) } // an older My ID
        // with both ways the name is settled for both first, even when nobody has to be asked for it: the new one begins with it
        if ofCompany, lanes?.answered == false || asks && back == nil && Membership.label(who).isEmpty {
            throw RemotePair.Nameless(company: cert.company, note: nil)
        }
        let deviceId = lanes?.deviceId ?? RemotePair.newDeviceId()
        var first: Error?
        for device in found { // that person's own devices first (RelayLink.find); a person accepts on any device of the company
            if pairing.cancelled { break }
            var target = device
            asking = device
            pairing.finds(device)
            var stale = false // the last step got no answer: the next one takes a new connection and looks the device up again
            let send: RemotePair.Transport = { [weak pairing] body, timeoutMs in // weak: the pairing holds the exchange that holds this
                guard let pairing = pairing else { throw AutarkError("Cancelled.") }
                if body["kind"] as? String == "remoteCancel" { // from cancel()'s thread: it never touches what the wait below changes
                    guard let now = pairing.current else { throw AutarkError("Cancelled.") }
                    return try now.link.request(now.found, body: ["op": "pair", "body": body] as JSONObject, timeoutMs: timeoutMs, pairing: pairing, cancelling: true)
                }
                if pairing.cancelled { throw AutarkError("Cancelled.") }
                if stale {
                    link.close()
                    let next = RelayLink(seed: seed, pins: [], connector: connector, events: nil)
                    link = next
                    pairing.attach(next)
                    try next.connect(url: relay)
                    guard let refreshed = try next.find(code: code, company: target.cert?.company, device: target.fingerprint, pairing: pairing).first else { throw AutarkError(notFound) }
                    target = refreshed
                    pairing.finds(target)
                    stale = false
                    if pairing.cancelled { throw AutarkError("Cancelled.") } // finish() tells the other device
                }
                do { return try link.request(target, body: ["op": "pair", "body": body] as JSONObject, timeoutMs: timeoutMs, pairing: pairing) } catch { stale = true; throw error }
            }
            let exchange = RemotePair(transport: send, seed: seed, deviceId: deviceId, name: name, digitsAlone: digitsAlone(company, opened: opened), have: have, mark: mark,
                                      back: back?(Crypto.b64url(Crypto.ed25519Public(seed: seed))), person: who, fresh: joiner?.fresh ?? false, limitMs: pairing.limitMs)
            exchange.lostPace = pairing.lostPace
            exchange.four = lanes?.four
            exchange.ask2 = lanes?.ask2
            if let lanes = lanes { exchange.claim = { lanes.claimOld() } }
            pairing.asks(exchange)
            let asked: RemotePair.Asked
            do { asked = try exchange.ask(code: code, found: device) } catch let failed {
                if exchange.revealed { exchange.cancel() } // it may hold the request already: no row waits there for a code nobody has
                var error = failed
                if let nameless = failed as? RemotePair.Nameless { // the company's answer, not this device's: an older one might take the name
                    if asks { throw nameless }
                    error = AutarkError(nameless.note ?? RemotePair.refused)
                }
                if exchange.digitsAlone && exchange.revealed { pairing.breaks(); throw error } // a device took it up: no other one is asked
                if first == nil || RelayLink.needsUpdate(error) { first = error }
                continue
            }
            if pairing.cancelled { break }
            if asks, back == nil, asked.kind == "company", !asked.named {
                pairing.breaks()
                exchange.cancel()
                throw AutarkError(RemotePair.takesNoName)
            }
            if exchange.digitsAlone && !asked.types { // an older device, and no key to rely on: the person compares first
                pairing.expects(asked.code) { codes(asked.code, asked.shownName, asked.joining, false) }
                codes(nil, asked.shownName, asked.joining, false)
                // until then that device hears no more of this phone: an Accept that came first waits there, and ends with the request
                do { try pairing.matches(until: asked.ends) } catch { exchange.cancel(); throw error }
            } else if let lanes = lanes, lanes.shows, asked.last != nil { lanes.older(asked.shown) } else { codes(asked.shown, asked.shownName, asked.joining, asked.types) }
            let accepted: RemotePair.Accepted
            do { accepted = try exchange.awaitAccept(asked, cancelled: { pairing.cancelled }) } catch let error as AutarkError {
                pairing.breaks()
                throw error
            }
            var pcs = accepted.pcs
            if !pcs.contains(where: { $0.fingerprint == device.fingerprint }) {
                pcs.insert(Pc(fingerprint: device.fingerprint, publicKey: Crypto.b64url(device.publicKey), name: asked.pcName, deviceId: asked.pcDeviceId), at: 0)
            }
            return Paired(relay: relay, seed: Crypto.b64url(seed), deviceId: accepted.deviceId, pcs: pcs, company: accepted.company, by: device.fingerprint)
        }
        if first != nil { pairing.breaks() }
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
