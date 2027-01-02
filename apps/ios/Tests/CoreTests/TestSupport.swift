// Test stand-ins for the other end, written from the desktop sources (not from the Swift code under test): an in-memory pipe pair, a
// company (its key signs certificates; shared/company/proofs.ts), the PC's side of the peer handshake (shared/link/handshake.ts
// serverWelcome, with the link protocol it names) and of the one frame set (devices/phones/link.ts: the RPC server's answers, the PC's
// calls to the phone, live frames, beats, rendezvous/phone.ts's enrol answer), the PC's side of a pairing request by code
// (runtime/remote/requests.ts PAIR_PROTOCOL 2: remote1 with the code, the certificate that proves it, the sealed grant on Accept) and a
// meeting server (services/remote-relay: protocol 2 – a device's company certificate, find by Company ID or My ID, presence of the
// company's devices) running in this process.
import Foundation
import XCTest
@testable import AutarkCore
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

func hexBytes(_ text: String) -> Bytes { Crypto.fromHex(text) }

func vectors() -> JSONObject { (try? Json.object(DesktopVectors.json)) ?? [:] }

func section(_ name: String) -> JSONObject { (vectors()[name] as? JSONObject) ?? [:] }

/// Waits until `condition` holds (polling), failing the test after `seconds`.
@discardableResult
func eventually(_ seconds: Double = 5, _ message: String = "condition", file: StaticString = #filePath, line: UInt = #line, _ condition: () -> Bool) -> Bool {
    let end = Date().addingTimeInterval(seconds)
    while Date() < end {
        if condition() { return true }
        Thread.sleep(forTimeInterval: 0.01)
    }
    XCTFail("timed out waiting for \(message)", file: file, line: line)
    return false
}

// MARK: in-memory pipe

final class MemoryPipe: LinkPipe {
    private let queue = DispatchQueue(label: "memory-pipe")
    private let lock = NSLock()
    fileprivate weak var peer: MemoryPipe?
    private var listener: PipeListener?
    private var closedFlag = false
    var isDirect = false
    var small = false

    static func pair() -> (MemoryPipe, MemoryPipe) {
        let a = MemoryPipe(), b = MemoryPipe()
        a.peer = b
        b.peer = a
        return (a, b)
    }

    func listen(_ listener: PipeListener) { lock.lock(); self.listener = listener; lock.unlock() }
    var isClosed: Bool { lock.lock(); defer { lock.unlock() }; return closedFlag }
    var direct: Bool { isDirect }
    func sendText(_ text: String) { deliver(Crypto.utf8(text), text: true) }
    func sendBinary(_ data: Bytes) { deliver(data, text: false) }

    private func deliver(_ data: Bytes, text: Bool) {
        if isClosed { return }
        guard let target = peer else { return }
        target.queue.async { [weak target] in
            guard let target = target else { return }
            target.lock.lock(); let l = target.listener; let closed = target.closedFlag; target.lock.unlock()
            if !closed { l?.message(data, text: text) }
        }
    }

    func close() {
        lock.lock()
        if closedFlag { lock.unlock(); return }
        closedFlag = true
        let l = listener
        lock.unlock()
        l?.closed()
        peer?.queue.async { [weak peer] in peer?.remoteClosed() }
    }

    fileprivate func remoteClosed() {
        lock.lock()
        if closedFlag { lock.unlock(); return }
        closedFlag = true
        let l = listener
        lock.unlock()
        l?.closed()
    }
}

// MARK: a company (its key signs the certificates)

final class FakeCompany {
    let seed: Bytes
    let pub: String
    let name: String

    let shifted: Bool

    init(seed: Bytes = Crypto.newSeed(), name: String = "Teydra Lab", shifted: Bool = false) {
        self.shifted = shifted
        self.seed = seed
        self.pub = Crypto.b64url(Crypto.ed25519Public(seed: seed))
        self.name = name
    }

    var companyId: String { Crypto.companyId(pub, shifted: shifted) }
    func personalId(_ user: Int) -> String { Crypto.personalId(pub, user) }

    /// The certificate of device `device` of user `user` holding `key`.
    func cert(key: String, device: Int, user: Int) -> JSONObject {
        let text = Proofs.certText(company: pub, device: device, user: user, key: key)
        return ["company": pub, "device": device, "user": user, "key": key, "sig": Crypto.b64url(Crypto.sign(seed: seed, message: Crypto.utf8(text)))]
    }

    /// A list row about the device with `key` (the phone checks only that it is its own; the PCs check the signature).
    func row(key: String, ref: String, device: Int, user: Int, by: String) -> JSONObject {
        ["device": ["n": device, "user": user, "kind": "phone", "name": "iPhone", "key": key, "ref": ref] as JSONObject,
         "user": ["n": user, "kind": "human", "name": "Ana", "role": "member"] as JSONObject, "by": by, "sig": "signed-by-" + by.prefix(6)]
    }

    /// The grant a device of the company hands a phone on Accept (runtime/remote/grant.ts): its numbers, certificate, row, the company
    /// key and name, the company's devices and removals, and its id there.
    func grant(phonePub: String, phoneId: String, device: Int, user: Int, by: String, devices: [JSONObject], removed: [JSONObject] = []) -> JSONObject {
        var key: JSONObject = ["pub": pub, "pkcs8": "MC4CAQAwBQYDK2VwBCIEI" + pub.prefix(20)]
        if shifted { key["shifted"] = true }
        return ["v": 1, "me": ["user": user, "device": device] as JSONObject, "cert": cert(key: phonePub, device: device, user: user),
         "row": row(key: phonePub, ref: phoneId, device: device, user: user, by: by),
         "company": ["key": key, "name": name] as JSONObject,
         "devices": devices as [Any], "removed": removed as [Any], "phone": ["deviceId": phoneId] as JSONObject]
    }

    /// What a phone with `phoneSeed` keeps of this company after its pairing.
    func membership(phoneSeed: Bytes, name: String? = nil, device: Int = 7, user: Int = 2) -> Membership? {
        let pub = Crypto.b64url(Crypto.ed25519Public(seed: phoneSeed))
        var grant = self.grant(phonePub: pub, phoneId: "dev_phone", device: device, user: user, by: "pc-key", devices: [])
        if let name = name { grant["company"] = ["key": ["pub": self.pub, "pkcs8": "MC4CAQAwBQYDK2VwBCIEIA"] as JSONObject, "name": name] as JSONObject }
        return Membership.of(grant, myPub: pub)
    }
}

