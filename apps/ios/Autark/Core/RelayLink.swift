// Owns: this phone's one connection to Autark's meeting server (services/remote-relay) – registration with the phone's own device
// key and the PCs it pins (every PC of the company it belongs to, in the order the app keeps them); identity-sync P5: with protocol
// 2 when the server offers it (`max` ≥ 2) and the phone has its company certificate, so the server shows it every device of its
// company (Presence: pinned PCs and those "mates", each checked) –, presence, finding the devices of a company by a code (a Company
// ID or My ID, each entry's certificate checked – Proofs –, and the company's key when it is known: only its devices then) or a wake
// helper by its key, and direct WebRTC introductions –
// mirroring the PC side (rendezvous/relay-client.ts). Ported from relay/RelayLink.java. Every frame counts as traffic; probe() asks
// whether the connection still lives (Probe), checkAlive() probes one that was silent for a while (URLSession answers the server's
// pings itself, so the app never sees them). A link made beside one that is late takes its place at the server only when that one
// stays late (beside, takeBack): the server ends the older of two. The server's text beat is echoed.
// Never: forwards application frames, trusts a box key its device did not sign or makes this phone findable.
import Foundation
#if canImport(os)
import os
#endif

/// The registration's steps with their ms since connect() began (Konrad 03.12.2026, Store-E2E 47128866125: "did not register" after
/// 15 s on a slow runner – were the 15 s gone before the hello went out?). Fixed words and numbers only: no key, code or address.
enum RelayTrace {
    #if canImport(os)
    private static let log = Logger(subsystem: "com.teydralab.autark", category: "relay")
    static func step(_ what: StaticString, _ ms: Int64) { log.notice("relay \(String(describing: what), privacy: .public) +\(ms, privacy: .public) ms") }
    #else
    static func step(_ what: StaticString, _ ms: Int64) {}
    #endif
}

public protocol RelayEvents: AnyObject {
    /// A device this phone sees came online (true) or left (false) at the server.
    func presence(online: Bool)
    /// The server connection ended: how long after it registered, and why in the words of Ended.
    func down(reason: String)
    /// The server's daily tunnel budget was seen used up at `at` (ms), or – 0 – a full tunnel opened again.
    func limit(at: Int64)
}

public extension RelayEvents {
    func limit(at: Int64) {}
}

public final class RelayLink: WebSocketListener {
    static let updateDevices = AutarkError("Update Autark on both devices. Keep your company. No need to pair again.")
    static let updateServer = AutarkError("This meeting server needs an update. Try again later or use the same Wi-Fi. Keep your company and pairing.")

    /// Only these local instructions go to the page, never a transport error.
    public static func connectionHint(_ text: String) -> String? {
        text == updateDevices.message || text == updateServer.message ? text : nil
    }

    static let several = "Several companies have these digits. Scan the QR code instead."

    static func needsUpdate(_ error: Error) -> Bool {
        guard let error = error as? AutarkError else { return false }
        return error == updateDevices || error == updateServer
    }

    public static let pairInfo = "wf-relay-pair-v1"
    /// Silence after which checkAlive() pings (the server pings every 30 s; URLSession hides those from us).
    static let quietSeconds: TimeInterval = 25
    private static let dayMs: Int64 = 86_400_000

    /// When a daily limit seen at `seenAt` ends at the latest: the server counts per UTC day, so the next 00:00 UTC.
    public static func limitEnds(_ seenAt: Int64) -> Int64 { (seenAt / dayMs + 1) * dayMs }

    /// The words for the limit, its end in this phone's time (shared/model/relay.ts relayLimitText says the same on the page).
    public static func limitText(_ until: Int64) -> String {
        let format = DateFormatter()
        format.dateFormat = "HH:mm"
        let at = format.string(from: Date(timeIntervalSince1970: TimeInterval(until) / 1000))
        return "The meeting server's daily limit is used up. Through it, this works normally again by \(at) at the latest."
    }

