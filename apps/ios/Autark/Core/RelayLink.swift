// Owns: this phone's one connection to Autark's meeting server (services/remote-relay) – registration with the phone's own device
// key and the PCs it pins (every PC of the company it belongs to, in the order the app keeps them); identity-sync P5: with protocol
// 2 when the server offers it (`max` ≥ 2) and the phone has its company certificate, so the server shows it every device of its
// company (Presence: pinned PCs and those "mates", each checked) –, presence, finding the devices of a company by a code (a Company
// ID or My ID, each entry's certificate checked – Proofs) or a wake helper by its key, sealed pairing requests and tunnels it opens –
// mirroring the PC side (rendezvous/relay-client.ts). Ported from relay/RelayLink.java. Every frame counts as traffic; probe() ends a
// connection that does not answer a ping within 2 s, checkAlive() probes one that was silent for a while (URLSession answers the
// server's pings itself, so the app never sees them); the server's text beat is echoed. The server's daily tunnel budget seen used
// up (a signalling tunnel, a refusal or a tunnel closed with 'quota') goes to the events as `limit` (Konrad #1425).
// My ID: the person's own connection is a RelayLink of its own (RelayPerson.swift): it registers with what its owner says, with no key here,
// and takes tunnels from the devices of the person. Nothing of it stands on a company's connection.
// Never: trusts a box key its device's key did not sign, accepts tunnels for a company, or makes this phone findable.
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
    /// The server connection ended.
    func down(reason: String)
    /// The server's daily tunnel budget was seen used up at `at` (ms), or – 0 – a full tunnel opened again.
    func limit(at: Int64)
}

public extension RelayEvents {
    func limit(at: Int64) {}
}