/// Two made-up companies with one Company ID (apps/desktop/test/fixtures/same-number-companies.json): only their keys tell them apart.
enum SameNumber {
    static let digits = "811926419"
    static func first() -> FakeCompany { FakeCompany(seed: Crypto.fromB64url("2tzn-homHuxynlszhAzdWC0mRnhmva6A8tbhoZqE5G8")!, name: "Teydra Lab") }
    static func second() -> FakeCompany { FakeCompany(seed: Crypto.fromB64url("-dhXwd0lzwQ6D9Hquk2nlTZgoU9UpXHU47ZsTCzQm2U")!, name: "Orchard") }
}

// MARK: the PC's side of the peer handshake and channel

final class FakePcPeer: PipeListener {
    let pipe: LinkPipe
    private let seed: Bytes
    let publicKey: Bytes
    private let trustedPhone: Bytes?
    /// The link protocol the welcome names (3: frames; below: an older Autark).
    private let linkProtocol: Int
    private let lock = NSLock()
    private var hash = Bytes()
    private var phonePub = Bytes()
    private var sendKey = Bytes(), receiveKey = Bytes()
    private var sendCounter: UInt64 = 0
    private var receiveCounter: Int64 = -1
    private var ready = false
    private var welcomed = false
    let authenticated = Future<Bool>()
    var onMessage: ((JSONObject) -> Void)?
    private var helloPhoneStore: String?
    private var helloStore: JSONObject?
    var helloPhone: String? { lock.lock(); defer { lock.unlock() }; return helloPhoneStore }
    /// The hello as the phone sent it (its `p`, its `rows`).
    var hello: JSONObject? { lock.lock(); defer { lock.unlock() }; return helloStore }
    private var lastFrameStore = Bytes()
    /// The newest frame this PC sent (for replay tests).
    var lastFrame: Bytes { lock.lock(); defer { lock.unlock() }; return lastFrameStore }

    init(pipe: LinkPipe, seed: Bytes, trustedPhone: Bytes?, linkProtocol: Int = 3) {
        self.pipe = pipe
        self.seed = seed
        self.publicKey = Crypto.ed25519Public(seed: seed)
        self.trustedPhone = trustedPhone
        self.linkProtocol = linkProtocol
        pipe.listen(self)
    }

    func message(_ data: Bytes, text: Bool) {
        lock.lock(); let isReady = ready; let isWelcomed = welcomed; lock.unlock()
        if !isReady && text {
            guard let object = try? Json.object(Crypto.string(data)) else { pipe.close(); return }
            if object["t"] as? String == "hello", !isWelcomed { hello(object) }
            else if object["t"] as? String == "auth" { auth(object) }
            return
        }
        if !isReady || text { pipe.close(); return }
        var counter: UInt64 = 0
        for i in 0..<8 { counter = (counter << 8) | UInt64(data[i]) }
        lock.lock(); let last = receiveCounter; let key = receiveKey; lock.unlock()
        if last >= 0 && counter <= UInt64(last) { pipe.close(); return }
        guard let plain = Crypto.open(key: key, counter: counter, sealed: data, offset: 8, length: data.count - 8) else { pipe.close(); return }
        lock.lock(); receiveCounter = Int64(counter); lock.unlock()
        if let object = try? Json.object(Crypto.string(plain)) { onMessage?(object) }
    }

    private func hello(_ hello: JSONObject) {
        guard let pubC = Crypto.fromB64url(Json.str(hello, "pub") ?? ""), let ephC = Crypto.fromB64url(Json.str(hello, "eph") ?? ""),
              let nonce = Crypto.fromB64url(Json.str(hello, "n") ?? ""), pubC.count == 32, ephC.count == 32, nonce.count == 16 else { pipe.close(); return }
        if let trusted = trustedPhone, trusted != pubC { pipe.close(); return }
        let eph = Crypto.x25519Pair()
        let h = Crypto.sha256(Crypto.concat(Crypto.utf8("wf-peer-v1"), pubC, ephC, nonce, publicKey, eph.pub))
        let sig = Crypto.sign(seed: seed, message: Crypto.concat(Crypto.utf8("server"), h))
        guard let shared = try? Crypto.x25519(secret: eph.secret, peerPublic: ephC) else { pipe.close(); return }
        let okm = Crypto.hkdf(ikm: shared, salt: h, info: "wf-peer-v1 keys", length: 64)
        lock.lock()
        hash = h; phonePub = pubC; welcomed = true
        receiveKey = Bytes(okm[0..<32]); sendKey = Bytes(okm[32..<64])
        helloPhoneStore = Json.str(hello, "id")
        helloStore = hello
        lock.unlock()
        pipe.sendText(Json.write(["t": "welcome", "v": 1, "p": linkProtocol, "id": "dev_fakepc0000000001", "pub": Crypto.b64url(publicKey), "eph": Crypto.b64url(eph.pub), "sig": Crypto.b64url(sig)] as JSONObject))
    }

    private func auth(_ auth: JSONObject) {
        lock.lock(); let h = hash; let pub = phonePub; lock.unlock()
        let ok = Crypto.verify(publicKey: pub, message: Crypto.concat(Crypto.utf8("client"), h), signature: Crypto.fromB64url(Json.str(auth, "sig") ?? ""))
        if !ok { pipe.close(); authenticated.complete(false); return }
        lock.lock(); ready = true; lock.unlock()
        authenticated.complete(true)
    }

    func send(_ message: JSONObject) {
        lock.lock()
        let counter = sendCounter
        guard let body = try? Crypto.seal(key: sendKey, counter: counter, plain: Crypto.utf8(Json.write(message))) else { lock.unlock(); return }
        sendCounter += 1
        var frame = Bytes()
        for i in 0..<8 { frame.append(UInt8((counter >> UInt64(56 - 8 * i)) & 0xff)) }
        frame.append(contentsOf: body)
        lastFrameStore = frame
        pipe.sendBinary(frame)
        lock.unlock()
    }

    func close() { pipe.close() }

    func closed() {}
}

// MARK: the PC's side of the one frame set (devices/phones/link.ts with the RPC server behind it)

final class FakePcFrames {
    let peer: FakePcPeer
    let name: String
    private let lock = NSLock()
    private var callsStore = [(id: Int, method: String, params: JSONObject)]()
    private var waiting = [Int: Future<JSONObject>]()
    private var nextId = 1
    /// Answers by method: a result, or nil for "Unknown method" (phoneUse.attach, events.*, phone.forget and ping answer by default).
    var answers = [String: (JSONObject) -> Any?]()
    /// The PCs phoneUse.attach answers (rows as myPcs lists them).
    var attachPcs = [JSONObject]()
    /// Calls this PC holds unanswered (a slow answer).
    var hold = Set<String>()
    /// The answer to {t:'enrol'} (nil: an error answer).
    var enrolAnswer: (() -> JSONObject?)?
    private var enrolAskedStore = 0
    var enrolAsked: Int { lock.lock(); defer { lock.unlock() }; return enrolAskedStore }