    public struct Found {
        public let fingerprint: String
        public let publicKey: Bytes
        public let box: String
        /// Its company certificate, which proves the code it was found under (nil: a wake helper found by its key).
        public let cert: Proofs.Cert?
        var lookup: String? = nil
        let grant = Locked<Int64>(Door.upMs() + 45_000)
    }

    private let seed: Bytes
    private let publicKey: Bytes
    /// The pinned PCs and (P5, protocol 2) the other devices of the company online now, with their box keys.
    private let presence: Presence
    /// P5: this phone's certificate and numbers for a protocol-2 hello (nil: protocol 1 only).
    private let company: Membership?
    private weak var events: RelayEvents?
    private let connector: WebSocketConnector
    private let box = Crypto.x25519Pair()
    private let boxPub: String
    private let lock = NSLock()
    private var pending = [Int: Future<JSONObject>]()
    private var directOnly = false
    private var companyNumbers = false
    private var bound = false
    private var exchanges = [ObjectIdentifier: LinkPipe]()
    private var nextRef = 1
    private let ready = Future<Bool>()
    private var socket: WebSocketLink?
    private var question: Probe?
    private var downFlag = false
    private var unsent = false
    private var readyAt: Int64?
    /// The link this one is made beside, until the server asks who this is; and whether this one registers, or was taken back before.
    private var older: RelayLink?
    private var registering = false
    private var takenBack = false

    /// `pins`: fingerprint → key of the PCs this phone belongs to (empty while pairing: nothing pinned); `company` (P5): a server of
    /// protocol 2 gets the certificate in the hello and shows this phone every device of its company.
    public init(seed: Bytes, pins: [(String, Bytes)], company: Membership? = nil, connector: WebSocketConnector, events: RelayEvents?) {
        self.seed = seed
        self.publicKey = Crypto.ed25519Public(seed: seed)
        self.company = company
        self.presence = Presence(pins: pins, company: company?.companyPub)
        self.connector = connector
        self.events = events
        self.boxPub = Crypto.b64url(box.pub)
    }

    /// On every socket a new company needs both the hidden signed registration and confirmation of its existing number.
    public func connect(url: String) throws {
        lock.lock(); startedAt = Clock.nowMs(); lock.unlock()
        RelayTrace.step("connect", 0)
        let link: WebSocketLink
        do { link = try connector.connect(url: url, listener: self) } catch { RelayTrace.step("socket failed", sinceStart()); throw error }
        RelayTrace.step("socket open", sinceStart())
        let gone = lock.guarded { () -> Bool in socket = link; question = Probe(link); return downFlag }
        if gone { link.kill(); throw AutarkError("The connection to the meeting server was closed.") } // ended while the socket was opening
        link.start()
        do {
            _ = try ready.get(timeout: 15)
            if let company = company, company.shifted {
                guard lock.guarded({ companyNumbers && directOnly && !downFlag }) else { throw Self.unreachable }
                // Wait here (never on the socket's reader). A phone joins, it never allocates numbers.
                let claim: JSONObject = ["company": company.companyPub, "number": company.companyId]
                let reply = try registeredRequest(["t": "company", "op": "have", "claim": claim], timeoutMs: 10_000)
                guard Json.str(reply, "t") == "number", reply["yes"] as? Bool == true else { throw Self.unreachable }
                lock.guarded { bound = true }
            }
        } catch {
            RelayTrace.step("register timeout or closed", sinceStart())
            close()
            if Self.needsUpdate(error) { throw error }
            throw AutarkError("The meeting server did not register this phone.")
        }
    }

    private var startedAt: Int64 = 0
    private func sinceStart() -> Int64 { lock.lock(); defer { lock.unlock() }; return Clock.nowMs() - startedAt }

    public var isUp: Bool { lock.lock(); defer { lock.unlock() }; return !downFlag && directOnly && ready.isDone && (company?.shifted != true || bound) }

