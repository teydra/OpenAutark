// Owns: public relays in memory that do what a Nostr relay does and lose, refuse or end what the test says, and a device behind the app's own
// Finder that writes down what it is asked. For FindTests and FoundTests.
// Never: real relays or WebRTC (the offers and answers are the vectors' SDPs).
import Foundation
@testable import AutarkCore

/// Public relays as far as the app uses them: a subscription by topic, and events passed on to whoever subscribed. Nothing is kept.
final class SmallRelays: WebSocketConnector {
    struct Away: Error {}

    final class Socket: WebSocketLink {
        let host: String
        private weak var relays: SmallRelays?
        private weak var listener: WebSocketListener?
        private let lock = NSLock()
        private var open = true, started = false, count = 0, last = Date().timeIntervalSince1970
        private var early: [String] = []
        /// Only on the relays' queue.
        var topics: Set<String> = []

        init(_ relays: SmallRelays, _ host: String, _ listener: WebSocketListener) { self.relays = relays; self.host = host; self.listener = listener }

        func start() {
            lock.lock()
            started = true
            let before = early
            early = []
            lock.unlock()
            for text in before { deliver(text) }
        }
        func sendText(_ text: String) throws {
            if isClosed { throw Away() }
            relays?.queue.async { [weak self] in if let self = self { self.relays?.said(self, text) } }
        }
        func sendBinary(_ data: Bytes) throws { throw Away() }
        func ping() throws {
            if isClosed { throw Away() }
            lock.lock()
            count += 1
            lock.unlock()
        }
        func close() { kill() }
        func kill() {
            lock.lock()
            let was = open
            open = false
            lock.unlock()
            if !was { return }
            let listener = self.listener
            relays?.queue.async { [weak self] in
                self?.topics = []
                listener?.closed("ended")
            }
        }
        var isClosed: Bool { lock.lock(); defer { lock.unlock() }; return !open }
        var lastFrameAt: TimeInterval { lock.lock(); defer { lock.unlock() }; return last }
        var frames: Int { lock.lock(); defer { lock.unlock() }; return count }

        fileprivate func deliver(_ text: String) {
            lock.lock()
            if !open { lock.unlock(); return }
            if !started { early.append(text); lock.unlock(); return }
            count += 1
            last = Date().timeIntervalSince1970
            lock.unlock()
            listener?.text(text)
        }
    }

    fileprivate let queue = DispatchQueue(label: "small-relays")
    private let lock = NSLock()
    private var sockets: [Socket] = []
    private var away: Set<String> = []
    private var passed: [String] = []
    private var bad: [String] = []

    /// What was sent through, as the relays saw it, and what no relay would have taken.
    var seen: [String] { lock.lock(); defer { lock.unlock() }; return passed }
    var refused: [String] { lock.lock(); defer { lock.unlock() }; return bad }

    /// These cannot be reached from now on, and what stood there ends.
    func lose(_ hosts: [String]) {
        lock.lock()
        away = Set(hosts)
        let gone = sockets.filter { away.contains($0.host) }
        lock.unlock()
        for socket in gone { socket.kill() }
    }

    func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink {
        let host = String(url.dropFirst("wss://".count))
        lock.lock()
        defer { lock.unlock() }
        if away.contains(host) { throw Away() }
        let socket = Socket(self, host, listener)
        sockets.append(socket)
        return socket
    }

    private func said(_ socket: Socket, _ text: String) {
        guard let said = (try? Find.Strict.read(text))?.list, let what = said.first?.text else { refuse(text); return }
        switch what {
        case "REQ":
            socket.topics = Set(said.dropFirst(2).flatMap { $0.object?["#p"]?.list ?? [] }.compactMap { $0.text })
            socket.deliver("[\"EOSE\",\"f\"]")
        case "CLOSE": socket.topics = []
        case "EVENT":
            guard said.count == 2, let event = said[1].object, let id = event["id"]?.text, event["kind"]?.whole == Find.Event.kind, event["sig"]?.text?.utf8.count == 128,
                  let tag = event["tags"]?.list?.first?.list, tag.count == 2, tag[0].text == "p", let topic = tag[1].text else { refuse(text); return }
            socket.deliver("[\"OK\",\"\(id)\",true,\"\"]")
            lock.lock()
            passed.append(text)
            let all = sockets
            lock.unlock()
            let out = "[\"EVENT\",\"f\"," + text.dropFirst("[\"EVENT\",".count)
            for other in all where other.host == socket.host && other.topics.contains(topic) { other.deliver(out) }
        default: refuse(text)
        }
    }