    init(peer: FakePcPeer, name: String = "Studio PC") {
        self.peer = peer
        self.name = name
        peer.onMessage = { [weak self] message in self?.handle(message) }
    }

    /// The calls the phone made here, in order.
    var calls: [(id: Int, method: String, params: JSONObject)] { lock.lock(); defer { lock.unlock() }; return callsStore }
    func calls(_ method: String) -> [JSONObject] { calls.filter { $0.method == method }.map { $0.params } }

    private func handle(_ message: JSONObject) {
        if message["t"] as? String == "enrol" {
            lock.lock(); enrolAskedStore += 1; lock.unlock()
            if let answer = enrolAnswer?() { var out = answer; out["t"] = "enrolled"; peer.send(out) }
            else { peer.send(["t": "enrolled", "error": "not here"]) }
            return
        }
        guard let id = PageLink.id(message["id"]) else { return }
        if let method = message["method"] as? String {
            let params = message["params"] as? JSONObject ?? [:]
            lock.lock(); callsStore.append((Int(id), method, params)); let held = hold.contains(method); lock.unlock()
            if held { return }
            answer(Int(id), method, params)
            return
        }
        lock.lock(); let future = waiting.removeValue(forKey: Int(id)); lock.unlock()
        future?.complete(message)
    }

    private func answer(_ id: Int, _ method: String, _ params: JSONObject) {
        if let custom = answers[method] {
            if let result = custom(params) { peer.send(["id": id, "result": result]) }
            else { peer.send(["id": id, "error": ["code": "forbidden", "message": "Not allowed here."] as JSONObject]) }
            return
        }
        switch method {
        case "phoneUse.attach": peer.send(["id": id, "result": ["pcs": attachPcs as [Any]] as JSONObject])
        case "events.subscribe", "events.unsubscribe", "phone.forget": peer.send(["id": id, "result": ["ok": true] as JSONObject])
        case "ping": peer.send(["id": id, "result": ["pong": true, "pc": name] as JSONObject])
        default: peer.send(["id": id, "error": ["code": "not_found", "message": "Unknown method \(method)."] as JSONObject])
        }
    }

    /// A call of this PC to the phone (phoneUse.request, sync.have); the reply frame, or nil after `timeout`.
    func call(_ method: String, _ params: JSONObject, timeout: Double = 5) -> JSONObject? {
        let future = Future<JSONObject>()
        lock.lock(); let id = nextId; nextId += 1; waiting[id] = future; lock.unlock()
        peer.send(["id": id, "method": method, "params": params])
        return try? future.get(timeout: timeout)
    }

    func live(_ event: String, _ data: JSONObject) { peer.send(["event": event, "data": data]) }
    func beat() { peer.send(["t": "beat"]) }
}

/// One channel to a fake PC over an in-memory pipe, with its PageLink (the page's and the app's frames).
struct LinkRig {
    let channel: PeerChannel
    let pc: FakePcPeer
    let frames: FakePcFrames
    let link: PageLink
}

/// Hands a channel's frames to a PageLink, as PhoneConnection's channel listener does.
final class LinkListener: PeerListener {
    var link: PageLink?
    var channel: PeerChannel?
    func message(_ message: JSONObject) { if let c = channel { link?.fromPc(c, message) } }
    func closed() { if let c = channel { link?.channelClosed(c) } }
}

func makeLinkRig(pcSeed: Bytes = Bytes(repeating: 0x22, count: 32), linkProtocol: Int = 3) throws -> LinkRig {
    let (phonePipe, pcPipe) = MemoryPipe.pair()
    let pc = FakePcPeer(pipe: pcPipe, seed: pcSeed, trustedPhone: nil, linkProtocol: linkProtocol)
    let frames = FakePcFrames(peer: pc)
    let listener = LinkListener()
    let channel = try PeerChannel.connect(tunnel: phonePipe, seed: Bytes(repeating: 0x11, count: 32), deviceId: "dev_x", pcPublicKey: pc.publicKey, listener: listener)
    XCTAssertEqual(try pc.authenticated.get(timeout: 5), true)
    let holder = Locked<PeerChannel?>(channel)
    let link = PageLink(channels: { holder.value })
    listener.link = link
    listener.channel = channel
    return LinkRig(channel: channel, pc: pc, frames: frames, link: link)
}

/// The page's end of a PageLink in a test: what it heard.
final class FakePage: PageSink {
    private let lock = NSLock()
    private var framesStore = [JSONObject]()
    private var statesStore = [(up: Bool, pc: String?)]()
    var frames: [JSONObject] { lock.lock(); defer { lock.unlock() }; return framesStore }
    var states: [(up: Bool, pc: String?)] { lock.lock(); defer { lock.unlock() }; return statesStore }
    func frame(_ frame: JSONObject) { lock.lock(); framesStore.append(frame); lock.unlock() }
    func state(up: Bool, pc: String?) { lock.lock(); statesStore.append((up, pc)); lock.unlock() }
}

// MARK: the PC's side of a pairing request by code (runtime/remote/requests.ts, PAIR_PROTOCOL 2)