    /// The server owes the answer to a probe for a while; the connection still stands.
    var late: Bool { !isDown && lock.guarded { question }?.late ?? false }

    /// Registered, and answering as far as this phone knows: nothing has to be made beside it.
    var serves: Bool { isUp && !late }

    /// How long this link has been registered; nil: it never was.
    var stoodMs: Int64? { lock.guarded { readyAt }.map { Door.upMs() - $0 } }

    /// Before connect(): `old` is late, and this link takes its place only if it still is when the server asks who this is.
    func beside(_ old: RelayLink?) { lock.guarded { older = old } }

    /// The older link answered after all: this one is let go, unless it registers already (false).
    func takeBack() -> Bool {
        let tooLate = lock.guarded { () -> Bool in if registering { return true }; takenBack = true; return false }
        if tooLate { return false }
        close()
        return true
    }

    /// Asked on the server's challenge: does this link register?
    private func registers() -> Bool {
        let before = lock.guarded { () -> RelayLink? in defer { older = nil }; return older }
        let needed = before.map { old in Probe.stillLate { old.late } || !old.isUp } ?? true
        return lock.guarded { registering = needed && !takenBack; return registering }
    }

    /// True when the server reported a pinned PC or a device of the company online (with a box key its device key signed).
    public var pcOnline: Bool { presence.any }

    /// True when the server reported the pinned PC (or device of the company) `fp` online.
    public func online(_ fp: String?) -> Bool { presence.online(fp) }

    /// P5: the unpinned devices of the company online now (fingerprint, raw key; in the order they came; empty under protocol 1).
    public var mates: [(String, Bytes)] { presence.mates }

    private func current() -> WebSocketLink? { lock.lock(); defer { lock.unlock() }; return socket }

    private var isDown: Bool { lock.lock(); defer { lock.unlock() }; return downFlag }

    /// A connection silent for a while is checked at once (one ping).
    public func checkAlive() {
        guard let ws = current(), !isDown else { return }
        if Date().timeIntervalSince1970 - ws.lastFrameAt > RelayLink.quietSeconds { probe() }
    }

    /// Pings the server now: without any frame the connection is late, and then ends (Probe).
    public func probe() {
        guard !isDown else { return }
        lock.guarded { question }?.ask()
    }

    public func close() {
        if let ws = current() { ws.close() } else { closed("closed") }
    }

    /// Ends the link at once, without a word to the server (it hears nothing of a dead one).
    func kill() {
        if let ws = current() { ws.kill() } else { closed("closed") }
    }

    private func failed(_ ws: WebSocketLink) {
        lock.guarded { unsent = true }
        ws.kill()
    }

    // MARK: requests

    /// The devices that accept requests under this code (a Company ID or My ID): box signed by the device's key, its certificate
    /// signed by the company key for that key and proving the code (Proofs.proves) – entries without one are devices from before and
    /// skipped; for a My ID that person's own devices come before the CEOs' devices answering for it. With the company's key only that
    /// company's devices count, with `device` (a fingerprint) only that one, whatever else has these digits. Digits several companies
    /// have ask for the QR code: a newer server says so, one from before sends their devices together.
    public func find(code: String, company: String? = nil, device: String? = nil, pairing: Pairing? = nil, cancelling: Bool = false) throws -> [Found] {
        var narrow = JSONObject()
        if let device = device { narrow["fp"] = device } else if let company = company { narrow["company"] = company } // one more field at most; an older server passes over it
        let reply = try entries(code, narrow, pairing: pairing, cancelling: cancelling)
        var several = reply.several
        var own = [Found](), others = [Found]()
        for entry in reply.entries {
            guard let key = RelayLink.signedKey(entry), let box = Json.str(entry, "box"),
                  let cert = Proofs.proves(entry, pub: Json.str(entry, "pub"), code: code) else { continue }
            let found = Found(fingerprint: Crypto.fingerprint(key), publicKey: key, box: box, cert: cert, lookup: code)
            if let company = company, cert.company != company { continue }
            if let device = device, found.fingerprint != device { continue }
            if company == nil, let one = own.first ?? others.first, one.cert?.company != cert.company { several = true }
            let answersFor = Proofs.n(entry["as"])
            if answersFor == 0 || answersFor == cert.user { own.append(found) } else { others.append(found) }
        }
        if several && company == nil { throw AutarkError(RelayLink.several) }
        return own + others
    }