    private func refuse(_ text: String) { lock.lock(); bad.append(text); lock.unlock() }
}

/// The app behind a finder, which writes down what it is asked and answers with an SDP of the vectors.
final class RelayDevice: FindApp {
    let seed: Bytes
    let pub: Bytes
    var key: String { Crypto.b64url(pub) }
    private(set) var finder: Find.Finder!
    private let due: Find.Due
    private let lines: Find.Lines
    private let lock = NSLock()
    private var log: [String] = []
    private var known: Set<String> = []
    private static let samples = Find.Strict.object(FindVectors.json) ?? Find.Fields()

    static func sdp(_ op: String) -> String {
        let all = (samples["sdp"]?.list ?? []).compactMap { $0.object }
        let out = all.first { $0["op"]?.text == op && $0["try"]?.whole == 1 && $0["out"]?.text != nil }?["out"]?.text ?? ""
        return Find.SdpCheck.own(out, offer: op == "offer", attempt: 1) ?? "" // as it goes out: what a STUN server saw comes first
    }

    /// `slow`: how far this device's own clock is off, in ms. `speed`: how many times faster than the real one its time runs.
    /// `run`: the number of its run; of two phones the lower one offers, so the highest plays a PC, which never does.
    init(_ relays: SmallRelays, _ hosts: [String], seed: Bytes = Crypto.newSeed(), run: String = Find.Words.doc(), slow: Int = 0, speed: Int = 1) {
        self.seed = seed
        pub = Crypto.ed25519Public(seed: seed)
        let real = Find.Due.Time.device, start = real.elapsed(), wall = real.wall()
        let elapsed = { (real.elapsed() - start) * speed }
        due = Find.Due(.init(elapsed: elapsed, wall: { wall + elapsed() + slow }, real: { $0 / speed }))
        let clock = Find.Clock(due, hosts) { _, answer in answer(wall + elapsed()) }
        lines = Find.Lines(due, clock, hosts, relays)
        finder = Find.Finder(due, clock, lines, devicePub: pub, root: { try? Find.Roots.pair(seed, $0) }, app: self, run: run)
    }

    func stop() {
        finder.close()
        due.post { [lines, due] in lines.close(); due.stop() }
    }

    private func note(_ what: String) { lock.lock(); log.append(what); lock.unlock() }
    func count(_ what: String) -> Int { lock.lock(); defer { lock.unlock() }; return log.filter { $0 == what }.count }
    func has(_ what: String) -> Bool { count(what) > 0 }
    var all: [String] { lock.lock(); defer { lock.unlock() }; return log }
    func know(_ key: String) { lock.lock(); known.insert(key); lock.unlock() }

    func offer(_ key: String, _ pass: Find.Pass?, _ exchange: @escaping (String, @escaping (String?) -> Void) -> Void) {
        note("offers")
        exchange(RelayDevice.sdp("offer")) { [weak self] sdp in self?.note(sdp == RelayDevice.sdp("answer") ? "answer" : "no answer") }
    }
    func answer(_ key: String, _ offer: String, _ pass: Find.Pass?, _ send: @escaping (String) -> Void) {
        note(offer == RelayDevice.sdp("offer") ? "offer" : "another offer")
        send(RelayDevice.sdp("answer"))
    }
    func addresses(_ key: String, _ at: [String]) {}
    func heard(_ key: String) { note("heard " + key) }
    func old(_ key: String, thisOne: Bool) { note("old") }
    func word(_ key: String, _ word: Find.Fields, _ stored: @escaping () -> Void) {
        note("word \(word["w"]?.text ?? "") \(word["msg"]?.object?["x"]?.text ?? "")")
        stored()
    }
    func told(_ key: String) { note("told " + key) }
    func knows(_ key: String) -> Bool { lock.lock(); defer { lock.unlock() }; return known.contains(key) }
    func row(_ key: String, _ rows: [Find.Value], _ stored: @escaping () -> Void) {
        note("row \(key) \(rows.first?.object?["x"]?.text ?? "")")
        stored()
    }
}