final class FakePcRemote {
    let seed: Bytes
    let publicKey: Bytes
    let deviceId: String
    let name: String
    /// The company this PC belongs to, its numbers there, and the Personal IDs it answers for (its own user's and these).
    let company: FakeCompany
    let device: Int
    let user: Int
    var answersFor = [Int]()
    /// The person whose My ID it answers ("" for none).
    var personName = "Ana"
    var decision = Future<Bool>()
    let phoneDeviceIdSeen = Locked<String?>(nil)
    /// What the grant lists as the company's devices (rows {kind, key, name, ref, addresses?}); this PC is added first.
    var otherDevices = [JSONObject]()
    /// The other PCs of its company that the meeting server knows (FakeRelay fills them in); the grant lists them before `otherDevices`.
    fileprivate(set) var companyPcs = [JSONObject]()
    /// Called once with the phone's key when the person accepted (the PC pins the phone at the meeting server then).
    var onAccepted: ((Bytes) -> Void)?
    /// A different device's certificate in remote1's answer (a forged answer).
    var forgeCert = false
    /// The company whose grant it hands out on Accept (nil: its own).
    var grantCompany: FakeCompany?
    var declineReason = "The person declined on the other device."
    /// Its decline says `again`, whatever this phone told it.
    var declinesAgain = false
    /// How long it holds a wait open before `pending`: the real one up to 55 s. Under a second this phone pauses before it asks again.
    var hold: TimeInterval = 1.1
    /// It does not take a goodbye (`back`): that request ends at once, with `again`.
    var takesNoGoodbye = false
    /// Above 0: the grant comes in pieces of this length; `failParts` requests for the second piece fail first.
    var partSize = 0
    var failParts = 0
    /// Its person types the code the phone shows (remote1's `types`); false: an older device with its own code and an Accept.
    var types = false
    /// Said as remote1's `types` in place of true.
    var typesSaid: Any?
    /// What it does wrong once its person typed the digits; `typedForFour`: it says `typed` to a phone with four.
    enum Slip { case wrongMac, noMac, grantFirst, typedAgain, expired, typedForFour }
    var slip: Slip?
    /// It numbers the tries (typed-code.ts): the last four digits its person types at each one, at once. nil: an older device with one answer and no number.
    var typedEach: [String]? { didSet { decision.complete(true) } }
    /// The try that stands.
    private var at = 1
    /// The step (its `kind`) it answers with an error.
    var refuses: String?
    var refusal = (code: "bad_request", message: "Not now.")
    private var sealed = ""
    private var session = ""
    private var last = ""
    private let ephA = Crypto.x25519Pair()
    private var na = Bytes()
    private var commit = ""
    private var transcript = Bytes()
    private var key = Bytes()
    private var phoneInfo = JSONObject()
    private(set) var code = ""
    private var acceptedTold = false
    private(set) var wasCancelled = false
    /// How often the phone said that its request ends.
    private(set) var cancels = 0
    private(set) var waits = 0
    /// How many digits the phone shows, as each remote2 said it (4 without a word).
    private(set) var digits = [Int]()
    /// Which request over the public relays this one belongs to, as the last remote2 said it.
    private(set) var ask2: String?
    /// Every wait, in order: the phone checked what this device returned for the typed digits.
    private(set) var provedWaits = [Bool]()
    /// The `about` of every wait, in order; "" for a wait without one.
    private(set) var abouts = [String]()
    /// remote2 said that the phone was in this company before.
    private(set) var comesBack = false
    /// The same of every request, in order.
    private(set) var backs = [Bool]()
    /// Who joins, as remote2 said it: "Ana Berg" for someone in the company already, "new Ana Berg" for a new person; nil: it named nobody.
    private(set) var joins: String?
    /// A name already held by one person; only a new account with it is refused.
    var takenName: String?
    /// Older PCs have no way to confirm that they took a name.
    var acknowledgesNames = true
    /// What the first wait that told something said about the phone, opened as the PC opens it; nil when it does not open.
    var about: JSONObject? {
        guard let text = abouts.first(where: { !$0.isEmpty }), let sealed = Crypto.fromB64url(text) else { return nil }
        let own = Crypto.hkdf(ikm: key, salt: transcript, info: "wf-about-v1 seal", length: 32)
        return Crypto.open(key: own, counter: 0, sealed: sealed).flatMap { try? Json.object(Crypto.string($0)) }
    }

    init(seed: Bytes, company: FakeCompany, device: Int = 1, user: Int = 1, name: String = "Studio PC") {
        self.seed = seed
        self.publicKey = Crypto.ed25519Public(seed: seed)
        self.company = company
        self.device = device
        self.user = user
        self.name = name
        self.deviceId = "dev_pc_" + String(Crypto.fingerprint(Crypto.ed25519Public(seed: seed)).prefix(12))
    }

    var pubText: String { Crypto.b64url(publicKey) }
    var cert: JSONObject { company.cert(key: pubText, device: device, user: user) }
    var info: JSONObject { ["id": deviceId, "name": name, "kind": "pc", "pub": pubText, "addresses": [Any]()] }

    func fail(_ message: String, code: String = "bad_request") -> JSONObject { ["ok": false, "error": ["code": code, "message": message] as JSONObject] }

    /// What the code means here: (kind, user), or nil when this device does not answer it.
    func meaning(_ code: String) -> (String, Int)? {
        if code == company.companyId { return ("company", 0) }
        for n in [user] + answersFor where company.personalId(n) == code { return ("personal", n) }
        return nil
    }

    /// The person here types what the phone shows; true: the device takes it. The first four digits have to be this exchange's code.
    @discardableResult func typedThere(_ shown: String) -> Bool {
        guard types, shown.count == (digits.last ?? 4), shown.prefix(4) == code else { return false }
        last = String(shown.dropFirst(4))
        decision.complete(true)
        return true
    }

    /// The proof that `last` was typed at try `n`, and the phone's word that the digits of try `n` were wrong.
    func proof(_ last: String, _ n: Int) -> String { RemotePair.mac(key: key, label: "remote-typed", parts: n == 1 ? [session, last] : [session, last, n]) }
    func againMac(_ n: Int) -> String { RemotePair.mac(key: key, label: "remote-again", parts: [session, n]) }