    /// The device with exactly this key, waiting under its own key's Remote ID – a closed PC's wake helper (Wake; it registers
    /// without a certificate) – or nil when it is not there.
    public func findKey(_ key: Bytes) throws -> Found? {
        let fp = Crypto.fingerprint(key)
        for entry in try entries(Crypto.remoteId(fp), ["fp": fp]).entries {
            if let signed = RelayLink.signedKey(entry), signed == key, let box = Json.str(entry, "box") { return Found(fingerprint: fp, publicKey: key, box: box, cert: nil, lookup: Crypto.remoteId(fp)) }
        }
        return nil
    }

    /// A find's entries (at most 4) whose box their own key signed, and whether the server says that several companies have `id` (it then
    /// sends only devices without a certificate, if any); `narrow`: the one field that says more exactly who is meant.
    private func entries(_ id: String, _ narrow: JSONObject, pairing: Pairing? = nil, cancelling: Bool = false) throws -> (entries: [JSONObject], several: Bool) {
        let shifted = Crypto.shiftedCompanyId(id)
        if shifted, !lock.guarded({ companyNumbers && directOnly }) {
            throw AutarkError("This meeting server does not support new Company IDs.")
        }
        // Never send the QR key with a reserved number. After the first search
        // ask for the exact PC, or rotation can drop it from the four results.
        var frame: JSONObject = shifted ? ["kind": "company"] : narrow
        if shifted { frame["fp"] = narrow["fp"] }
        frame["t"] = "find"
        frame["id"] = id
        func send() throws -> JSONObject { try ask(frame, timeoutMs: 10_000) }
        let reply = try pairing?.discovery(cancelling: cancelling, send: send) ?? send()
        if shifted, Json.str(reply, "t") != "found" || Json.str(reply, "kind") != "company" {
            throw AutarkError("Unexpected Company ID reply.")
        }
        var out = [JSONObject]()
        let entries = reply["entries"] as? [Any] ?? []
        for item in entries.prefix(shifted ? 4 : entries.count) {
            if let entry = item as? JSONObject, out.count < 4, RelayLink.signedKey(entry) != nil { out.append(entry) }
        }
        return (out, reply["several"] as? Bool == true)
    }

    /// The raw key of a find entry whose box that key signed, else nil.
    private static func signedKey(_ entry: JSONObject) -> Bytes? {
        guard let pub = Json.str(entry, "pub"), pub.count <= 64, let key = Crypto.fromB64url(pub), key.count == 32,
              boxSigned(pub: key, box: Json.str(entry, "box"), boxSig: Json.str(entry, "boxSig")) else { return nil }
        return key
    }

