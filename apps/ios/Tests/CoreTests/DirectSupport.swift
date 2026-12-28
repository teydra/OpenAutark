// Test stand-ins for the direct way: a PC's peer listener (`/peer/phone`) in this process – each connect to a hosted address
// makes a WebSocketLink over an in-memory pipe to the PC's side of the peer handshake and the one frame set (TestSupport) – a
// connector that sends wss:// to the in-process meeting server and ws:// to those listeners, and a plain LinkPipe for Route.
// Written from the desktop sources (http/peer.ts, rendezvous/phone.ts), not from the Swift code under test.
import Foundation
@testable import AutarkCore

/// A WebSocketLink over one end of a MemoryPipe: what URLSession would give the app for a direct socket.
final class PipeSocket: WebSocketLink, PipeListener {
    private let pipe: MemoryPipe
    private weak var listener: WebSocketListener?
    private let lock = NSLock()
    private var closedFlag = false
    private var word = "closed"
    private var last = Date().timeIntervalSince1970
    private var count = 0
    private(set) var pings = 0
    private var answers = true
    /// False: the other end never answers a ping (a dead Wi-Fi). Set by a test while the socket's threads ping.
    var answerPings: Bool {
        get { lock.lock(); defer { lock.unlock() }; return answers }
        set { lock.lock(); answers = newValue; lock.unlock() }
    }

    init(pipe: MemoryPipe, listener: WebSocketListener) {
        self.pipe = pipe
        self.listener = listener
        pipe.listen(self)
    }

    func start() {}
    var isClosed: Bool { lock.lock(); defer { lock.unlock() }; return closedFlag }
    var lastFrameAt: TimeInterval { lock.lock(); defer { lock.unlock() }; return last }
    var frames: Int { lock.lock(); defer { lock.unlock() }; return count }

    private func touch() { lock.lock(); last = Date().timeIntervalSince1970; count += 1; lock.unlock() }

    /// Makes the socket look silent for `seconds` (checkAlive's quiet time).
    func backdate(_ seconds: TimeInterval) { lock.lock(); last -= seconds; lock.unlock() }

    func sendText(_ text: String) throws { if isClosed { throw AutarkError("closed") }; pipe.sendText(text) }
    func sendBinary(_ data: Bytes) throws { if isClosed { throw AutarkError("closed") }; pipe.sendBinary(data) }

    func ping() throws {
        if isClosed { throw AutarkError("closed") }
        lock.lock(); pings += 1; let answer = answers; lock.unlock()
        if answer { touch() }
    }

    func close() { pipe.close() }
    func kill() { lock.lock(); word = "killed"; lock.unlock(); pipe.close() }

    func message(_ data: Bytes, text: Bool) {
        touch()
        if text { listener?.text(Crypto.string(data)) } else { listener?.binary(data) }
    }

    func closed() {
        lock.lock()
        if closedFlag { lock.unlock(); return }
        closedFlag = true
        let said = word
        lock.unlock()
        listener?.closed(said)
    }
}

/// The peer listeners of some PCs: `host` an address, and a connect to `ws://<address>/peer/phone` reaches it.
final class FakeDirect: WebSocketConnector {
    private struct Host { let pc: FakeRelay.Pc; let seed: Bytes? }
    private let lock = NSLock()
    private var hosts = [String: Host]()
    private var mutes = Set<String>()
    private var attemptsStore = [String](), optionsStore = [WebSocketOptions](), peersStore = [FakePcPeer](), frameSidesStore = [FakePcFrames](), socketsStore = [PipeSocket]()
    var attempts: [String] { lock.lock(); defer { lock.unlock() }; return attemptsStore }
    var options: [WebSocketOptions] { lock.lock(); defer { lock.unlock() }; return optionsStore }
    var peers: [FakePcPeer] { lock.lock(); defer { lock.unlock() }; return peersStore }
    var frameSides: [FakePcFrames] { lock.lock(); defer { lock.unlock() }; return frameSidesStore }
    var sockets: [PipeSocket] { lock.lock(); defer { lock.unlock() }; return socketsStore }
    /// How long a refused connect takes before it fails (a silent address).
    var failDelay: TimeInterval = 0
    /// How long a hosted address takes to open. Set before the connection starts, as failDelay.
    var openDelay: TimeInterval = 0
    /// Optional answer to an older phone, set before connecting.
    var enrolAnswer: (() -> JSONObject?)?

    /// A PC listening on `address` ("192.168.1.20:47812"); `impostorSeed`: another device with another key answers there.
    func host(_ address: String, pc: FakeRelay.Pc, impostorSeed: Bytes? = nil) {
        lock.lock(); hosts[address] = Host(pc: pc, seed: impostorSeed); lock.unlock()
    }

    /// A socket at `address` opens and never says a word.
    func mute(_ address: String) { lock.lock(); mutes.insert(address); lock.unlock() }

    func unhost(_ address: String) { lock.lock(); hosts[address] = nil; lock.unlock() }

    func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink {
        try connect(url: url, listener: listener, options: .relay)
    }