    func handle(_ body: JSONObject) -> JSONObject {
        if let step = refuses, Json.str(body, "kind") == step { return fail(refusal.message, code: refusal.code) }
        switch Json.str(body, "kind") {
        case "remote1":
            guard Json.num(body, "v", 0) == 2, let device = body["device"] as? JSONObject, let ephB = Crypto.fromB64url(Json.str(body, "eph") ?? ""),
                  let meant = meaning(Json.str(body, "code") ?? "") else { return fail("bad remote1") }
            let (kind, n) = meant
            phoneInfo = device
            phoneDeviceIdSeen.value = Json.str(device, "id")
            session = Crypto.b64url(Crypto.random(12))
            na = Crypto.random(16)
            commit = RemotePair.commitment(ephA: ephA.pub, ephB: ephB, na: na)
            transcript = RemotePair.transcript(a: info, b: device, ephA: ephA.pub, ephB: ephB, commit: commit, role: Proofs.role(kind: kind, user: n))
            guard let shared = try? Crypto.x25519(secret: ephA.secret, peerPublic: ephB) else { return fail("weak") }
            key = Crypto.hkdf(ikm: shared, salt: transcript, info: "wf-remote-v1 key", length: 32)
            var answer: JSONObject = ["ok": true, "session": session, "commit": commit, "eph": Crypto.b64url(ephA.pub), "device": info, "kind": kind,
                                      "cert": forgeCert ? FakeCompany().cert(key: pubText, device: device.count, user: 1) : cert, "company": company.name]
            if kind == "personal" { answer["user"] = n; answer["person"] = personName }
            if types { answer["types"] = typesSaid ?? true }
            return answer
        case "remote2":
            guard Json.str(body, "session") == session, let nb = Crypto.fromB64url(Json.str(body, "nb") ?? ""),
                  let pubB = Crypto.fromB64url(Json.str(phoneInfo, "pub") ?? ""),
                  Crypto.verify(publicKey: pubB, message: RemotePair.signed("B", transcript), signature: Crypto.fromB64url(Json.str(body, "sig") ?? "")) else { return fail("bad remote2") }
            code = RemotePair.code(t: transcript, na: na, nb: nb)
            comesBack = body["back"] as? Bool == true
            backs.append(comesBack)
            digits.append(Json.num(body, "digits", 4))
            ask2 = Json.str(body, "ask2")
            joins = nil
            if let named = Json.str(body, "name") {
                let new = body["new"] as? Bool == true
                guard Json.str(body, "mac") == RemotePair.mac(key: key, label: "remote-name", parts: [session, named, new]) else { return fail("bad name") }
                joins = (new ? "new " : "") + named
                if new, named == takenName {
                    return fail("Someone called \(named) is already in this company. Use another name – or My ID, if that is you.", code: "conflict")
                }
            }
            var answer: JSONObject = ["ok": true, "na": Crypto.b64url(na), "sig": Crypto.b64url(Crypto.sign(seed: seed, message: RemotePair.signed("A", transcript)))]
            if joins != nil, acknowledgesNames { answer["named"] = true }
            return answer
        case "remote3":
            if body["part"] != nil {
                let part = Json.num(body, "part", -1)
                if part == 1, failParts > 0 { failParts -= 1; return fail("rate_limited") }
                guard part >= 0, part * partSize < sealed.count, Json.str(body, "mac") == RemotePair.mac(key: key, label: "remote-part", parts: [session, part]) else { return ["ok": true, "status": "expired"] }
                return ["ok": true, "status": "part", "part": part, "grant": String(sealed.dropFirst(part * partSize).prefix(partSize))]
            }
            guard Json.str(body, "session") == session, Json.str(body, "mac") == RemotePair.mac(key: key, label: "remote-wait", parts: [session]) else { return fail("bad mac") }
            waits += 1
            abouts.append(Json.str(body, "about") ?? "")
            let proved = body["proved"] as? Bool == true
            provedWaits.append(proved)
            if takesNoGoodbye, comesBack { return ["ok": true, "status": "declined", "reason": declineReason, "again": true] }
            if let each = typedEach, !proved, digits.last == 8, slip != .grantFirst {
                if Json.str(body, "again") == againMac(at) { at += 1 }
                guard at <= each.count else { Thread.sleep(forTimeInterval: hold); return ["ok": true, "status": "pending"] }
                return ["ok": true, "status": "typed", "try": at, "typed": proof(each[at - 1], at)]
            }
            guard let accepted = try? decision.get(timeout: hold) else { return ["ok": true, "status": "pending"] }
            if !accepted {
                var answer: JSONObject = ["ok": true, "status": "declined", "reason": declineReason]
                if declinesAgain { answer["again"] = true }
                return answer
            }
            if slip == .typedForFour || (digits.last == 8 && (!proved || slip == .typedAgain) && slip != .grantFirst) {
                if slip == .expired { return ["ok": true, "status": "expired"] }
                var answer: JSONObject = ["ok": true, "status": "typed"]
                if slip != .noMac { answer["typed"] = RemotePair.mac(key: slip == .wrongMac ? Crypto.random(32) : key, label: "remote-typed", parts: [session, last]) }
                return answer
            }
            let device: JSONObject = ["id": deviceId, "name": name, "pub": pubText]
            let phonePub = Json.str(phoneInfo, "pub") ?? ""
            if !acceptedTold, let pub = Crypto.fromB64url(phonePub) { acceptedTold = true; onAccepted?(pub) }
            let devices = [["kind": "pc", "key": pubText, "name": name, "ref": deviceId] as JSONObject] + companyPcs + otherDevices
            let grant = (grantCompany ?? company).grant(phonePub: phonePub, phoneId: "dev_phoneaccepted0001", device: 9, user: user, by: pubText, devices: devices)
            sealed = Proofs.sealGrant(sessionKey: key, transcript: transcript, json: Json.write(grant))
            var answer: JSONObject = ["ok": true, "status": "accepted", "device": device,
                                      "mac": RemotePair.mac(key: key, label: "remote-accept", parts: [device, Crypto.b64url(transcript)])]
            if partSize > 0, body["parts"] as? Bool == true { answer["parts"] = (sealed.count + partSize - 1) / partSize } else { answer["grant"] = sealed }
            return answer
        case "remoteCancel":
            wasCancelled = true
            cancels += 1
            return ["ok": true]
        default:
            return fail("unknown step")
        }
    }
}

// MARK: a meeting server in this process (services/remote-relay, protocol 2)

final class FakeRelay: WebSocketConnector {
    final class Device {
        let fp: String
        let pub: Bytes
        let box: String
        let boxSig: String
        var peers: Set<String>
        var findable: Bool
        /// Protocol 2: the company key of its certificate, the certificate itself.
        var company: String?
        var cert: JSONObject?
        weak var socket: FakeSocket?
        init(fp: String, pub: Bytes, box: String, boxSig: String, peers: Set<String>, findable: Bool) {
            self.fp = fp; self.pub = pub; self.box = box; self.boxSig = boxSig; self.peers = peers; self.findable = findable
        }
    }

    /// A device of a company the server knows (a PC, or a wake helper without a company): its keys, what it answers and its channel's PC side.
    final class Pc {
        let seed: Bytes
        let publicKey: Bytes
        let fingerprint: String
        let box = Crypto.x25519Pair()
        var peers = Set<String>()
        let remote: FakePcRemote
        /// nil: a device without a certificate (a wake helper), found under its own key's Remote ID.
        let company: FakeCompany?
        /// The link protocol its welcome names.
        var linkProtocol = 3
        /// Online at the server, but it never answers an open (a frozen device). Set before it is added.
        var frozen = false
        var onPeer: ((FakePcPeer, FakePcFrames) -> Void)?
        /// The wake helper's side (sleeper.ts): the sealed wake request and the key of the phone that sent it; its answer.
        var wakeHandler: ((JSONObject, Bytes) -> JSONObject)?
        init(seed: Bytes, company: FakeCompany?, device: Int = 1, user: Int = 1, name: String = "Studio PC") {
            self.seed = seed
            self.publicKey = Crypto.ed25519Public(seed: seed)
            self.fingerprint = Crypto.fingerprint(publicKey)
            self.company = company
            self.remote = FakePcRemote(seed: seed, company: company ?? FakeCompany(), device: device, user: user, name: name)
        }
        var remoteId: String { Crypto.remoteId(fingerprint) }
        var pubText: String { Crypto.b64url(publicKey) }
        var boxPub: String { Crypto.b64url(box.pub) }
        var boxSig: String { Crypto.b64url(Crypto.sign(seed: seed, message: Crypto.utf8("wf-relay-v1|box|" + boxPub))) }
        /// As the grant and phoneUse.attach list it.
        var row: JSONObject { ["kind": "pc", "key": pubText, "name": remote.name, "ref": remote.deviceId] }
        var attachRow: JSONObject { ["fingerprint": fingerprint, "publicKey": pubText, "name": remote.name, "deviceId": remote.deviceId] }
    }