    /// One sealed message to a device found by its code (or key) and its opened reply.
    public func request(_ pc: Found, body: JSONObject, timeoutMs: Int, pairing: Pairing? = nil, cancelling: Bool = false) throws -> JSONObject {
        let eph = Crypto.x25519Pair()
        guard let boxRaw = Crypto.fromB64url(pc.box) else { throw AutarkError("The device's key is not valid.") }
        let okm = Crypto.hkdf(ikm: try Crypto.x25519(secret: eph.secret, peerPublic: boxRaw), salt: Crypto.concat(eph.pub, boxRaw), info: RelayLink.pairInfo, length: 64)
        let toOwner = Bytes(okm[0..<32])
        let toOpener = Bytes(okm[32..<64])
        let sealed = Crypto.b64url(try Crypto.seal(key: toOwner, counter: 0, plain: Crypto.utf8(Json.write(body))))
        // A network can lose one try and let the next through: each one is a new socket with a new address outside.
        // Nothing was sent before a channel is open, so the message still goes out once. A refusal is never repeated.
        var made: LinkPipe?, lost = 0
        let tries = cancelling || pairing?.noPath == true ? [Self.dialS] : pairing?.slowPath == true ? Self.slowS : Self.dialsS
        for within in tries {
            try renewGrant(pc, pairing, cancelling)
            if !cancelling, pairing?.cancelled == true { throw AutarkError("Cancelled.") }
            do { made = try introduce(pc.fingerprint, pairing: true, within: within); break } catch is NoDirectPath { lost += 1; if !cancelling { pairing?.lostTry() } }
        }
        guard let pipe = made else {
            if !cancelling { pairing?.noPath = true } // the next device of the company gets one try, not five
            throw Self.noPath
        }
        pairing?.noPath = false
        if lost == Self.dialsS.count - 1 { pairing?.slowPath = true } // only the long try got in: the next steps start with it
        let id = ObjectIdentifier(pipe)
        defer { lock.guarded { exchanges[id] = nil }; pipe.close() }
        guard lock.guarded({ () -> Bool in
            if downFlag { return false }
            exchanges[id] = pipe
            return true
        }) else { throw Self.unreachable }
        let inbox = PairReply()
        pipe.listen(inbox)
        pipe.sendText(Json.write(["t": "pair", "e": Crypto.b64url(eph.pub), "c": sealed]))
        guard !pipe.isClosed || inbox.result.isDone else { throw Self.unreachable }
        let reply = try withExtendedLifetime(inbox) { try inbox.result.get(timeout: Double(timeoutMs) / 1000) }
        if let error = reply["error"] as? String { throw AutarkError(refusal(error)) }
        guard let c = Json.str(reply, "c"), let raw = Crypto.fromB64url(c), let plain = Crypto.open(key: toOpener, counter: 0, sealed: raw) else {
            throw AutarkError("The reply could not be opened.")
        }
        return try Json.object(Crypto.string(plain))
    }

    /// Seconds a channel gets to open. A good one took about one; the last try waits for a slow network. The PC lets a key fail six times in ten minutes.
    private static let dialS: TimeInterval = 10
    private static let dialsS: [TimeInterval] = [3, 3, 3, 3, dialS]
    /// After a step that lost its four short tries: no more than the two the PC still allows this key.
    private static let slowS: [TimeInterval] = [dialS, dialS]

    /// A find grants just one introduction on this socket. Re-check the signed
    /// entry, company and exact target before each further one (including cancel).
    private func renewGrant(_ pc: Found, _ pairing: Pairing?, _ cancelling: Bool) throws {
        let first = pc.grant.with { until -> Bool in defer { until = 0 }; return until > Door.upMs() }
        if first { return }
        guard let code = pc.lookup else { throw Self.unreachable }
        let again: Found?
        if let cert = pc.cert {
            again = try find(code: code, company: cert.company, device: pc.fingerprint, pairing: pairing, cancelling: cancelling).first
        } else {
            again = try findKey(pc.publicKey)
        }
        guard again?.publicKey == pc.publicKey, again?.box == pc.box else { throw Self.unreachable }
    }

    private static let noPath = AutarkError("Could not connect to your other device. Check that both are on the same Wi-Fi, then join again.")
    private static let unreachable = AutarkError("No direct connection. Try the same Wi-Fi or update Autark on both devices.")

    private final class PairReply: PipeListener {
        let result = Future<JSONObject>()
        func message(_ data: Bytes, text: Bool) {
            guard text, data.count <= 16_384, let frame = try? Json.object(Crypto.string(data)),
                  Json.str(frame, "t") == "pairReply" else { closed(); return }
            result.complete(frame)
        }
        func closed() { result.fail(RelayLink.unreachable) }
    }