public final class RelayLink: WebSocketListener {
    public static let pairInfo = "wf-relay-pair-v1"
    public static let tunnelInfo = "wf-relay-tunnel-v1"
    static let probeMs = 2_000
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
    }

    private let seed: Bytes // empty on the person's own connection
    let publicKey: Bytes
    /// The pinned PCs and (P5, protocol 2) the other devices of the company online now, with their box keys.
    let presence: Presence
    /// P5: this phone's certificate and numbers for a protocol-2 hello (nil: protocol 1 only).
    private let company: Membership?
    private weak var events: RelayEvents?
    private let connector: WebSocketConnector
    /// My ID: what the person's own connection has besides (nil: a company's, or none yet).
    let own: RelayOwn?
    let box = Crypto.x25519Pair()
    let boxPub: String
    private let lock = NSLock()
    private var pending = [Int: Future<JSONObject>]()
    private var tunnels = [Int: Tunnel]()
    private var nextRef = 1
    private let ready = Future<Bool>()
    private var socket: WebSocketLink?
    private var downFlag = false

    /// `pins`: fingerprint → key of the PCs this phone belongs to (empty while pairing: nothing pinned); `company` (P5): a server of
    /// protocol 2 gets the certificate in the hello and shows this phone every device of its company.
    public init(seed: Bytes, pins: [(String, Bytes)], company: Membership? = nil, connector: WebSocketConnector, events: RelayEvents?) {
        self.seed = seed
        self.publicKey = Crypto.ed25519Public(seed: seed)
        self.company = company
        self.presence = Presence(pins: pins, company: company?.companyPub)
        self.connector = connector
        self.events = events
        self.own = nil
        self.boxPub = Crypto.b64url(box.pub)
    }

    /// The person's own connection (My ID): `person` says the registration and signs, `publicKey` is the person's key of this phone.
    init(person: RelayPerson, publicKey: Bytes, connector: WebSocketConnector) {
        seed = []
        self.publicKey = publicKey
        company = nil
        presence = Presence(pins: [], company: nil)
        self.connector = connector
        events = person
        own = RelayOwn(person)
        boxPub = Crypto.b64url(box.pub)
    }

    /// Connects and registers; returns once the server said ready.
    public func connect(url: String) throws {
        try begin(url: url)
        do { _ = try ready.get(timeout: 15) } catch {
            RelayTrace.step("register timeout or closed", sinceStart())
            close()
            throw AutarkError("The meeting server did not register this phone.")
        }
    }

    /// Connects; the registration goes on by itself (what connect() waits for).
    func begin(url: String) throws {
        lock.lock(); startedAt = Clock.nowMs(); lock.unlock()
        RelayTrace.step("connect", 0)
        let link: WebSocketLink
        do { link = try connector.connect(url: url, listener: self) } catch { RelayTrace.step("socket failed", sinceStart()); throw error }
        RelayTrace.step("socket open", sinceStart())
        lock.lock(); socket = link; let gone = downFlag; lock.unlock()
        if gone { link.close(); throw AutarkError("The meeting server did not register this phone.") }
        link.start()
    }

    private var startedAt: Int64 = 0
    private func sinceStart() -> Int64 { lock.lock(); defer { lock.unlock() }; return Clock.nowMs() - startedAt }

    public var isUp: Bool { lock.lock(); defer { lock.unlock() }; return !downFlag && ready.isDone }

    /// True when the server reported a pinned PC or a device of the company online (with a box key its device key signed).
    public var pcOnline: Bool { presence.any }

    /// True when the server reported the pinned PC (or device of the company) `fp` online.
    public func online(_ fp: String?) -> Bool { presence.online(fp) }

    /// P5: the unpinned devices of the company online now (fingerprint, raw key; in the order they came; empty under protocol 1).
    public var mates: [(String, Bytes)] { presence.mates }

    private func current() -> WebSocketLink? { lock.lock(); defer { lock.unlock() }; return socket }

    private var isDown: Bool { lock.lock(); defer { lock.unlock() }; return downFlag }

    /// A connection silent for a while is checked at once (one ping, 2 s).
    public func checkAlive() {
        guard let ws = current(), !isDown else { return }
        if Date().timeIntervalSince1970 - ws.lastFrameAt > RelayLink.quietSeconds { probe() }
    }

    /// Pings the server now and kills the connection when no frame at all arrives within 2 s – one check, armed here.
    public func probe() {
        guard let ws = current(), !isDown else { return }
        let before = ws.frames
        later(milliseconds: RelayLink.probeMs) { if ws.frames == before { ws.kill() } }
        do { try ws.ping() } catch { ws.kill() } // a send stuck here ends with the kill above
    }

    public func close() {
        if let ws = current() { ws.close() } else { closed("closed") }
    }

    // MARK: requests

    /// The devices that accept requests under this code (a Company ID or My ID): box signed by the device's key, its certificate
    /// signed by the company key for that key and proving the code (Proofs.proves) – entries without one are devices from before and
    /// skipped; for a My ID that person's own devices come before the CEOs' devices answering for it.
    public func find(code: String) throws -> [Found] {
        var own = [Found](), others = [Found]()
        for entry in try entries(code) {
            guard let key = RelayLink.signedKey(entry), let box = Json.str(entry, "box"),
                  let cert = Proofs.proves(entry, pub: Json.str(entry, "pub"), code: code) else { continue }
            let answersFor = Proofs.n(entry["as"])
            let found = Found(fingerprint: Crypto.fingerprint(key), publicKey: key, box: box, cert: cert)
            if answersFor == 0 || answersFor == cert.user { own.append(found) } else { others.append(found) }
        }
        return own + others
    }

    /// The device with exactly this key, waiting under its own key's Remote ID – a closed PC's wake helper (Wake; it registers
    /// without a certificate) – or nil when it is not there.
    public func findKey(_ key: Bytes) throws -> Found? {
        let fp = Crypto.fingerprint(key)
        for entry in try entries(Crypto.remoteId(fp)) {
            if let signed = RelayLink.signedKey(entry), signed == key, let box = Json.str(entry, "box") { return Found(fingerprint: fp, publicKey: key, box: box, cert: nil) }
        }
        return nil
    }

    /// A find's entries (at most 4) whose box their own key signed.
    private func entries(_ id: String) throws -> [JSONObject] {
        let reply = try ask(["t": "find", "id": id] as JSONObject, timeoutMs: 10_000)
        var out = [JSONObject]()
        for item in reply["entries"] as? [Any] ?? [] {
            if let entry = item as? JSONObject, out.count < 4, RelayLink.signedKey(entry) != nil { out.append(entry) }
        }
        return out
    }

    /// The raw key of a find entry whose box that key signed, else nil.
    private static func signedKey(_ entry: JSONObject) -> Bytes? {
        guard let pub = Json.str(entry, "pub"), pub.count <= 64, let key = Crypto.fromB64url(pub), key.count == 32,
              boxSigned(pub: key, box: Json.str(entry, "box"), boxSig: Json.str(entry, "boxSig")) else { return nil }
        return key
    }

    /// One sealed message to a device found by its code (or key) and its opened reply.
    public func request(_ pc: Found, body: JSONObject, timeoutMs: Int) throws -> JSONObject {
        let eph = Crypto.x25519Pair()
        guard let boxRaw = Crypto.fromB64url(pc.box) else { throw AutarkError("The device's key is not valid.") }
        let okm = Crypto.hkdf(ikm: try Crypto.x25519(secret: eph.secret, peerPublic: boxRaw), salt: Crypto.concat(eph.pub, boxRaw), info: RelayLink.pairInfo, length: 64)
        let toOwner = Bytes(okm[0..<32])
        let toOpener = Bytes(okm[32..<64])
        let sealed = Crypto.b64url(try Crypto.seal(key: toOwner, counter: 0, plain: Crypto.utf8(Json.write(body))))
        let reply = try ask(["t": "pair", "to": pc.fingerprint, "e": Crypto.b64url(eph.pub), "c": sealed] as JSONObject, timeoutMs: timeoutMs)
        if let error = reply["error"] as? String { throw AutarkError(refusal(error)) }
        guard let c = Json.str(reply, "c"), let raw = Crypto.fromB64url(c), let plain = Crypto.open(key: toOpener, counter: 0, sealed: raw) else {
            throw AutarkError("The reply could not be opened.")
        }
        return try Json.object(Crypto.string(plain))
    }

    /// A tunnel to the pinned PC (or device of the company) `fp`; the opener's ephemeral key is signed with this phone's device key.
    public func open(_ fp: String) throws -> Tunnel {
        let asked = try opening(fp)
        let reply = try ask(asked.frame(Crypto.b64url(Crypto.sign(seed: seed, message: Crypto.utf8(asked.text)))), timeoutMs: 10_000)
        return try opened(reply, asked)
    }

    /// A tunnel asked for: the keys for it and what the opener signs.
    struct Opening {
        let fp: String
        let e: String
        let text: String
        let sendKey: Bytes
        let receiveKey: Bytes
        func frame(_ es: String) -> JSONObject { ["t": "open", "to": fp, "e": e, "es": es] }
    }

    func opening(_ fp: String) throws -> Opening {
        guard let box = presence.box(fp), let boxRaw = Crypto.fromB64url(box) else { throw AutarkError("This device is not online at the meeting server.") }
        let eph = Crypto.x25519Pair()
        let okm = Crypto.hkdf(ikm: try Crypto.x25519(secret: eph.secret, peerPublic: boxRaw), salt: Crypto.concat(eph.pub, boxRaw), info: RelayLink.tunnelInfo, length: 64)
        let e = Crypto.b64url(eph.pub)
        return Opening(fp: fp, e: e, text: RelayLink.tunnelText(e, box), sendKey: Bytes(okm[0..<32]), receiveKey: Bytes(okm[32..<64]))
    }

    static func tunnelText(_ e: String, _ box: String) -> String { "wf-relay-v1|tunnel|\(e)|\(box)" }

    func opened(_ reply: JSONObject, _ asked: Opening) throws -> Tunnel {
        let tid = Json.num(reply, "tid", -1)
        if tid < 0 || reply["t"] as? String != "opened" { throw AutarkError("The meeting server did not open a tunnel.") }
        if reply["held"] as? String == "quota" { events?.limit(at: Clock.nowMs()) } // a signalling tunnel: enough to agree on a way, no more
        else if reply["held"] == nil { events?.limit(at: 0) }
        return tunnel(tid, asked.fp, sendKey: asked.sendKey, receiveKey: asked.receiveKey)
    }

    func tunnel(_ tid: Int, _ fp: String, sendKey: Bytes, receiveKey: Bytes) -> Tunnel {
        let tunnel = Tunnel(tid: tid, peer: fp, link: LinkAdapter(owner: self), sendKey: sendKey, receiveKey: receiveKey,
                            small: own == nil ? nil : PeerChannel.small) // a company's tunnels are as they were
        lock.lock(); tunnels[tid] = tunnel; lock.unlock()
        return tunnel
    }

    /// The tunnels that stand now.
    var openTunnels: [Tunnel] { lock.lock(); defer { lock.unlock() }; return Array(tunnels.values) }

    /// A number for a question to the server.
    func newRef() -> Int { lock.lock(); defer { lock.unlock() }; nextRef += 1; return nextRef - 1 }

    private final class LinkAdapter: TunnelLink {
        weak var owner: RelayLink?
        init(owner: RelayLink) { self.owner = owner }
        func send(_ frame: Bytes) {
            guard let owner = owner, let ws = owner.current() else { return }
            do { try ws.sendBinary(frame) } catch { ws.kill() }
        }
        func close(_ tid: Int) {
            guard let owner = owner else { return }
            owner.lock.lock(); owner.tunnels[tid] = nil; owner.lock.unlock()
            owner.sendJson(["t": "close", "tid": tid] as JSONObject)
        }
    }

    private func ask(_ frameIn: JSONObject, timeoutMs: Int) throws -> JSONObject {
        if !isUp { throw AutarkError("The meeting server is not connected.") }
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
        return "The meeting server could not complete this (\(code)). Try again in a moment."
    }

    func sendJson(_ frame: JSONObject) {
        guard let ws = current() else { return }
        do { try ws.sendText(Json.write(frame)) } catch { ws.kill() }
    }

    // MARK: frames from the server

    public func text(_ text: String) {
        guard let frame = try? Json.object(text), let type = Json.str(frame, "t") else { return }
        if own?.hears(type, frame, on: self) == true { return }
        switch type {
        case "challenge":
            guard let n = Json.str(frame, "n"), n.count <= 64 else { RelayTrace.step("challenge refused", sinceStart()); close(); return }
            RelayTrace.step("challenge", sinceStart())
            sendJson(hello(n, v2: Proofs.n(frame["max"]) >= 2))
            RelayTrace.step("hello sent", sinceStart())
        case "ready":
            for entry in frame["online"] as? [Any] ?? [] { if let map = entry as? JSONObject { seen(map) } }
            RelayTrace.step("ready", sinceStart())
            ready.complete(true)
            own?.person?.ready(on: self)
        case "presence":
            if frame["online"] as? Bool == true { seen(frame) }
            else if presence.gone(Json.str(frame, "fp")) { events?.presence(online: false) }
        case "closed":
            if frame["code"] as? String == "quota" { events?.limit(at: Clock.nowMs()) }
            lock.lock(); let tunnel = tunnels.removeValue(forKey: Json.num(frame, "tid", -1)); lock.unlock()
            tunnel?.ended()
        case "incoming": // this phone accepts no tunnels: only a pinned PC could open one, and it never does
            sendJson(["t": "close", "tid": Json.num(frame, "tid", -1)] as JSONObject)
        case "pair": // nobody pairs with a phone through the server
            sendJson(["t": "pairReply", "ref": frame["ref"] ?? NSNull(), "error": "failed"] as JSONObject)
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
        var hello: JSONObject = ["t": "hello", "v": member == nil ? 1 : 2, "pub": Crypto.b64url(publicKey),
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

    public func binary(_ data: Bytes) {
        if data.count < Tunnel.header { return }
        let tid = (Int(data[0]) << 24) | (Int(data[1]) << 16) | (Int(data[2]) << 8) | Int(data[3])
        lock.lock(); let tunnel = tunnels[tid]; lock.unlock()
        tunnel?.receive(data)
    }

    public func closed(_ reason: String) {
        let ms = sinceStart()
        lock.lock()
        if downFlag { lock.unlock(); return }
        downFlag = true
        if !ready.isDone { RelayTrace.step("socket closed before ready", ms) }
        let waiting = Array(pending.values)
        let open = Array(tunnels.values)
        tunnels.removeAll()
        lock.unlock()
        presence.clear()
        ready.fail(AutarkError(reason))
        for future in waiting { future.fail(AutarkError(reason)) }
        for tunnel in open { tunnel.ended() }
        own?.ended()
        events?.down(reason: reason)
    }

    /// For tests and the status line: this phone's fingerprint.
    public var fingerprint: String { Crypto.fingerprint(publicKey) }
}