    private let lock = NSRecursiveLock()
    private var devices = [String: Device]()
    private var sockets = [FakeSocket]()
    var pcs = [String: Pc]()
    var directOnly = true
    var companyNumbers = false
    var confirmsNumber = true
    var omitKind = false
    let legacyPeer = Locked(false)
    var wrongAnswer = false
    var rtcStatus = false // Old Door/upgrade tests still exercise the lower-priority pipe.
    let controls = Locked<[JSONObject]>([])
    private var pipes = [(FakeSocket, MemoryPipe)]()
    private var connectsStore = 0
    private var lastSocketStore: FakeSocket?
    var connects: Int { lock.lock(); defer { lock.unlock() }; return connectsStore }
    var lastSocket: FakeSocket? { lock.lock(); defer { lock.unlock() }; return lastSocketStore }
    private var helloCountStore = 0
    private var hellosStore = [JSONObject]()
    var helloCount: Int { lock.lock(); defer { lock.unlock() }; return helloCountStore }
    /// The hellos the phones sent (their v, cert, users).
    var hellos: [JSONObject] { lock.lock(); defer { lock.unlock() }; return hellosStore }
    var onFind: (() -> Void)?
    var failIntroduction: Int?
    /// So many next channels never open although both descriptions arrived; the seconds each dial was given.
    let lostDials = Locked(0)
    let dials = Locked<[TimeInterval]>([])
    var onLostDial: (() -> Void)?
    private var findsStore = [JSONObject]()
    /// The searches the phones sent. Like an older server this one passes over what a search adds to its digits.
    var finds: [JSONObject] { lock.lock(); defer { lock.unlock() }; return findsStore }
    /// It answers a search by digits alone as a newer server does when several companies have them: it says so and names only the
    /// devices without a certificate (a Pc without a company).
    var tellsSeveral = false
    /// It answers every search with its own limit (too many requests from this address).
    var limitsFinds = false
    /// The protocol the challenge offers (`max`).
    var max = 2
    /// So many times the socket ends as this phone takes its request back, before the other device hears it.
    var losesCancels = 0
    /// While true, `connect` fails (the meeting server is down).
    var down = false
    private var peersStore = [FakePcPeer]()
    private var frameSidesStore = [FakePcFrames]()
    var peers: [FakePcPeer] { lock.lock(); defer { lock.unlock() }; return peersStore }
    var frameSides: [FakePcFrames] { lock.lock(); defer { lock.unlock() }; return frameSidesStore }
    /// The PCs phoneUse.attach answers on every new channel (rows as myPcs lists them).
    var attachPcs = [JSONObject]()
    /// Why every tunnel is only a small one ("quota"); nil: full tunnels. Set before the phone connects.
    var held: String?
    /// Devices (fingerprints) whose tunnel the meeting server refuses to open while they stay online; how often each was asked.
    var failOpenTo: Set<String> { get { lock.lock(); defer { lock.unlock() }; return failing } set { lock.lock(); failing = newValue; lock.unlock() } }
    private var failing = Set<String>()
    private var attemptsByPc = [String: Int]()
    func openAttempts(to fp: String) -> Int { lock.lock(); defer { lock.unlock() }; return attemptsByPc[fp] ?? 0 }

    func addPc(_ pc: Pc, findable: Bool = true) {
        lock.lock(); defer { lock.unlock() }
        pc.remote.onAccepted = { [weak self, weak pc] phonePub in // the pairing's thread: under the relay's lock, which control() reads under
            self?.lock.lock(); pc?.peers.insert(Crypto.fingerprint(phonePub)); self?.lock.unlock()
        }
        pcs[pc.fingerprint] = pc
        let device = Device(fp: pc.fingerprint, pub: pc.publicKey, box: pc.boxPub, boxSig: pc.boxSig, peers: pc.peers, findable: findable)
        if let company = pc.company { device.company = company.pub; device.cert = pc.remote.cert }
        devices[pc.fingerprint] = device
    }

    /// The PC's grant lists every PC of its company the server knows.
    func companyRows(_ company: FakeCompany) -> [JSONObject] {
        lock.lock(); defer { lock.unlock() }
        return pcs.values.filter { $0.company === company }.sorted { $0.fingerprint < $1.fingerprint }.map { $0.row }
    }

    /// Two devices see each other: mutual pins, or one company (protocol 2 on both sides).
    private func visible(_ phone: Device, _ pc: Pc) -> Bool {
        if phone.peers.contains(pc.fingerprint) && pc.peers.contains(phone.fp) { return true }
        return phone.company != nil && phone.company == pc.company?.pub
    }

    private func entry(_ pc: Pc, for phone: Device) -> JSONObject {
        var out: JSONObject = ["fp": pc.fingerprint, "box": pc.boxPub, "boxSig": pc.boxSig]
        if phone.company != nil, let company = pc.company { out["pub"] = pc.pubText; out["cert"] = company.cert(key: pc.pubText, device: pc.remote.device, user: pc.remote.user) }
        return out
    }

    func removePcOnline(_ pc: Pc) {
        lock.lock()
        devices[pc.fingerprint] = nil
        let phones = devices.values.filter { $0.socket != nil && visible($0, pc) }
        lock.unlock()
        for phone in phones { phone.socket?.deliver(["t": "presence", "fp": pc.fingerprint, "online": false] as JSONObject) }
    }

    func pcCameOnline(_ pc: Pc) {
        addPc(pc)
        lock.lock(); let phones = devices.values.filter { $0.socket != nil && visible($0, pc) }; lock.unlock()
        for phone in phones {
            var frame = entry(pc, for: phone)
            frame["t"] = "presence"; frame["online"] = true
            phone.socket?.deliver(frame)
        }
    }

    func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink {
        lock.lock(); connectsStore += 1; let isDown = down; lock.unlock()
        if isDown { throw AutarkError("refused") }
        let socket = FakeSocket(relay: self, listener: listener)
        lock.lock(); sockets.append(socket); lastSocketStore = socket; lock.unlock()
        return socket
    }

    func killAllSockets() {
        lock.lock(); let all = sockets; lock.unlock()
        for socket in all { socket.kill() }
    }