    /// The caller still requires the signed welcome for its pinned PC key.
    public func open(_ fp: String) throws -> LinkPipe {
        guard presence.online(fp) else { throw Self.unreachable }
        do { return try introduce(fp, pairing: false, within: Self.dialS) } catch is NoDirectPath { throw Self.unreachable }
    }

    private func introduce(_ fp: String, pairing: Bool, within: TimeInterval) throws -> LinkPipe {
        guard isUp, lock.guarded({ directOnly }), let dialer = current() as? DirectDialer else { throw Self.unreachable }
        return try dialer.dial(fp, pairing: pairing, within: within) { offer in
            let canonical = try DirectSDP.parse(offer, offer: true)
            let answer = try ask(["t": "intro", "to": fp, "op": "offer", "sdp": canonical], timeoutMs: 15_000)
            guard Json.str(answer, "t") == "intro", Json.str(answer, "op") == "answer", Json.str(answer, "from") == fp,
                  let pub = Json.str(answer, "pub"), pub.count <= 64, let key = Crypto.fromB64url(pub), key.count == 32,
                  Crypto.fingerprint(key) == fp, let sdp = Json.str(answer, "sdp") else { throw Self.unreachable }
            return try DirectSDP.parse(sdp, offer: false)
        }
    }

    private func ask(_ frameIn: JSONObject, timeoutMs: Int) throws -> JSONObject {
        if !isUp { throw AutarkError("The meeting server is not connected.") }
        return try registeredRequest(frameIn, timeoutMs: timeoutMs)
    }

    private func registeredRequest(_ frameIn: JSONObject, timeoutMs: Int) throws -> JSONObject {
        let future = Future<JSONObject>()
        lock.lock()
        let ref = nextRef
        nextRef += 1
        pending[ref] = future
        lock.unlock()
        defer { lock.lock(); pending[ref] = nil; lock.unlock() }
        var frame = frameIn
        frame["ref"] = ref
        sendJson(frame)
        let reply: JSONObject
        do { reply = try future.get(timeout: Double(timeoutMs) / 1000) } catch let error as AutarkError where error.message == "timeout" {
            throw AutarkError("No answer in time. The device may be switched off or Autark is not running on it. Try again, or open Autark on another device of the company.")
        } catch {
            throw AutarkError("The meeting server connection ended.")
        }
        if reply["t"] as? String == "error" {
            let code = Json.str(reply, "code") ?? "error"
            if code == "update_required", Json.str(frameIn, "t") == "intro" { throw Self.updateDevices }
            if code == "quota" { events?.limit(at: Clock.nowMs()) }
            throw AutarkError(refusal(code))
        }
        return reply
    }

    /// What a person reads when the meeting server refuses a request: the code in words, never raw.
    func refusal(_ code: String) -> String {
        if code == "unavailable" || code == "offline" || code == "not-found" {
            return "This device is not online right now. Try again in a moment, or open Autark on another device of the company."
        }
        if code == "quota" { return RelayLink.limitText(RelayLink.limitEnds(Clock.nowMs())) }
        return "The meeting server could not complete this. Try again in a moment." // its own word for it stays out of the sentence
    }

    private func sendJson(_ frame: JSONObject) {
        guard let ws = current() else { return }
        do { try ws.sendText(Json.write(frame)) } catch { failed(ws) }
    }

    private func oldServer() {
        ready.fail(Self.updateServer)
        close()
    }

    // MARK: frames from the server