    func connect(url: String, listener: WebSocketListener, options: WebSocketOptions) throws -> WebSocketLink {
        lock.lock(); attemptsStore.append(url); optionsStore.append(options); lock.unlock()
        let suffix = "/peer/phone"
        guard url.hasPrefix("ws://"), url.hasSuffix(suffix) else { throw AutarkError("not a peer address") }
        let address = String(url.dropFirst(5).dropLast(suffix.count))
        lock.lock(); let entry = hosts[address]; let mute = mutes.contains(address); let delay = failDelay; lock.unlock()
        if mute {
            let socket = PipeSocket(pipe: MemoryPipe(), listener: listener)
            lock.lock(); socketsStore.append(socket); lock.unlock()
            return socket
        }
        guard let host = entry else {
            if delay > 0 { Thread.sleep(forTimeInterval: delay) }
            throw AutarkError("The connection was refused.")
        }
        if openDelay > 0 { Thread.sleep(forTimeInterval: openDelay) }
        let (phoneEnd, pcEnd) = MemoryPipe.pair()
        let peer = FakePcPeer(pipe: pcEnd, seed: host.seed ?? host.pc.seed, trustedPhone: nil)
        let served = FakePcFrames(peer: peer, name: host.pc.remote.name)
        served.enrolAnswer = enrolAnswer
        let socket = PipeSocket(pipe: phoneEnd, listener: listener)
        lock.lock(); peersStore.append(peer); frameSidesStore.append(served); socketsStore.append(socket); lock.unlock()
        return socket
    }
}

/// wss:// goes to the meeting server, ws:// to the PCs' peer listeners (what URLSession would do with the real network).
final class CombinedConnector: WebSocketConnector {
    let relay: WebSocketConnector
    let direct: WebSocketConnector
    init(relay: WebSocketConnector, direct: WebSocketConnector) { self.relay = relay; self.direct = direct }

    func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink {
        try connect(url: url, listener: listener, options: .relay)
    }

    func connect(url: String, listener: WebSocketListener, options: WebSocketOptions) throws -> WebSocketLink {
        if url.hasPrefix("wss://") { return try relay.connect(url: url, listener: listener, options: options) }
        return try direct.connect(url: url, listener: listener, options: options)
    }
}

/// A pipe that does nothing but remember what happened to it (Route's tests).
final class FakePipe: LinkPipe {
    let name: String
    private let isDirect: Bool
    private let lock = NSLock()
    private var closedFlag = false
    init(_ name: String, direct: Bool) { self.name = name; self.isDirect = direct }
    func listen(_ listener: PipeListener) {}
    var isClosed: Bool { lock.lock(); defer { lock.unlock() }; return closedFlag }
    var direct: Bool { isDirect }
    func sendText(_ text: String) {}
    func sendBinary(_ data: Bytes) {}
    func close() { lock.lock(); closedFlag = true; lock.unlock() }
}

/// One phone (seed 0x11) paired with one PC (seed 0x22, "Studio PC") at the in-process meeting server, whose addresses the pairing
/// carries; `direct` is where the PC listens itself.
struct DirectRig {
    let relay = FakeRelay()
    let direct = FakeDirect()
    let pc: FakeRelay.Pc
    let paired: Paired

    init(addresses: [String]) {
        pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: nil)
        let seed = Bytes(repeating: 0x11, count: 32)
        pc.peers.insert(Crypto.fingerprint(Crypto.ed25519Public(seed: seed))) // the PC pinned the phone when the person accepted
        paired = Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(seed), deviceId: "dev_phoneaccepted0001",
                        pcs: [Pc(fingerprint: pc.fingerprint, publicKey: Crypto.b64url(pc.publicKey), name: "Studio PC", deviceId: "dev_fakepc0000000001", addresses: addresses)])
        relay.addPc(pc)
    }

    /// A started connection and its status lines ("+" connected, "-" not); `make` builds it with its own steps.
    func start(_ make: (Paired, WebSocketConnector, @escaping StatusHandler) -> PhoneConnection = { PhoneConnection(paired: $0, connector: $1, status: $2) }) throws -> (PhoneConnection, Locked<[String]>) {
        let statuses = Locked([String]())
        let connection = make(paired, CombinedConnector(relay: relay, direct: direct)) { text, connected in statuses.with { $0.append((connected ? "+" : "-") + text) } }
        _ = try connection.start(port: 0, gate: "gate-secret", ui: UiFiles(source: MemoryUi([:])))
        return (connection, statuses)
    }

    /// One app call over the page's channel; the answering PC's name, or why not.
    static func ping(_ connection: PhoneConnection) -> String {
        let answer = Future<String>()
        connection.pageLink.appCall("ping", [:]) { result in
            if case .success(let value) = result { _ = answer.complete((value as? JSONObject).flatMap { Json.str($0, "pc") } ?? "?") } else { _ = answer.complete("refused") }
        }
        return (try? answer.get(timeout: 5)) ?? "no answer"
    }
}