    // frames from a phone – under the relay's lock: a test adds or removes devices meanwhile (the lock is recursive; nothing in here waits)
    fileprivate func control(_ socket: FakeSocket, _ frame: JSONObject) {
        lock.lock(); defer { lock.unlock() }
        let type = Json.str(frame, "t") ?? ""
        controls.with { $0.append(frame) }
        if socket.device == nil {
            guard type == "hello", let pub = Crypto.fromB64url(Json.str(frame, "pub") ?? ""), pub.count == 32,
                  Crypto.verify(publicKey: pub, message: Crypto.utf8("wf-relay-v1|hello|" + socket.challenge), signature: Crypto.fromB64url(Json.str(frame, "sig") ?? "")),
                  let box = Json.str(frame, "box"), let boxSig = Json.str(frame, "boxSig"),
                  Crypto.verify(publicKey: pub, message: Crypto.utf8("wf-relay-v1|box|" + box), signature: Crypto.fromB64url(boxSig)) else {
                socket.kill(); return
            }
            let peers = Set((frame["peers"] as? [Any] ?? []).compactMap { $0 as? String })
            let device = Device(fp: Crypto.fingerprint(pub), pub: pub, box: box, boxSig: boxSig, peers: peers, findable: frame["findable"] as? Bool == true)
            if Json.num(frame, "v", 1) >= 2, let cert = Proofs.cert(frame["cert"], key: Crypto.b64url(pub)) { device.company = cert.company; device.cert = cert.json }
            device.socket = socket
            lock.lock(); helloCountStore += 1; hellosStore.append(frame); devices[device.fp] = device; socket.device = device
            let online: [Any] = pcs.values.filter { devices[$0.fingerprint] != nil && visible(device, $0) }.sorted { $0.fingerprint < $1.fingerprint }.map { entry($0, for: device) }
            lock.unlock()
            var ready: JSONObject = ["t": "ready", "fp": device.fp, "online": online]
            if directOnly { ready["directOnly"] = true }
            socket.deliver(ready)
            return
        }
        let ref = frame["ref"]
        func error(_ code: String) { var f: JSONObject = ["t": "error", "code": code]; if let r = ref { f["ref"] = r }; socket.deliver(f) }
        switch type {
        case "company":
            guard companyNumbers, Json.str(frame, "op") == "have", let claim = frame["claim"] as? JSONObject,
                  Set(claim.keys) == ["company", "number"], let pub = socket.device?.company, Json.str(claim, "company") == pub,
                  Json.str(claim, "number") == Crypto.companyId(pub, shifted: true) else { return error("bad_request") }
            socket.deliver(["t": "number", "ref": ref ?? NSNull(), "yes": confirmsNumber] as JSONObject)
        case "find":
            guard let id = Json.str(frame, "id") else { return error("bad_request") }
            lock.lock()
            findsStore.append(frame)
            onFind?()
            if limitsFinds { lock.unlock(); return error("rate_limited") }
            if tellsSeveral, frame["company"] == nil, frame["fp"] == nil {
                var plain = [Any]()
                for pc in pcs.values where pc.company == nil { plain.append(["pub": pc.pubText, "box": pc.boxPub, "boxSig": pc.boxSig] as JSONObject) }
                lock.unlock()
                socket.deliver(["t": "found", "ref": ref ?? NSNull(), "entries": plain, "several": true] as JSONObject)
                return
            }
            var entries = [Any]()
            for pc in pcs.values.sorted(by: { $0.fingerprint < $1.fingerprint }) where devices[pc.fingerprint]?.findable == true {
                var out: JSONObject = ["pub": pc.pubText, "box": pc.boxPub, "boxSig": pc.boxSig]
                if let company = pc.company { // protocol 2: found under the Company ID and the Personal IDs it answers for, never its own Remote ID
                    guard let meant = pc.remote.meaning(id) else { continue }
                    out["cert"] = pc.remote.cert
                    if meant.0 == "personal" { out["as"] = meant.1 }
                    _ = company
                } else if pc.remoteId != id { continue }
                entries.append(out)
                socket.grants.insert(pc.fingerprint)
            }
            lock.unlock()
            var found: JSONObject = ["t": "found", "ref": ref ?? NSNull(), "entries": entries]
            if Json.str(frame, "kind") == "company", !omitKind { found["kind"] = "company" }
            socket.deliver(found)
        case "intro":
            guard Set(frame.keys) == ["t", "op", "ref", "to", "sdp"], Json.str(frame, "op") == "offer",
                  let to = Json.str(frame, "to"), let pc = pcs[to], let device = socket.device, devices[to] != nil,
                  socket.grants.remove(to) != nil || visible(device, pc) else { return error("unavailable") }
            if legacyPeer.value { return error("update_required") }
            attemptsByPc[to, default: 0] += 1
            if failOpenTo.contains(to) || (failIntroduction != nil && attemptsByPc[to] == failIntroduction) { return error("unavailable") }
            if pc.frozen { return }
            socket.deliver(["t": "intro", "ref": ref ?? NSNull(), "from": to, "pub": wrongAnswer ? "" : pc.pubText,
                            "op": "answer", "sdp": FakeSocket.sdp("active")])
        case "beat": return
        default: XCTFail("Unexpected meeting server command: " + type); error("bad_request")
        }
    }

    private final class PairEnd: PipeListener {
        let handle: (JSONObject) -> Void
        init(_ handle: @escaping (JSONObject) -> Void) { self.handle = handle }
        func message(_ data: Bytes, text: Bool) {
            guard text, let frame = try? Json.object(Crypto.string(data)) else { return XCTFail("Invalid pair message") }
            handle(frame)
        }
        func closed() {}
    }

    fileprivate func peerPipe(_ socket: FakeSocket, _ fp: String, _ pairing: Bool) throws -> LinkPipe {
        lock.lock(); defer { lock.unlock() }
        guard let pc = pcs[fp], let device = socket.device else { throw AutarkError("offline") }
        let (phone, end) = MemoryPipe.pair()
        pipes.append((socket, end))
        phone.isDirect = rtcStatus
        if pairing {
            end.listen(PairEnd { [weak self, weak end] frame in
                if let end { self?.pair(socket, pc, end, frame) }
            })
        } else {
            phone.small = held != nil
            let peer = FakePcPeer(pipe: end, seed: pc.seed, trustedPhone: device.pub, linkProtocol: pc.linkProtocol)
            let frames = FakePcFrames(peer: peer, name: pc.remote.name)
            frames.attachPcs = attachPcs
            peersStore.append(peer)
            frameSidesStore.append(frames)
            pc.onPeer?(peer, frames)
        }
        return phone
    }