    public func text(_ text: String) {
        guard let frame = try? Json.object(text), let type = Json.str(frame, "t") else { return }
        switch type {
        case "challenge":
            guard let n = Json.str(frame, "n"), n.count <= 64 else { RelayTrace.step("challenge refused", sinceStart()); close(); return }
            RelayTrace.step("challenge", sinceStart())
            if !registers() { RelayTrace.step("not needed any more", sinceStart()); close(); return }
            let v2 = Proofs.n(frame["max"]) >= 2
            let numbers = v2 && Proofs.n(frame["companyNumbers"]) == 1
            guard !ready.isDone else { close(); return }
            guard company?.shifted != true || numbers else { oldServer(); return }
            lock.guarded { companyNumbers = numbers }
            sendJson(hello(n, v2: v2))
            RelayTrace.step("hello sent", sinceStart())
        case "ready":
            guard !ready.isDone else { close(); return }
            guard frame["directOnly"] as? Bool == true else { oldServer(); return }
            for entry in frame["online"] as? [Any] ?? [] { if let map = entry as? JSONObject { seen(map) } }
            RelayTrace.step("ready", sinceStart())
            lock.guarded { readyAt = Door.upMs(); directOnly = true }
            ready.complete(true)
        case "presence":
            if frame["online"] as? Bool == true { seen(frame) }
            else if presence.gone(Json.str(frame, "fp")) { events?.presence(online: false) }
        case "intro" where Json.str(frame, "op") == "offer":
            let ref = Json.num(frame, "ref", -1)
            if ref >= 0 { sendJson(["t": "intro", "ref": ref, "op": "no"]) }
        case "beat": // the server's text beat, echoed: inbound data for its host
            sendJson(["t": "beat"] as JSONObject)
        default:
            let ref = Json.num(frame, "ref", -1)
            if ref < 0 { if type == "error" && !ready.isDone { RelayTrace.step("server error before ready", sinceStart()) }; return }
            lock.lock(); let future = pending[ref]; lock.unlock()
            future?.complete(frame)
        }
    }

    private func seen(_ entry: JSONObject) { if presence.seen(entry) { events?.presence(online: true) } }

    /// The registration: protocol 1 with the pins; P5 – the server speaks protocol 2 (`max` ≥ 2) and this phone has a certificate –
    /// protocol 2 with the certificate, the user it answers for and no removals as well (the pins stay).
    func hello(_ n: String, v2: Bool) -> JSONObject {
        let member = v2 ? company : nil
        var hello: JSONObject = ["t": "hello", "directOnly": true, "v": member == nil ? 1 : 2, "pub": Crypto.b64url(publicKey),
                                 "sig": Crypto.b64url(Crypto.sign(seed: seed, message: Crypto.utf8("wf-relay-v1|hello|" + n))),
                                 "box": boxPub, "boxSig": Crypto.b64url(Crypto.sign(seed: seed, message: Crypto.utf8("wf-relay-v1|box|" + boxPub))),
                                 "peers": presence.pinned as [Any], "findable": false]
        if let member = member { hello["cert"] = member.cert.json; hello["users"] = [member.user] as [Any]; hello["removed"] = [Any]() }
        return hello
    }

    static func boxSigned(pub: Bytes?, box: String?, boxSig: String?) -> Bool {
        guard let pub = pub, let box = box, let boxSig = boxSig, box.count <= 64, boxSig.count <= 128 else { return false }
        guard let raw = Crypto.fromB64url(box), raw.count == 32 else { return false }
        return Crypto.verify(publicKey: pub, message: Crypto.utf8("wf-relay-v1|box|" + box), signature: Crypto.fromB64url(boxSig))
    }

    public func binary(_ data: Bytes) { kill() }

    public func closed(_ reason: String) {
        let ms = sinceStart()
        lock.lock()
        if downFlag { lock.unlock(); return }
        downFlag = true
        if !ready.isDone { RelayTrace.step("socket closed before ready", ms) }
        let waiting = Array(pending.values)
        let open = Array(exchanges.values)
        let why = unsent ? Ended.unsent : Ended.kind(reason)
        exchanges.removeAll()
        lock.unlock()
        presence.clear()
        ready.fail(AutarkError(reason))
        for future in waiting { future.fail(AutarkError(reason)) }
        for pipe in open { pipe.close() }
        events?.down(reason: (stoodMs.map { "\($0) ms after it registered: " } ?? "before it registered: ") + why)
    }

    /// For tests and the status line: this phone's fingerprint.
    public var fingerprint: String { Crypto.fingerprint(publicKey) }
}