    private func pair(_ socket: FakeSocket, _ pc: Pc, _ end: MemoryPipe, _ frame: JSONObject) {
        lock.lock(); defer { lock.unlock() }
        func error(_ code: String) { end.sendText(Json.write(["t": "pairReply", "error": code])) }
        guard Set(frame.keys) == ["t", "e", "c"], Json.str(frame, "t") == "pair", let e = Json.str(frame, "e"), let c = Json.str(frame, "c"),
              let eRaw = Crypto.fromB64url(e), let sealed = Crypto.fromB64url(c) else { return error("unavailable") }
        guard let shared = try? Crypto.x25519(secret: pc.box.secret, peerPublic: eRaw) else { return error("bad_request") }
        let okm = Crypto.hkdf(ikm: shared, salt: Crypto.concat(eRaw, pc.box.pub), info: RelayLink.pairInfo, length: 64)
        guard let plain = Crypto.open(key: Bytes(okm[0..<32]), counter: 0, sealed: sealed), let request = try? Json.object(Crypto.string(plain)) else { return error("failed") }
        let key = Bytes(okm[32..<64])
        if request["op"] as? String == "wake" { // the wake helper's request: the body itself, signed by the phone's device key
            let phonePub = socket.device?.pub ?? Bytes()
            spawn("fake-relay-wake") {
                let reply = pc.wakeHandler?(request, phonePub) ?? ["ok": false, "error": ["code": "forbidden"] as JSONObject] as JSONObject
                guard let out = try? Crypto.seal(key: key, counter: 0, plain: Crypto.utf8(Json.write(reply))) else { return }
                end.sendText(Json.write(["t": "pairReply", "c": Crypto.b64url(out)]))
            }
            return
        }
        guard request["op"] as? String == "pair", let body = request["body"] as? JSONObject else { return error("failed") }
        if losesCancels > 0, body["kind"] as? String == "remoteCancel" {
            losesCancels -= 1
            spawn("fake-relay-lost") { socket.kill() }
            return
        }
        if let company = pc.company, body["kind"] as? String == "remote1" { pc.remote.companyPcs = companyRows(company).filter { Json.str($0, "key") != pc.pubText } }
        spawn("fake-peer-pair") { // the real peer holds the request open until the device answers: the same, off this thread
            let reply = pc.remote.handle(body)
            guard let out = try? Crypto.seal(key: key, counter: 0, plain: Crypto.utf8(Json.write(reply))) else { return }
            end.sendText(Json.write(["t": "pairReply", "c": Crypto.b64url(out)]))
        }
    }

    fileprivate func socketClosed(_ socket: FakeSocket) {
        lock.lock()
        let mine = pipes.filter { $0.0 === socket && !rtcStatus }
        pipes.removeAll { $0.0 === socket && !rtcStatus }
        if let device = socket.device, devices[device.fp]?.socket === socket { devices[device.fp] = nil }
        lock.unlock()
        for (_, end) in mine { end.close() }
    }

    func closeTunnels() {
        lock.lock(); let all = pipes; pipes.removeAll(); lock.unlock()
        for (_, end) in all { end.close() }
    }
}

final class FakeSocket: WebSocketLink, DirectDialer {
    var grants = Set<String>()
    static func sdp(_ setup: String) -> String {
        ["v=0", "o=- 123 2 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=group:BUNDLE 0",
         "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0",
         "a=mid:0", "a=ice-ufrag:abcd", "a=ice-pwd:abcdefghijklmnopqrstuv",
         "a=fingerprint:sha-256 " + String(repeating: "AB:", count: 31) + "AB", "a=setup:" + setup,
         "a=sctp-port:5000", "a=candidate:1 1 udp 100 192.0.2.1 5000 typ host", "a=end-of-candidates", ""].joined(separator: "\r\n")
    }
    func dial(_ fp: String, pairing: Bool, within: TimeInterval, exchange: (String) throws -> String) throws -> LinkPipe {
        _ = try exchange(Self.sdp("actpass"))
        relay.dials.with { $0.append(within) }
        if relay.lostDials.with({ left -> Bool in guard left > 0 else { return false }; left -= 1; return true }) {
            relay.onLostDial?()
            throw NoDirectPath()
        }
        return try relay.peerPipe(self, fp, pairing)
    }
    private let relay: FakeRelay
    private weak var listener: WebSocketListener?
    private let queue = DispatchQueue(label: "fake-socket")
    private let lock = NSLock()
    private var started = false
    private var closedFlag = false
    private var last = Date().timeIntervalSince1970
    private var count = 0
    let challenge = Crypto.b64url(Crypto.random(32))
    var device: FakeRelay.Device?
    var pingsSeen = 0
    private var answers = true
    private var owed = false
    /// False: the server never answers a ping (a connection that died silently). Set by a test while the link's threads ping.
    /// True again: it was only busy, and the answer it still owes comes now.
    var answerPings: Bool {
        get { lock.lock(); defer { lock.unlock() }; return answers }
        set {
            lock.lock(); answers = newValue; let late = newValue && owed; if late { owed = false }; lock.unlock()
            if late { queue.async { [self] in touch() } }
        }
    }

    init(relay: FakeRelay, listener: WebSocketListener) { self.relay = relay; self.listener = listener }

    func start() {
        lock.lock(); started = true; lock.unlock()
        var challengeFrame: JSONObject = ["t": "challenge", "v": 1, "n": challenge, "max": relay.max]
        if relay.companyNumbers { challengeFrame["companyNumbers"] = 1 }
        deliver(challengeFrame)
    }

    var isClosed: Bool { lock.lock(); defer { lock.unlock() }; return closedFlag }
    var lastFrameAt: TimeInterval { lock.lock(); defer { lock.unlock() }; return last }
    var frames: Int { lock.lock(); defer { lock.unlock() }; return count }

    private func touch() { lock.lock(); last = Date().timeIntervalSince1970; count += 1; lock.unlock() }

    func sendText(_ text: String) throws {
        if isClosed { throw AutarkError("closed") }
        queue.async { [self] in
            guard let frame = try? Json.object(text) else { return }
            relay.control(self, frame)
        }
    }

    func sendBinary(_ data: Bytes) throws {
        if isClosed { throw AutarkError("closed") }
        XCTFail("Binary to introduction service")
    }

    func ping() throws {
        if isClosed { throw AutarkError("closed") }
        lock.lock(); pingsSeen += 1; let answer = answers; if !answer { owed = true }; lock.unlock()
        if answer { queue.async { [self] in touch() } }
    }

    func deliver(_ frame: JSONObject) {
        queue.async { [self] in
            if isClosed { return }
            touch()
            listener?.text(Json.write(frame))
        }
    }

    func deliverBinary(_ data: Bytes) {
        queue.async { [self] in
            if isClosed { return }
            touch()
            listener?.binary(data)
        }
    }

    func close() { kill() }

    func kill() {
        lock.lock()
        if closedFlag { lock.unlock(); return }
        closedFlag = true
        let l = listener
        lock.unlock()
        relay.socketClosed(self)
        queue.async { l?.closed("closed") }
    }
}

